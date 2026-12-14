/**
 * Seleção própria para toque e caneta: em vez da seleção nativa do Android (que depende de
 * acertar spans soltos da camada de texto), o leitor guarda um intervalo [l, r) no texto
 * reconstruído da página, desenha com a CSS Custom Highlight API e oferece duas alças que
 * andam de palavra em palavra.
 */
import { indexFor, snapEnd, snapStart, type TextModel } from './pdfText'

export type PickPage = { n: number; div: HTMLElement; model: TextModel | null }

type Box = { node: Text; l: number; t: number; r: number; b: number }

/** Caixas (em coordenadas da página) de cada nó de texto da camada de texto. */
const boxesOf = (page: PickPage): Box[] => {
  const pr = page.div.getBoundingClientRect()
  const range = document.createRange()
  const out: Box[] = []
  for (const node of page.model?.nodeStart.keys() ?? []) {
    range.selectNodeContents(node)
    const r = range.getBoundingClientRect()
    if (!r.width || !r.height) continue
    out.push({ node: node as Text, l: r.left - pr.left, t: r.top - pr.top, r: r.right - pr.left, b: r.bottom - pr.top })
  }
  return out
}

/**
 * Índice no texto da página do caractere mais perto do ponto (x, y) em coordenadas da
 * página. Nunca cai "no vazio": entre linhas ou na margem, escolhe o caractere mais próximo,
 * dando preferência à linha (distância vertical pesa mais).
 */
export const hitIndex = (page: PickPage, x: number, y: number, boxes = boxesOf(page)) => {
  const model = page.model
  if (!model || !boxes.length) return -1
  let best = boxes[0]!
  let bestScore = Infinity
  for (const bx of boxes) {
    const dy = Math.max(0, bx.t - y, y - bx.b)
    const dx = Math.max(0, bx.l - x, x - bx.r)
    const score = dy * 4 + dx
    if (score < bestScore) {
      bestScore = score
      best = bx
    }
  }
  const pr = page.div.getBoundingClientRect()
  const range = document.createRange()
  const s = best.node.nodeValue ?? ''
  let off = 0
  let offD = Infinity
  for (let i = 0; i < s.length; i++) {
    range.setStart(best.node, i)
    range.setEnd(best.node, i + 1)
    const r = range.getBoundingClientRect()
    const d = Math.abs((r.left + r.right) / 2 - pr.left - x)
    if (d < offD) {
      offD = d
      off = i
    }
  }
  return indexFor(model, best.node, off)
}

const highlights = () => (window as unknown as { CSS?: { highlights?: Map<string, unknown> } }).CSS?.highlights
const Highlight = () => (window as unknown as { Highlight?: new (r: Range) => unknown }).Highlight

export type Picker = ReturnType<typeof createPicker>

export const createPicker = (onChange: (sel: { text: string; page: number } | null) => void) => {
  let cur: { page: PickPage; l: number; r: number } | null = null
  const makeHandle = (side: 'start' | 'end') => {
    const h = document.createElement('div')
    h.className = `sel-handle ${side}`
    h.addEventListener('pointerdown', (e) => drag(e, side))
    return h
  }
  const handles = [makeHandle('start'), makeHandle('end')] as const

  const rangeOf = () => {
    if (!cur?.page.model) return null
    const { map } = cur.page.model
    let a = cur.l
    let b = cur.r - 1
    while (a < b && !map[a]) a++
    while (b > a && !map[b]) b--
    const A = map[a]
    const B = map[b]
    if (!A || !B) return null
    const range = document.createRange()
    range.setStart(A[0], A[1])
    range.setEnd(B[0], B[1] + 1)
    return range
  }

  const draw = () => {
    const range = rangeOf()
    if (!cur || !range) return clear()
    const H = Highlight()
    highlights()?.set('pick', H ? new H(range) : range)
    const pr = cur.page.div.getBoundingClientRect()
    const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0)
    const first = rects[0]
    const last = rects[rects.length - 1]
    if (!first || !last) return
    const [hs, he] = handles
    hs.style.left = `${first.left - pr.left}px`
    hs.style.top = `${first.bottom - pr.top}px`
    he.style.left = `${last.right - pr.left}px`
    he.style.top = `${last.bottom - pr.top}px`
    for (const h of handles) if (h.parentElement !== cur.page.div) cur.page.div.append(h)
  }

  const emit = () => {
    if (!cur?.page.model) return onChange(null)
    const text = cur.page.model.text.slice(cur.l, cur.r).replace(/¬\s*/g, '').replace(/\s+/g, ' ').trim()
    onChange(text ? { text, page: cur.page.n } : null)
  }

  function drag(e: PointerEvent, side: 'start' | 'end') {
    if (!cur) return
    e.preventDefault()
    e.stopPropagation()
    const h = e.currentTarget as HTMLElement
    try {
      h.setPointerCapture(e.pointerId)
    } catch {
      // ponteiro já encerrado: segue sem captura
    }
    const page = cur.page
    const boxes = boxesOf(page)
    const hr = h.getBoundingClientRect()
    const range = rangeOf()
    const rects = range ? [...range.getClientRects()].filter((r) => r.width > 0) : []
    const line = (side === 'start' ? rects[0] : rects[rects.length - 1])?.height ?? 16
    // o ponto que a alça "segura" é o meio da linha acima dela, não onde o dedo está
    const ox = e.clientX - parseFloat(h.style.left) - page.div.getBoundingClientRect().left
    const oy = e.clientY - hr.top + line / 2
    let raf = 0
    const move = (ev: PointerEvent) => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        if (!cur || cur.page !== page || !page.model) return
        const pr = page.div.getBoundingClientRect()
        const idx = hitIndex(page, ev.clientX - ox - pr.left, ev.clientY - oy - pr.top, boxes)
        if (idx < 0) return
        if (side === 'start') cur.l = snapStart(page.model.text, idx, cur.r)
        else cur.r = snapEnd(page.model.text, idx, cur.l)
        draw()
      })
    }
    const up = () => {
      cancelAnimationFrame(raf)
      h.removeEventListener('pointermove', move)
      h.removeEventListener('pointerup', up)
      h.removeEventListener('pointercancel', up)
      // o click que vem depois do arraste não deve virar consulta de palavra
      h.addEventListener('click', (ev) => ev.stopPropagation(), { once: true })
      emit()
    }
    h.addEventListener('pointermove', move)
    h.addEventListener('pointerup', up)
    h.addEventListener('pointercancel', up)
  }

  function clear() {
    const had = !!cur
    cur = null
    highlights()?.delete('pick')
    handles.forEach((h) => h.remove())
    if (had) onChange(null)
  }

  return {
    set(page: PickPage, l: number, r: number) {
      cur = { page, l, r }
      draw()
      emit()
    },
    clear,
    active: () => !!cur,
    /** a página foi descartada ou redesenhada: os nós de texto antigos não valem mais */
    forget(page: PickPage) {
      if (cur?.page === page) clear()
    },
  }
}
