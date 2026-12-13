import { describe, expect, it } from 'vitest'
import { applyStress, tagsPt } from './dict'
import { cleanSelection, sentenceAround, splitSentences, wordAt } from './pdfText'
import { fnv1a, key, normSentence } from './text'

describe('texto', () => {
  it('normaliza chaves como o dicionário', () => {
    expect(key('Ещё́')).toBe('еще')
    expect(normSentence(' Я  читаю\nкни́гу ')).toBe('я читаю книгу')
  })
  it('hash igual ao do Python', () => {
    expect(fnv1a('книга')).toBe(3661514707) // tools/build_dict_app.py fnv1a('книга')
  })
  it('reconstrói a tônica', () => {
    expect(applyStress('книги', [3])).toBe('кни́ги')
    expect(applyStress('мама', [2])).toBe('ма́ма')
    expect(applyStress('еще', 'ещё')).toBe('ещё')
  })
  it('traduz etiquetas gramaticais', () => {
    expect(tagsPt('singular,genitive')).toEqual(['genitivo', 'singular'])
    expect(tagsPt('participle,past,passive')).toEqual(['particípio', 'passado', 'voz passiva'])
    expect(tagsPt('adverbial,participle,present')).toEqual(['gerúndio (деепричастие)', 'presente'])
  })
  it('acha a palavra e a frase', () => {
    const t = 'Он читал. Мы читаем т. е. учимся! Конец'
    const w = wordAt(t, 14)!
    expect(w.word).toBe('читаем')
    expect(sentenceAround(t, w.l, w.r).text).toBe('Мы читаем т. е. учимся!')
    expect(wordAt('кто-то пришёл', 1)!.word).toBe('кто-то')
  })
  it('limpa seleções e divide frases', () => {
    expect(cleanSelection('про¬ \n читал  это')).toBe('прочитал это')
    expect(splitSentences('Он пришёл. Мы ушли! «Да» — сказал.')).toEqual(['Он пришёл.', 'Мы ушли!', '«Да» — сказал.'])
  })
})
