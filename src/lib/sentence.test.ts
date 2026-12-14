import { describe, expect, it } from 'vitest'
import type { Lookup } from './dict'
import { stressSentence, withCase } from './sentence'

const DICT: Record<string, [string, string | null]> = {
  мы: ['мы', '[mɨ]'],
  читали: ['чита́ли', '[t͡ɕɪˈtalʲɪ]'],
  книги: ['кни́ги', '[ˈknʲiɡʲɪ]'],
  ещё: ['ещё', '[(j)ɪˈɕːɵ]'],
  еще: ['ещё', '[(j)ɪˈɕːɵ]'],
}
const fake = async (w: string): Promise<Lookup> => {
  const k = w.toLowerCase().replace(/[́̀]/g, '')
  const hit = DICT[k]
  return { word: w, stressed: hit?.[0] ?? null, ipa: hit?.[1] ?? null, analyses: [], entries: [] }
}

describe('withCase', () => {
  it('mantém as maiúsculas do texto', () => {
    expect(withCase('Книги', 'кни́ги')).toBe('Кни́ги')
    expect(withCase('КНИГИ', 'кни́ги')).toBe('КНИ́ГИ')
  })
  it('põe o ё do dicionário', () => {
    expect(withCase('Еще', 'ещё')).toBe('Ещё')
  })
  it('letras diferentes: fica a do dicionário', () => {
    expect(withCase('книгу', 'кни́ги')).toBe('книгу')
  })
  it('ё do texto fica, sem acento; uma sílaba sem acento', () => {
    expect(withCase('ещё', 'еще́')).toBe('ещё')
    expect(withCase('Шёл', 'шел')).toBe('Шёл')
    expect(withCase('что', 'что́')).toBe('что')
  })
})

describe('stressSentence', () => {
  it('marca a tônica e junta a IPA, mantendo pontuação e espaços', async () => {
    const r = await stressSentence('Мы читали книги, еще!', fake)
    expect(r.stressed).toBe('Мы чита́ли кни́ги, ещё!')
    expect(r.ipa).toBe('[mɨ t͡ɕɪˈtalʲɪ ˈknʲiɡʲɪ (j)ɪˈɕːɵ]')
  })
  it('palavra fora do dicionário fica como está', async () => {
    const r = await stressSentence('Мы фыва книги', fake)
    expect(r.stressed).toBe('Мы фыва кни́ги')
    expect(r.ipa).toBe('[mɨ фыва ˈknʲiɡʲɪ]')
  })
  it('palavra com hífen sem IPA: junta a de cada parte', async () => {
    const r = await stressSentence('книги-мы', fake)
    expect(r.ipa).toBe('[ˈknʲiɡʲɪ-mɨ]')
  })
  it('sem nenhuma pronúncia: ipa nula', async () => {
    expect((await stressSentence('фыва олдж', fake)).ipa).toBe(null)
    expect((await stressSentence('hello', fake)).stressed).toBe('hello')
  })
})
