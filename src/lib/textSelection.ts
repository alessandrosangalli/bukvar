/**
 * Seleção de texto estável sobre a camada de texto do PDF.js.
 *
 * A camada de texto é feita de spans soltos, posicionados em absoluto, com vãos entre
 * linhas e palavras. Quando o dedo, a caneta ou a alça de seleção do Android passa por um
 * vão, o navegador não acha um span ali e resolve o ponto para o próprio contêiner
 * `.textLayer` (início ou fim da página), e a seleção salta para trechos errados.
 *
 * O visualizador do PDF.js (`TextLayerBuilder`) resolve isso com uma div `.endOfContent`:
 * durante a seleção ela cobre a página inteira (`.textLayer.selecting .endOfContent`, no
 * `pdf_viewer.css`) e é movida para logo depois (ou antes) do span da ponta da seleção que
 * está sendo arrastada, de modo que os vãos passam a resolver para essa ponta. A classe
 * `TextLayer` pura, que o leitor usa, não faz nada disso; aqui está a mesma lógica.
 */

const layers = new Map<HTMLElement, HTMLElement>()
let listening: AbortController | null = null

const reset = (end: HTMLElement, layer: HTMLElement) => {
  layer.append(end)
  end.style.width = ''
  end.style.height = ''
  layer.classList.remove('selecting')
}
const resetAll = () => layers.forEach(reset)

const listen = () => {
  if (listening) return
  listening = new AbortController()
  const opts = { signal: listening.signal }
  let pointerDown = false
  let prevRange: Range | null = null

  document.addEventListener('pointerdown', () => (pointerDown = true), opts)
  document.addEventListener('pointerup', () => {
    pointerDown = false
    resetAll()
  }, opts)
  window.addEventListener('blur', () => {
    pointerDown = false
    resetAll()
  }, opts)
  document.addEventListener('keyup', () => {
    if (!pointerDown) resetAll()
  }, opts)

  document.addEventListener('selectionchange', () => {
    const sel = document.getSelection()
    if (!sel || sel.rangeCount === 0) {
      prevRange = null
      return resetAll()
    }
    const range = sel.getRangeAt(0)
    for (const [layer, end] of layers) {
      if (range.intersectsNode(layer)) layer.classList.add('selecting')
      else reset(end, layer)
    }

    // Qual ponta está sendo arrastada? Se o fim não mudou, é o início.
    const modifyStart =
      !!prevRange &&
      (range.compareBoundaryPoints(Range.END_TO_END, prevRange) === 0 ||
        range.compareBoundaryPoints(Range.START_TO_END, prevRange) === 0)
    let anchor: Node | null = modifyStart ? range.startContainer : range.endContainer
    if (anchor.nodeType === Node.TEXT_NODE) anchor = anchor.parentNode
    if (!modifyStart && range.endOffset === 0 && anchor) {
      // a seleção termina no começo de um nó: a ponta real é o nó anterior com conteúdo
      do {
        while (anchor && !anchor.previousSibling) anchor = anchor.parentNode
        anchor = anchor?.previousSibling ?? null
      } while (anchor && !anchor.childNodes.length)
    }
    const parent = anchor?.parentElement
    const layer = parent?.closest<HTMLElement>('.textLayer')
    const end = layer && layers.get(layer)
    if (anchor && parent && layer && end) {
      end.style.width = layer.style.width
      end.style.height = layer.style.height
      parent.insertBefore(end, modifyStart ? anchor : anchor.nextSibling)
    }
    prevRange = range.cloneRange()
  }, opts)
}

/** Prepara uma camada de texto já renderizada. Devolve a função que a desliga. */
export const attachTextSelection = (layer: HTMLElement): (() => void) => {
  const end = document.createElement('div')
  end.className = 'endOfContent'
  layer.append(end)
  // no mouse, o `selecting` precisa valer já no mousedown, antes do primeiro selectionchange
  layer.addEventListener('mousedown', () => layer.classList.add('selecting'))
  layers.set(layer, end)
  listen()
  return () => {
    layers.delete(layer)
    end.remove()
    if (layers.size === 0) {
      listening?.abort()
      listening = null
    }
  }
}
