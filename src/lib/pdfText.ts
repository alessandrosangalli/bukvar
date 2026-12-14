/**
 * Texto contínuo de uma página do PDF, montado a partir da camada de texto do PDF.js,
 * lembrando de onde veio cada caractere. Trata a hifenização "¬" (comum em livros russos).
 */
export type TextModel = {
  text: string
  map: ([Text, number] | null)[]
  nodeStart: Map<Node, number>
}

const SOFT = new Set(['¬', '­'])

export const buildModel = (root: Node): TextModel => {
  let text = ''
  const map: TextModel['map'] = []
  const nodeStart = new Map<Node, number>()
  let joining = false
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let node: Node | null
  while ((node = walker.nextNode())) {
    const s = node.nodeValue
    if (!s) continue
    if (text.length && !joining) {
      const last = text[text.length - 1]!
      const lineHyphen = last === '-' && /\p{L}/u.test(text[text.length - 2] ?? '')
      if (!/\s/.test(last) && !/^\s/.test(s) && !lineHyphen) {
        text += ' '
        map.push(null)
      }
    }
    nodeStart.set(node, map.length)
    for (let i = 0; i < s.length; i++) {
      const ch = s[i]!
      if (SOFT.has(ch)) {
        joining = true
        continue
      }
      if (joining && /\s/.test(ch)) continue
      joining = false
      text += ch
      map.push([node as Text, i])
    }
  }
  return { text, map, nodeStart }
}

export const caretAt = (x: number, y: number): { node: Node; offset: number } | null => {
  const d = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
  }
  if (d.caretPositionFromPoint) {
    const c = d.caretPositionFromPoint(x, y)
    return c && { node: c.offsetNode, offset: c.offset }
  }
  const r = document.caretRangeFromPoint?.(x, y)
  return r ? { node: r.startContainer, offset: r.startOffset } : null
}

const isW = (ch: string | undefined) => /[\p{L}\p{M}]/u.test(ch ?? '')

export const indexFor = (model: TextModel, node: Node, offset: number) => {
  let i = model.nodeStart.get(node)
  if (i === undefined) return -1
  let best = i
  for (; i < model.map.length && model.map[i]?.[0] === node; i++) {
    best = i
    if (model.map[i]![1] >= offset) break
  }
  return best
}

export const wordAt = (text: string, idx: number) => {
  if (!isW(text[idx])) {
    if (isW(text[idx - 1])) idx--
    else return null
  }
  let l = idx
  let r = idx + 1
  const inner = (i: number) => isW(text[i]) || (text[i] === '-' && isW(text[i - 1]) && isW(text[i + 1]))
  while (l > 0 && inner(l - 1)) l--
  while (r < text.length && inner(r)) r++
  return { l, r, word: text.slice(l, r) }
}

// Fim de frase: . ! ? … seguido de espaço e maiúscula (ou fim do texto),
// mas não depois de abreviações comuns (рис., т. е., см., г., и др.).
const ABBR = /(?:^|[\s(])(?:рис|т|е|см|г|гг|др|пр|стр|с|им|ст|табл|т\.е|т\.к|т\.д|т\.п)$/i
const isEnd = (t: string, i: number) => {
  if (!/[.!?…]/.test(t[i] ?? '')) return false
  if (t[i] === '.' && ABBR.test(t.slice(Math.max(0, i - 8), i))) return false
  let j = i + 1
  while (j < t.length && /[\s)»"]/.test(t[j]!)) j++
  return j >= t.length || /[\p{Lu}\d«"—–-]/u.test(t[j]!)
}

/** A frase em volta da palavra [l, r), com a posição da palavra dentro dela. */
export const sentenceAround = (t: string, l: number, r: number) => {
  let s = l
  let e = r
  while (s > 0 && l - s < 400 && !isEnd(t, s - 1)) s--
  while (e < t.length && e - r < 500 && !isEnd(t, e)) e++
  if (e < t.length) e++
  const raw = t.slice(s, e)
  const lead = raw.length - raw.trimStart().length
  return { text: raw.trim(), wl: l - s - lead, wr: r - s - lead }
}

export type Sentence = ReturnType<typeof sentenceAround>

/** Limpa um trecho selecionado (hifenização e espaços). */
export const cleanSelection = (s: string) =>
  s.replace(/¬\s*/g, '').replace(/\s+/g, ' ').trim()

/** Divide em frases (o tradutor trabalha melhor frase por frase). */
export const splitSentences = (s: string) =>
  s.split(/(?<=[.!?…])\s+(?=[«"(\[—–-]?\s*[A-ZА-ЯЁ0-9])/u).filter((p) => p.trim())

/** A frase inteira em volta do caractere `idx`, como intervalo [l, r) no texto da página. */
export const sentenceSpan = (text: string, idx: number) => {
  const w = wordAt(text, idx)
  if (!w) return null
  const s = sentenceAround(text, w.l, w.r)
  const l = w.l - s.wl
  return { l, r: l + s.text.length }
}

/** Início da palavra em `idx` (ou da próxima), sem passar de `max`. Para a alça do começo. */
export const snapStart = (text: string, idx: number, max: number) => {
  let i = Math.max(0, Math.min(idx, max - 1))
  while (i < max - 1 && !isW(text[i])) i++
  const w = wordAt(text, i)
  return w && w.l < max ? w.l : i
}

/** Fim da palavra em `idx` (ou da anterior), sem ficar antes de `min`. Para a alça do fim. */
export const snapEnd = (text: string, idx: number, min: number) => {
  let i = Math.min(text.length - 1, Math.max(idx, min))
  while (i > min && !isW(text[i])) i--
  const w = wordAt(text, i)
  // inclui pontuação colada ao fim da palavra (vírgula, ponto, aspas)
  let r = w && w.r > min ? w.r : i + 1
  while (r < text.length && /[.,;:!?…»")\]]/.test(text[r]!)) r++
  return r
}
