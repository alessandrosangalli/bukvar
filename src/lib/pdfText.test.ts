import { describe, expect, it } from 'vitest'
import { sentenceSpan, snapEnd, snapStart } from './pdfText'

const t = 'Он пришёл домой. Мама, конечно, ждала его. Потом они ужинали.'
const at = (s: string) => t.indexOf(s)

describe('sentenceSpan', () => {
  it('pega a frase inteira em volta da palavra tocada', () => {
    const s = sentenceSpan(t, at('конечно') + 2)!
    expect(t.slice(s.l, s.r)).toBe('Мама, конечно, ждала его.')
  })
  it('funciona na primeira e na última frase', () => {
    const a = sentenceSpan(t, 0)!
    expect(t.slice(a.l, a.r)).toBe('Он пришёл домой.')
    const b = sentenceSpan(t, at('ужинали'))!
    expect(t.slice(b.l, b.r)).toBe('Потом они ужинали.')
  })
  it('ignora toque fora de palavra', () => {
    expect(sentenceSpan(t, at('. Мама') + 1)).toBeNull()
  })
})

describe('alças por palavra', () => {
  it('o começo encaixa no início da palavra, ou na próxima se cair num espaço', () => {
    expect(snapStart(t, at('конечно') + 3, t.length)).toBe(at('конечно'))
    expect(snapStart(t, at(' конечно'), t.length)).toBe(at('конечно'))
  })
  it('o fim encaixa no fim da palavra e leva a pontuação junto', () => {
    expect(t.slice(0, snapEnd(t, at('Мама') + 1, 0))).toBe('Он пришёл домой. Мама,')
    expect(t.slice(0, snapEnd(t, at('ждала') + 2, 0))).toBe('Он пришёл домой. Мама, конечно, ждала')
  })
  it('o fim que cai num espaço volta para a palavra anterior', () => {
    expect(t.slice(0, snapEnd(t, at(' ждала'), 0))).toBe('Он пришёл домой. Мама, конечно,')
  })
  it('não cruza a outra alça', () => {
    expect(snapStart(t, at('его'), at('ждала') + 5)).toBeLessThan(at('ждала') + 5)
    expect(snapEnd(t, at('Мама'), at('ждала'))).toBeGreaterThan(at('ждала'))
  })
})
