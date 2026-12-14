/**
 * Leitor de PDF com o layout original e palavras clicáveis (portado de web/reader.js).
 * Toque/clique numa palavra: dicionário. Selecione um trecho: tradução.
 */
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { useEffect, useRef, useState } from 'react'
import { buildModel, caretAt, cleanSelection, indexFor, sentenceAround, sentenceSpan, snapStart, wordAt, type Sentence, type TextModel } from '../lib/pdfText'
import { createPicker, hitIndex } from '../lib/picker'
import { back, go } from '../router'
import { getSlow, listVoices, setSlow, setVoice, getVoice, type Voice } from '../services/speech'
import { patchBook, useStore } from '../store'
import { getPdf } from '../sync'
import { SelectionPanel, WordPanel } from './WordPanel'
import { attachTextSelection } from '../lib/textSelection'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
const ASSETS = `${import.meta.env.BASE_URL}pdfjs/`

type PanelContent =
  | { kind: 'word'; word: string; sentence: Sentence; page: number }
  | { kind: 'selection'; text: string; page: number }
  | null

type PageSlot = {
  n: number
  div: HTMLDivElement
  size: { w: number; h: number } | null
  rendered: boolean
  rendering: boolean
  model: TextModel | null
  task: pdfjs.RenderTask | null
  detachSel?: () => void
}

export const Reader = ({ id, page: askPage }: { id: string; page: number | null }) => {
  const book = useStore((s) => s.data.books[id])
  const transfer = useStore((s) => s.transfers[id])
  const viewerRef = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [numPages, setNumPages] = useState(0)
  const [current, setCurrent] = useState(1)
  const [pageInput, setPageInput] = useState('1')
  const [panel, setPanel] = useState<PanelContent>(null)
  const [panelOpen, setPanelOpen] = useState(() => window.innerWidth > 760)
  const [selPop, setSelPop] = useState<{ text: string; page: number } | null>(null)
  const [voices, setVoices] = useState<Voice[]>([])
  const [voice, setVoiceState] = useState(getVoice())
  const [slow, setSlowState] = useState(getSlow())
  const ctl = useRef<{ goTo(n: number): void; zoomBy(f: number): void; clear(): void } | null>(null)

  useEffect(() => {
    void listVoices().then(setVoices).catch(() => {})
  }, [])

  // Voltar (Android) fecha o painel primeiro
  useEffect(() => {
    const on = (e: Event) => {
      if (panel && (panelOpen || window.innerWidth <= 760)) {
        e.preventDefault()
        setPanel(null)
        ctl.current?.clear()
        if (window.innerWidth <= 760) setPanelOpen(false)
      }
    }
    window.addEventListener('bukvar:back', on)
    return () => window.removeEventListener('bukvar:back', on)
  }, [panel, panelOpen])

  useEffect(() => {
    if (!book) return
    const viewer = viewerRef.current!
    let disposed = false
    let pdf: pdfjs.PDFDocumentProxy | null = null
    const pages: PageSlot[] = []
    let base = { w: 600, h: 800 }
    let zoom = book.zoom || 1
    let gen = 0
    let cur = 1
    // toque/caneta: seleção própria (frase com toque longo, alças por palavra)
    const picker = createPicker((sel) => setSelPop(sel))

    const scale = () => ((viewer.clientWidth - (viewer.clientWidth > 760 ? 48 : 12)) / base.w) * zoom

    const layout = () => {
      const sc = scale()
      for (const p of pages) {
        const s = p.size ?? base
        p.div.style.width = `${s.w * sc}px`
        p.div.style.height = `${s.h * sc}px`
        p.div.style.setProperty('--scale-factor', String(sc))
        p.div.style.setProperty('--total-scale-factor', String(sc))
        p.div.style.setProperty('--user-unit', '1')
      }
    }

    const renderPage = async (p: PageSlot) => {
      if (p.rendered || p.rendering || !pdf) return
      p.rendering = true
      const g = gen
      try {
        const page = await pdf.getPage(p.n)
        const vp1 = page.getViewport({ scale: 1 })
        if (!p.size || p.size.w !== vp1.width || p.size.h !== vp1.height) {
          p.size = { w: vp1.width, h: vp1.height }
          layout()
        }
        const vp = page.getViewport({ scale: scale() })
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5)
        const canvas = document.createElement('canvas')
        canvas.width = Math.floor(vp.width * dpr)
        canvas.height = Math.floor(vp.height * dpr)
        const tl = document.createElement('div')
        tl.className = 'textLayer'
        p.task = page.render({ canvas, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined })
        await p.task.promise
        if (g !== gen || disposed) return
        p.div.append(canvas, tl)
        const textLayer = new pdfjs.TextLayer({ textContentSource: await page.getTextContent(), container: tl, viewport: vp })
        await textLayer.render()
        if (g !== gen || disposed) return
        p.model = buildModel(tl)
        p.detachSel = attachTextSelection(tl)
        p.rendered = true
      } catch (e) {
        if ((e as Error)?.name !== 'RenderingCancelledException') console.error(e)
      } finally {
        p.rendering = false
        p.task = null
      }
    }

    const unrender = (p: PageSlot) => {
      p.task?.cancel()
      p.detachSel?.()
      p.detachSel = undefined
      picker.forget(p)
      p.div.querySelectorAll('canvas, .textLayer').forEach((el) => el.remove())
      p.rendered = false
      p.rendering = false
      p.model = null
    }

    let saveTimer: ReturnType<typeof setTimeout> | undefined
    let scrollT: ReturnType<typeof setTimeout> | undefined
    const onScroll = () => {
      if (scrollT) return
      scrollT = setTimeout(() => {
        scrollT = undefined
        const mid = viewer.scrollTop + viewer.clientHeight / 3
        let c = 1
        for (const p of pages) {
          if (p.div.offsetTop <= mid) c = p.n
          else break
        }
        if (c !== cur) {
          cur = c
          setCurrent(c)
          setPageInput(String(c))
        }
        for (const p of pages) {
          const d = p.n - cur
          if (d >= -1 && d <= 2) void renderPage(p)
          else if ((d < -4 || d > 5) && (p.rendered || p.rendering)) unrender(p)
        }
        clearTimeout(saveTimer)
        saveTimer = setTimeout(() => {
          const b = useStore.getState().data.books[id]
          if (b && (b.page !== cur || b.zoom !== zoom)) patchBook(id, { page: cur, zoom })
        }, 1500)
      }, 40)
    }

    const goTo = (n: number) => {
      if (!pdf) return
      n = Math.max(1, Math.min(n, pdf.numPages))
      viewer.scrollTop = pages[n - 1]!.div.offsetTop - 8
      onScroll()
    }

    const rerenderAll = () => {
      gen++
      pages.forEach(unrender)
      layout()
    }

    const zoomBy = (f: number) => {
      const keep = cur
      zoom = Math.max(0.5, Math.min(4, +(zoom * f).toFixed(2)))
      rerenderAll()
      goTo(keep)
    }

    const clear = () => {
      ;(window as unknown as { CSS?: { highlights?: Map<string, unknown> } }).CSS?.highlights?.delete('lookup')
      window.getSelection()?.removeAllRanges()
      picker.clear()
    }

    const highlight = (model: TextModel, l: number, r: number) => {
      const hl = (window as unknown as { CSS?: { highlights?: Map<string, unknown> } }).CSS?.highlights
      const H = (window as unknown as { Highlight?: new (r: Range) => unknown }).Highlight
      if (!hl || !H) return
      const a = model.map[l]
      const b = model.map[r - 1]
      if (!a || !b) return
      const range = document.createRange()
      range.setStart(a[0], a[1])
      range.setEnd(b[0], b[1] + 1)
      hl.set('lookup', new H(range))
    }

    const pageOf = (t: EventTarget | null) => {
      const div = (t as HTMLElement | null)?.closest?.('.page') as HTMLElement | null
      return div ? pages[Number(div.dataset.page) - 1] : undefined
    }

    const onClick = (e: MouseEvent) => {
      if (e.button !== 0) return
      if (suppressClick) {
        suppressClick = false
        return
      }
      // com uma frase escolhida, tocar fora dela só desfaz a escolha
      if (picker.active()) {
        picker.clear()
        return
      }
      const p = pageOf(e.target)
      if (!p?.model) return
      const sel = window.getSelection()
      const selText = sel && !sel.isCollapsed ? cleanSelection(sel.toString()) : ''
      if (selText && /\s/.test(selText)) {
        clear()
        setSelPop(null)
        setPanel({ kind: 'selection', text: selText, page: p.n })
        setPanelOpen(true)
        return
      }
      const c = caretAt(e.clientX, e.clientY)
      if (!c || c.node.nodeType !== Node.TEXT_NODE) return
      const idx = indexFor(p.model, c.node, c.offset)
      if (idx < 0) return
      const w = wordAt(p.model.text, idx)
      if (!w || !/[Ѐ-ӿ]/.test(w.word)) return
      highlight(p.model, w.l, w.r)
      setPanel({ kind: 'word', word: w.word, sentence: sentenceAround(p.model.text, w.l, w.r), page: p.n })
      setPanelOpen(true)
    }

    // No celular a seleção é feita segurando o dedo: oferece um botão para traduzir o trecho.
    let selT: ReturnType<typeof setTimeout> | undefined
    const onSelection = () => {
      clearTimeout(selT)
      selT = setTimeout(() => {
        const sel = window.getSelection()
        if (!sel || sel.isCollapsed || !viewer.contains(sel.anchorNode)) return picker.active() ? undefined : setSelPop(null)
        const text = cleanSelection(sel.toString())
        const p = pageOf(sel.anchorNode?.parentElement ?? null)
        setSelPop(text && /\s/.test(text) && p ? { text, page: p.n } : null)
      }, 250)
    }

    // Toque longo (dedo ou caneta) numa palavra escolhe a frase inteira.
    let suppressClick = false
    let press: { t: ReturnType<typeof setTimeout>; x: number; y: number } | null = null
    const endPress = () => {
      if (press) clearTimeout(press.t)
      press = null
    }
    const onPointerDown = (e: PointerEvent) => {
      endPress()
      suppressClick = false
      if (e.pointerType === 'mouse' || !e.isPrimary) return
      if ((e.target as HTMLElement).closest?.('.sel-handle')) return
      const p = pageOf(e.target)
      if (!p?.model) return
      const { clientX: x, clientY: y } = e
      press = {
        x,
        y,
        t: setTimeout(() => {
          press = null
          if (!p.model) return
          const pr = p.div.getBoundingClientRect()
          const text = p.model.text
          const idx = hitIndex(p, x - pr.left, y - pr.top)
          if (idx < 0) return
          const s = sentenceSpan(text, idx) ?? sentenceSpan(text, snapStart(text, idx, text.length))
          if (!s) return
          clear()
          picker.set(p, s.l, s.r)
          suppressClick = true
          navigator.vibrate?.(15)
        }, 450),
      }
    }
    const onPointerMove = (e: PointerEvent) => {
      if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) endPress()
    }
    // sem o menu nativo de toque longo (copiar/compartilhar) em cima do texto
    const onContextMenu = (e: Event) => {
      if ((e as PointerEvent).pointerType !== 'mouse' && pageOf(e.target)) e.preventDefault()
    }

    const onResize = () => {
      clearTimeout(resizeT)
      resizeT = setTimeout(() => {
        const keep = cur
        rerenderAll()
        goTo(keep)
      }, 200)
    }
    let resizeT: ReturnType<typeof setTimeout> | undefined

    ;(async () => {
      try {
        const blob = await getPdf(id)
        if (disposed) return
        pdf = await pdfjs.getDocument({
          data: new Uint8Array(await blob.arrayBuffer()),
          cMapUrl: `${ASSETS}cmaps/`,
          cMapPacked: true,
          standardFontDataUrl: `${ASSETS}standard_fonts/`,
          // livros escaneados usam imagens JPX/JBIG2, decodificadas em WebAssembly
          wasmUrl: `${ASSETS}wasm/`,
          iccUrl: `${ASSETS}iccs/`,
        }).promise
        if (disposed) return
        const first = await pdf.getPage(1)
        const vp = first.getViewport({ scale: 1 })
        base = { w: vp.width, h: vp.height }
        setNumPages(pdf.numPages)
        for (let n = 1; n <= pdf.numPages; n++) {
          const div = document.createElement('div')
          div.className = 'page'
          div.dataset.page = String(n)
          div.innerHTML = `<span class="num">${n}</span>`
          viewer.appendChild(div)
          pages.push({ n, div, size: null, rendered: false, rendering: false, model: null, task: null })
        }
        layout()
        cur = 0
        goTo(Math.min(askPage ?? book.page ?? 1, pdf.numPages))
      } catch (e) {
        if (!disposed) setError((e as Error).message)
      }
    })()

    ctl.current = { goTo, zoomBy, clear }
    viewer.addEventListener('scroll', onScroll, { passive: true })
    viewer.addEventListener('click', onClick)
    viewer.addEventListener('pointerdown', onPointerDown)
    viewer.addEventListener('pointermove', onPointerMove, { passive: true })
    viewer.addEventListener('pointerup', endPress)
    viewer.addEventListener('pointercancel', endPress)
    viewer.addEventListener('contextmenu', onContextMenu)
    document.addEventListener('selectionchange', onSelection)
    window.addEventListener('resize', onResize)
    return () => {
      disposed = true
      clearTimeout(saveTimer)
      if (pdf) {
        const b = useStore.getState().data.books[id]
        if (b && cur && (b.page !== cur || b.zoom !== zoom)) patchBook(id, { page: cur, zoom })
      }
      viewer.removeEventListener('scroll', onScroll)
      viewer.removeEventListener('click', onClick)
    viewer.removeEventListener('pointerdown', onPointerDown)
    viewer.removeEventListener('pointermove', onPointerMove)
    viewer.removeEventListener('pointerup', endPress)
    viewer.removeEventListener('pointercancel', endPress)
    viewer.removeEventListener('contextmenu', onContextMenu)
    picker.clear()
      document.removeEventListener('selectionchange', onSelection)
      window.removeEventListener('resize', onResize)
      pages.forEach(unrender)
      viewer.innerHTML = ''
      void pdf?.destroy()
      ctl.current = null
    }
    // o livro é carregado uma vez; mudanças de página vindas da sincronização não recarregam
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, !!book])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).matches('input, select, textarea')) return
      if (e.key === 'ArrowRight') ctl.current?.goTo(current + 1)
      else if (e.key === 'ArrowLeft') ctl.current?.goTo(current - 1)
      else if (e.key === 'Escape') {
        ctl.current?.clear()
        setPanel(null)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [current])

  if (!book || book.deleted)
    return (
      <div className="lib">
        <p>Livro não encontrado.</p>
        <button onClick={() => go('/')}>Voltar à biblioteca</button>
      </div>
    )

  const closePanel = () => {
    setPanel(null)
    ctl.current?.clear()
    if (window.innerWidth <= 760) setPanelOpen(false)
  }

  return (
    <div className="reader">
      <header className="topbar page-head">
        <button className="icon" title="Biblioteca" onClick={back}>←</button>
        <div className="title ru">{book.title}</div>
        <div className="group">
          <button className="icon hide-m" title="Página anterior" onClick={() => ctl.current?.goTo(current - 1)}>‹</button>
          <input
            type="number"
            min={1}
            max={numPages || undefined}
            value={pageInput}
            onChange={(e) => setPageInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && ctl.current?.goTo(Number(pageInput))}
            onBlur={() => ctl.current?.goTo(Number(pageInput))}
          />
          <span className="muted">/ {numPages || '–'}</span>
          <button className="icon hide-m" title="Próxima página" onClick={() => ctl.current?.goTo(current + 1)}>›</button>
        </div>
        <div className="group">
          <button className="icon" title="Diminuir" onClick={() => ctl.current?.zoomBy(1 / 1.15)}>−</button>
          <button className="icon" title="Aumentar" onClick={() => ctl.current?.zoomBy(1.15)}>+</button>
        </div>
        <div className="group hide-m">
          {voices.length > 1 && (
            <select
              title="Voz"
              value={voice}
              onChange={(e) => {
                setVoice(e.target.value)
                setVoiceState(e.target.value)
              }}
            >
              <option value="">Voz padrão</option>
              {voices.map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </select>
          )}
          <label>
            <input
              type="checkbox"
              checked={slow}
              onChange={(e) => {
                setSlow(e.target.checked)
                setSlowState(e.target.checked)
              }}
            />{' '}
            lento
          </label>
        </div>
        <button className="icon" title="Revisar flashcards" onClick={() => go('/revisar')}>🃏</button>
        <button className="icon hide-m" title="Mostrar/ocultar painel" onClick={() => setPanelOpen((o) => !o)}>☰</button>
      </header>
      <div className={`main ${panelOpen ? '' : 'closed'}`}>
        <div id="viewer" ref={viewerRef}>
          {(error || transfer) && <p className={error ? 'warn' : 'loading'} style={{ margin: 20 }}>{error ?? transfer}</p>}
        </div>
        {panelOpen && (panel || window.innerWidth > 760) && (
          <aside className="panel">
            {panel && <button className="icon close" title="Fechar" onClick={closePanel}>✕</button>}
            {!panel && (
              <div className="hint">
                <p><b>Toque numa palavra</b> para ver a forma de dicionário, a gramática, a sílaba tônica, o significado e ouvir a pronúncia.</p>
                <p><b>Selecione um trecho</b> para traduzir e ouvir.</p>
                <p><kbd>Esc</kbd> limpa o destaque · <kbd>←</kbd> <kbd>→</kbd> trocam de página.</p>
              </div>
            )}
            {panel?.kind === 'word' && <WordPanel key={`${panel.word}|${panel.sentence.text}`} word={panel.word} sentence={panel.sentence} page={panel.page} bookId={id} />}
            {panel?.kind === 'selection' && <SelectionPanel key={panel.text} text={panel.text} page={panel.page} />}
          </aside>
        )}
      </div>
      {selPop && !(panel?.kind === 'selection' && panel.text === selPop.text) && (
        <button
          className="primary sel-pop"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setPanel({ kind: 'selection', ...selPop })
            setPanelOpen(true)
            setSelPop(null)
          }}
        >
          Traduzir trecho
        </button>
      )}
    </div>
  )
}

