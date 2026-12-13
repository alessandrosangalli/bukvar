import * as pdfjsLib from './vendor/pdfjs/pdf.min.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = './vendor/pdfjs/pdf.worker.min.mjs';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const enc = encodeURIComponent;
const viewer = $('#viewer');
const panel = $('#panel');
const bookId = new URLSearchParams(location.search).get('id');

const GAP = 16;
const state = { pdf: null, pages: [], zoom: 1.3, base: null, current: 1, gen: 0, lookupToken: 0 };

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2200);
}

// ------------------------------------------------------------------ áudio
let audio = null;
function play(url) {
  if (audio) audio.pause();
  audio = new Audio(url);
  audio.play().catch(() => toast('Não foi possível tocar o áudio'));
}
function say(text) {
  const voice = $('#voice').value;
  play(`/api/tts?text=${enc(text)}&voice=${enc(voice)}&slow=${$('#slow').checked}`);
}
const sayBtn = (text, label = '🔊', title = 'Ouvir') =>
  `<button class="icon" data-say="${esc(text)}" title="${esc(title)}">${label}</button>`;

// -------------------------------------------------------------- abrir livro
async function init() {
  if (!bookId) { location.href = 'index.html'; return; }
  const book = await (await fetch(`/api/books/${bookId}`)).json();
  document.title = book.title + ' — Leitor de russo';
  $('#title').textContent = book.title;
  state.zoom = book.zoom || 1.3;

  const voices = await (await fetch('/api/voices')).json();
  const names = { irina: 'Irina (fem.)', dmitri: 'Dmitri (masc.)', denis: 'Denis (masc.)', ruslan: 'Ruslan (masc.)' };
  $('#voice').innerHTML = voices.map(v => {
    const n = v.split('-')[1];
    return `<option value="${v}">${names[n] || n}</option>`;
  }).join('');
  $('#voice').value = localStorage.getItem('voice') || voices[0];
  $('#voice').onchange = () => localStorage.setItem('voice', $('#voice').value);
  $('#slow').checked = localStorage.getItem('slow') === '1';
  $('#slow').onchange = () => localStorage.setItem('slow', $('#slow').checked ? '1' : '0');

  state.pdf = await pdfjsLib.getDocument({
    url: `/api/books/${bookId}/file`,
    cMapUrl: 'vendor/pdfjs/cmaps/', cMapPacked: true,
    standardFontDataUrl: 'vendor/pdfjs/standard_fonts/',
  }).promise;
  const first = await state.pdf.getPage(1);
  const vp = first.getViewport({ scale: 1 });
  state.base = { w: vp.width, h: vp.height };
  $('#pageCount').textContent = `/ ${state.pdf.numPages}`;
  $('#pageInput').max = state.pdf.numPages;

  for (let n = 1; n <= state.pdf.numPages; n++) {
    const div = document.createElement('div');
    div.className = 'page';
    div.dataset.page = n;
    div.innerHTML = `<span class="num">${n}</span>`;
    viewer.appendChild(div);
    state.pages.push({ n, div, size: null, rendered: false, rendering: false, model: null, task: null });
  }
  layout();
  const askPage = +new URLSearchParams(location.search).get('page');
  goTo(Math.min(askPage || book.page || 1, state.pdf.numPages));
}

function layout() {
  for (const p of state.pages) {
    const s = p.size || state.base;
    p.div.style.width = `${s.w * state.zoom}px`;
    p.div.style.height = `${s.h * state.zoom}px`;
    p.div.style.setProperty('--scale-factor', state.zoom);
    p.div.style.setProperty('--total-scale-factor', state.zoom);
    p.div.style.setProperty('--user-unit', 1);
  }
}

function goTo(n) {
  n = Math.max(1, Math.min(n, state.pdf.numPages));
  viewer.scrollTop = state.pages[n - 1].div.offsetTop - 10;
  onScroll();
}

// --------------------------------------------------------- renderização
async function renderPage(p) {
  if (p.rendered || p.rendering) return;
  p.rendering = true;
  const gen = state.gen;
  try {
    const page = await state.pdf.getPage(p.n);
    const vp1 = page.getViewport({ scale: 1 });
    if (!p.size || p.size.w !== vp1.width || p.size.h !== vp1.height) {
      p.size = { w: vp1.width, h: vp1.height };
      layout();
    }
    const vp = page.getViewport({ scale: state.zoom });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(vp.width * dpr);
    canvas.height = Math.floor(vp.height * dpr);
    const tl = document.createElement('div');
    tl.className = 'textLayer';
    p.task = page.render({
      canvasContext: canvas.getContext('2d'), viewport: vp,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null,
    });
    await p.task.promise;
    if (gen !== state.gen) return;
    p.div.append(canvas, tl);
    const textLayer = new pdfjsLib.TextLayer({
      textContentSource: await page.getTextContent(), container: tl, viewport: vp,
    });
    await textLayer.render();
    if (gen !== state.gen) return;
    p.model = buildModel(tl);
    p.rendered = true;
  } catch (e) {
    if (e?.name !== 'RenderingCancelledException') console.error(e);
  } finally {
    p.rendering = false;
    p.task = null;
  }
}

function unrender(p) {
  p.task?.cancel();
  p.div.querySelectorAll('canvas, .textLayer').forEach(el => el.remove());
  p.rendered = false; p.rendering = false; p.model = null;
}

function rerenderAll() {
  state.gen++;
  state.pages.forEach(unrender);
  layout();
}

// ----------------------------------------------------------- rolagem
let scrollRaf = 0, saveTimer = 0;
function onScroll() {
  if (scrollRaf) return;
  scrollRaf = setTimeout(() => {
    scrollRaf = 0;
    const mid = viewer.scrollTop + viewer.clientHeight / 3;
    let cur = 1;
    for (const p of state.pages) { if (p.div.offsetTop <= mid) cur = p.n; else break; }
    state.current = cur;
    if (document.activeElement !== $('#pageInput')) $('#pageInput').value = cur;
    for (const p of state.pages) {
      const d = p.n - cur;
      if (d >= -1 && d <= 2) renderPage(p);
      else if ((d < -4 || d > 5) && (p.rendered || p.rendering)) unrender(p);
    }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => fetch(`/api/books/${bookId}/progress`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page: state.current, zoom: state.zoom }),
    }), 800);
  }, 40);
}
viewer.addEventListener('scroll', onScroll, { passive: true });

// ------------------------------------------------- modelo de texto da página
// Junta os pedaços da camada de texto num texto contínuo, lembrando de onde
// veio cada caractere. Trata a hifenização "¬" (comum em PDFs de livros russos).
const SOFT = new Set(['¬', '­']);
function buildModel(tl) {
  let text = '';
  const map = [];
  const nodeStart = new Map();
  let joining = false;
  const walker = document.createTreeWalker(tl, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const s = node.nodeValue;
    if (!s) continue;
    if (text.length && !joining) {
      const last = text[text.length - 1];
      const lineHyphen = last === '-' && /\p{L}/u.test(text[text.length - 2] || '');
      if (!/\s/.test(last) && !/^\s/.test(s) && !lineHyphen) { text += ' '; map.push(null); }
    }
    nodeStart.set(node, map.length);
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (SOFT.has(ch)) { joining = true; continue; }
      if (joining && /\s/.test(ch)) continue;
      joining = false;
      text += ch; map.push([node, i]);
    }
  }
  return { text, map, nodeStart };
}

function caretAt(x, y) {
  if (document.caretPositionFromPoint) {
    const c = document.caretPositionFromPoint(x, y);
    return c && { node: c.offsetNode, offset: c.offset };
  }
  const r = document.caretRangeFromPoint?.(x, y);
  return r && { node: r.startContainer, offset: r.startOffset };
}

const isW = ch => /[\p{L}\p{M}]/u.test(ch || '');

function indexFor(model, node, offset) {
  let i = model.nodeStart.get(node);
  if (i === undefined) return -1;
  let best = i;
  for (; i < model.map.length && model.map[i]?.[0] === node; i++) {
    best = i;
    if (model.map[i][1] >= offset) break;
  }
  return best;
}

function wordAt(model, idx) {
  const t = model.text;
  if (!isW(t[idx])) { if (isW(t[idx - 1])) idx--; else return null; }
  let l = idx, r = idx + 1;
  const inner = i => isW(t[i]) || (t[i] === '-' && isW(t[i - 1]) && isW(t[i + 1]));
  while (l > 0 && inner(l - 1)) l--;
  while (r < t.length && inner(r)) r++;
  return { l, r, word: t.slice(l, r) };
}

// Fim de frase: . ! ? … seguido de espaço e maiúscula (ou fim do texto),
// mas não depois de abreviações comuns (рис., т. е., см., г., и др.).
const ABBR = /(?:^|[\s(])(?:рис|т|е|см|г|гг|др|пр|стр|с|им|ст|табл|т\.е|т\.к|т\.д|т\.п)$/i;
function isEnd(t, i) {
  if (!/[.!?…]/.test(t[i])) return false;
  if (t[i] === '.' && ABBR.test(t.slice(Math.max(0, i - 8), i))) return false;
  let j = i + 1;
  while (j < t.length && /[\s)»"]/.test(t[j])) j++;
  return j >= t.length || /[\p{Lu}\d«"—–-]/u.test(t[j]);
}
function sentenceAround(model, l, r) {
  const t = model.text;
  let s = l, e = r;
  while (s > 0 && l - s < 400 && !isEnd(t, s - 1)) s--;
  while (e < t.length && e - r < 500 && !isEnd(t, e)) e++;
  if (e < t.length) e++;
  const raw = t.slice(s, e);
  const lead = raw.length - raw.trimStart().length;
  return { text: raw.trim(), wl: l - s - lead, wr: r - s - lead };
}

function highlight(model, l, r) {
  if (!window.CSS?.highlights) return;
  const a = model.map[l], b = model.map[r - 1];
  if (!a || !b) return;
  const range = document.createRange();
  range.setStart(a[0], a[1]);
  range.setEnd(b[0], b[1] + 1);
  CSS.highlights.set('lookup', new Highlight(range));
}
function clearHighlight() { window.CSS?.highlights?.delete('lookup'); }

// --------------------------------------------------------------- cliques
viewer.addEventListener('mouseup', e => {
  if (e.button !== 0) return;
  const pageDiv = e.target.closest?.('.page');
  if (!pageDiv) return;
  const p = state.pages[pageDiv.dataset.page - 1];
  if (!p?.model) return;
  const sel = window.getSelection();
  const selText = sel && !sel.isCollapsed ? sel.toString().trim() : '';
  if (selText && /\s/.test(selText.replace(/¬\s*/g, ''))) {
    clearHighlight();
    showSelection(selText, p.n);
    return;
  }
  const c = caretAt(e.clientX, e.clientY);
  if (!c || c.node.nodeType !== Node.TEXT_NODE) return;
  const idx = indexFor(p.model, c.node, c.offset);
  if (idx < 0) return;
  const w = wordAt(p.model, idx);
  if (!w || !/[Ѐ-ӿ]/.test(w.word)) return;
  highlight(p.model, w.l, w.r);
  showWord(w.word, sentenceAround(p.model, w.l, w.r), p.n);
});

// ---------------------------------------------------------------- painel
const POS = {
  noun: 'substantivo', verb: 'verbo', adj: 'adjetivo', adv: 'advérbio', prep: 'preposição',
  conj: 'conjunção', pron: 'pronome', particle: 'partícula', num: 'numeral', intj: 'interjeição',
  name: 'nome próprio', phrase: 'expressão', prep_phrase: 'locução', det: 'determinante',
  suffix: 'sufixo', prefix: 'prefixo', abbrev: 'abreviação', proverb: 'provérbio',
};
const plain = s => s.replace(/[́̀]/g, '');

function openPanel() { $('#main').classList.remove('closed'); }

async function showWord(word, sent, pageN) {
  openPanel();
  const token = ++state.lookupToken;
  panel.innerHTML = `<div class="headword"><span class="w ru">${esc(word)}</span></div>
    <p class="loading">Consultando dicionário…</p>`;
  let r;
  try {
    r = await (await fetch(`/api/lookup?word=${enc(word)}`)).json();
  } catch { panel.innerHTML += '<p>Erro ao consultar.</p>'; return; }
  if (token !== state.lookupToken) return;

  const a0 = r.analyses[0];
  const mainLemma = a0?.lemma || word.toLowerCase();
  const mainEntry = r.entries.find(e => e.lemma === mainLemma) || r.entries[0];
  const head = r.stressed || word;
  const lemmaStressed = mainEntry && mainEntry.lemma === mainLemma ? mainEntry.stressed : mainLemma;
  const showLemma = a0 && plain(lemmaStressed).toLowerCase() !== plain(head).toLowerCase();
  const others = r.analyses.slice(1).filter(a => a.lemma === mainLemma).map(a => a.grammar.slice(1).join(' '));
  const otherLemmas = [...new Set(r.analyses.slice(1).map(a => a.lemma).filter(l => l !== mainLemma))];

  const meaningPt = mainEntry ? mainEntry.senses_pt.slice(0, 3).join('; ') : (r.fallback_pt || '');

  const sentHtml = esc(sent.text.slice(0, sent.wl)) + '<mark>' + esc(sent.text.slice(sent.wl, sent.wr)) + '</mark>' + esc(sent.text.slice(sent.wr));

  panel.innerHTML = `
    <div class="headword"><span class="w ru">${esc(head)}</span>${sayBtn(word, '🔊', 'Ouvir esta forma')}</div>
    ${showLemma ? `<div class="lemma-line">forma de dicionário: <span class="ru">${esc(lemmaStressed)}</span>${sayBtn(mainLemma)}</div>` : ''}
    ${a0 ? `<div class="chips">${a0.grammar.map((g, i) => `<span class="chip ${i === 0 ? 'pos' : ''}">${esc(g)}</span>`).join('')}</div>` : ''}
    ${others.length ? `<div class="alt">ou também: ${others.map(esc).join(' · ')}</div>` : ''}
    ${otherLemmas.length ? `<div class="alt">pode vir também de: <span class="ru">${otherLemmas.map(esc).join(', ')}</span></div>` : ''}
    <div id="wordMine"></div>

    <div class="section"><h3>Significado</h3>
      ${r.entries.length ? r.entries.map(e => `
        <div class="entry">
          <div class="eh"><span class="ru">${esc(e.stressed)}</span>
            <small>${esc(POS[e.pos] || e.pos || '')}</small>
            ${e.ipa[0] ? `<span class="ipa">${esc(e.ipa[0])}</span>` : ''}
            ${e.audio[0] ? `<button class="icon" data-url="${esc(e.audio[0])}" title="Gravação de falante nativo (Wikimedia Commons). Baixada na primeira vez; depois funciona offline.">🎙</button>` : ''}
          </div>
          <ol class="senses">${e.senses_en.map((en, i) => `<li>${e.senses_pt[i] ? `${esc(e.senses_pt[i])}<span class="en">${esc(en)}</span>` : esc(en)}</li>`).join('')}</ol>
        </div>`).join('')
      : `<p>${esc(r.fallback_pt || '—')}</p><p class="note">Palavra não encontrada no dicionário; tradução automática.</p>`}
    </div>

    <div class="section"><h3>Frase · página ${pageN}</h3>
      <div class="sentence ru">${sentHtml}</div>
      <div class="row">
        <button id="trSent">Traduzir frase</button>
        ${sayBtn(sent.text, '🔊 Ouvir frase', 'Ouvir a frase')}
        <button id="saveWord">★ Salvar</button>
      </div>
      <div id="sentPt"></div>
    </div>
    <p class="note">Definições: Wiktionary (inglês) com tradução automática offline (${engineName(r.engine)}).</p>`;

  let wordMine = r.mine;
  mineEditor($('#wordMine'), {
    kind: 'word', key: mainLemma, original: lemmaStressed, mine: wordMine, machine: null,
    label: 'Sua tradução', addLabel: '✏️ Anotar minha tradução desta palavra',
    onChange: v => { wordMine = v; },
  });

  let sentPt = null;
  const translateSentence = async () => {
    if (sentPt !== null) return sentPt;
    $('#sentPt').innerHTML = '<div class="translation loading">Traduzindo…</div>';
    const t = await postJSON('/api/translate', { text: sent.text });
    if (token !== state.lookupToken) return '';
    sentPt = t.mine || t.pt;
    mineEditor($('#sentPt'), {
      kind: 'sentence', key: t.text, original: t.text, mine: t.mine, machine: t.pt,
      label: 'Sua tradução', onChange: v => { sentPt = v || t.pt; },
    });
    return sentPt;
  };
  $('#trSent').onclick = translateSentence;
  $('#saveWord').onclick = async () => {
    const pt = await translateSentence();
    const res = await postJSON('/api/words', {
      lemma: mainLemma, form: word, stressed: mainEntry?.stressed || r.stressed || null,
      meaning: wordMine || meaningPt, sentence: sent.text, sentence_pt: pt, book_id: bookId, page: pageN,
    });
    toast(res.duplicate ? 'Essa palavra já estava salva' : 'Palavra salva ★ — já virou flashcard 🃏');
  };
}

async function showSelection(text, pageN) {
  openPanel();
  const token = ++state.lookupToken;
  const clean = text.replace(/¬\s*/g, '').replace(/\s+/g, ' ').trim();
  panel.innerHTML = `
    <div class="section" style="border:0;margin:0;padding:0"><h3>Trecho selecionado · página ${pageN}</h3>
      <div class="sentence ru">${esc(clean)}</div>
      <div class="row">${sayBtn(clean, '🔊 Ouvir', 'Ouvir o trecho')}</div>
      <div id="selPt"><div class="translation loading">Traduzindo…</div></div>
    </div>
    <p class="note" id="selNote"></p>`;
  const t = await postJSON('/api/translate', { text: clean });
  if (token !== state.lookupToken) return;
  $('#selNote').textContent = `Tradução automática offline (${engineName(t.engine)}). Se encontrar algo melhor, corrija com ✏️: fica salvo para a próxima vez.`;
  mineEditor($('#selPt'), { kind: 'sentence', key: t.text, original: t.text, mine: t.mine, machine: t.pt, label: 'Sua tradução' });
}

const engineName = e => e === 'nllb' ? 'NLLB-200, russo → português' : 'Argos, russo → inglês → português';

// Caixa de tradução com edição: mostra a sua versão (se houver) por cima da automática.
function mineEditor(el, o) {
  let mine = o.mine || null;
  const view = () => {
    if (mine) {
      el.innerHTML = `<div class="mine"><div class="mine-h"><span class="badge">✓ ${esc(o.label)}</span>
          <button class="icon" data-act="edit" title="Editar">✏️</button></div>
        <div>${esc(mine)}</div></div>
        ${o.machine ? `<div class="machine">automática: ${esc(o.machine)}</div>` : ''}`;
    } else if (o.machine) {
      el.innerHTML = `<div class="translation">${esc(o.machine)}
        <div class="row"><button class="small" data-act="edit">✏️ Corrigir e salvar</button></div></div>`;
    } else {
      el.innerHTML = `<button class="small add-mine" data-act="edit">${esc(o.addLabel || '✏️ Minha tradução')}</button>`;
    }
  };
  const edit = () => {
    el.innerHTML = `<div class="mine editing">
      <textarea rows="${o.kind === 'word' ? 2 : 4}" placeholder="Escreva a sua tradução…">${esc(mine || o.machine || '')}</textarea>
      <div class="row"><button class="primary small" data-act="save">Salvar</button>
        <button class="small" data-act="cancel">Cancelar</button>
        ${mine ? '<button class="small" data-act="del">Apagar a minha</button>' : ''}</div>
      <p class="note">Fica salva no seu computador e aparece sempre que ${o.kind === 'word' ? 'esta palavra (em qualquer forma)' : 'este trecho'} surgir.</p></div>`;
    const ta = el.querySelector('textarea'); ta.focus(); ta.select();
    ta.onkeydown = ev => { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) save(ta.value); if (ev.key === 'Escape') view(); };
  };
  const save = async text => {
    await fetch('/api/mine', { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: o.kind, key: o.key, text, original: o.original }) });
    mine = text.trim() || null;
    o.onChange?.(mine);
    toast(mine ? 'Sua tradução foi salva' : 'Sua tradução foi apagada');
    view();
  };
  el.onclick = ev => {
    const act = ev.target.closest('button')?.dataset.act;
    if (act === 'edit') edit();
    else if (act === 'cancel') view();
    else if (act === 'save') save(el.querySelector('textarea').value);
    else if (act === 'del') save('');
  };
  view();
}

async function postJSON(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) { toast('Erro: ' + ((await r.json()).detail || r.status)); throw new Error(r.status); }
  return r.json();
}

panel.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.say) say(b.dataset.say);
  if (b.dataset.url) play(`/api/native?url=${enc(b.dataset.url)}`);
});

// --------------------------------------------------------------- controles
$('#prev').onclick = () => goTo(state.current - 1);
$('#next').onclick = () => goTo(state.current + 1);
$('#pageInput').onchange = e => goTo(+e.target.value);
const zoomBy = f => {
  const keep = state.current;
  state.zoom = Math.max(0.6, Math.min(3, +(state.zoom * f).toFixed(2)));
  rerenderAll(); goTo(keep);
};
$('#zoomIn').onclick = () => zoomBy(1.15);
$('#zoomOut').onclick = () => zoomBy(1 / 1.15);
$('#togglePanel').onclick = () => $('#main').classList.toggle('closed');
document.addEventListener('keydown', e => {
  if (e.target.matches('input, select, textarea')) return;
  if (e.key === 'ArrowRight') goTo(state.current + 1);
  else if (e.key === 'ArrowLeft') goTo(state.current - 1);
  else if (e.key === 'Escape') { clearHighlight(); window.getSelection()?.removeAllRanges(); }
});

init();
