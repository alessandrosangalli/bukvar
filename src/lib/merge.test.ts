import { describe, expect, it } from 'vitest'
import { merge, sameContent, TOMBSTONE_TTL } from './merge'
import { emptyData, type AppData, type Word } from './schema'
import { newSrs } from './srs'

const word = (id: string, updated: number, extra: Partial<Word> = {}): Word => ({
  id, lemma: id, form: id, created: 0, srs: newSrs(), updated, ...extra,
})
const data = (words: Word[], updatedAt = 1): AppData => ({ ...emptyData(), updatedAt, words: Object.fromEntries(words.map((w) => [w.id, w])) })

describe('mescla registro a registro', () => {
  it('junta o que cada aparelho criou', () => {
    const m = merge(data([word('a', 1)]), data([word('b', 2)]))
    expect(Object.keys(m.words).sort()).toEqual(['a', 'b'])
  })

  it('fica com a versão mais recente de cada registro', () => {
    const m = merge(data([word('a', 5, { meaning: 'novo' }), word('b', 1)]), data([word('a', 3, { meaning: 'velho' }), word('b', 9, { meaning: 'pc' })]))
    expect(m.words.a!.meaning).toBe('novo')
    expect(m.words.b!.meaning).toBe('pc')
  })

  it('uma exclusão vence uma edição mais antiga e some depois de um tempo', () => {
    const now = 10 * TOMBSTONE_TTL
    const m = merge(data([word('a', now - 1, { deleted: true })]), data([word('a', now - 5)]), now)
    expect(m.words.a!.deleted).toBe(true)
    const later = merge(m, emptyData(), now + TOMBSTONE_TTL + 1)
    expect(later.words.a).toBeUndefined()
  })

  it('detecta quando não há nada novo', () => {
    const a = data([word('a', 1)], 5)
    expect(sameContent(merge(a, data([word('a', 1)], 9)), a)).toBe(true)
    expect(sameContent(merge(a, data([word('b', 1)])), a)).toBe(false)
  })
})
