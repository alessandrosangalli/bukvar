import { describe, expect, it } from 'vitest'
// gravado pelo plugin do KOReader (bukvar.koplugin, spec/run.lua → spec/koreader_bukvar.json)
import kindle from './__fixtures__/koreader_bukvar.json'
import { merge, sameContent } from './merge'
import { pendingSentences } from './queue'
import { emptyData, parseData } from './schema'
import { schedule } from './srs'

describe('bukvar.json gravado no Kindle (plugin do KOReader)', () => {
  const d = parseData(kindle)

  it('o app lê o arquivo sem perder nada', () => {
    expect(Object.keys(d.words).sort()).toEqual(['k0ead0000001', 'k0ead0000002', 'k0ead0000003', 'k0ead0000004'])
    expect(d.words.k0ead0000004).toMatchObject({
      kind: 'sentence', lemma: 'Мы стали читать книги о старом замке.', sentence: 'Мы стали читать книги о старом замке.', page: 3,
    })
    const w = d.words.k0ead0000001!
    expect(w).toMatchObject({
      lemma: 'сказать', form: 'сказал', stressed: 'сказа́ть', page: 7, created: 1797000000000,
      sentence: 'Она сказала, что ещё не видела Москвы.', aiReviewed: false,
    })
    expect(w.srs).toMatchObject({ state: 'new', due: 0, reps: 0 })
    expect(w.sentencePt ?? null).toBeNull()
    expect(d.words.k0ead0000003!.deleted).toBe(true)
    expect(d.settings).toMatchObject({ newLimit: 20, retention: 0.9 })
  })

  it('mescla com os dados do celular, e a exclusão feita no Kindle chega', () => {
    const phone = emptyData()
    phone.words.k0ead0000003 = { id: 'k0ead0000003', lemma: 'замок', form: 'замке', created: 1797000002000,
      srs: d.words.k0ead0000003!.srs, updated: 1797000002000 }
    const m = merge(phone, d)
    expect(Object.keys(m.words)).toHaveLength(4)
    expect(m.words.k0ead0000003!.deleted).toBe(true)
    expect(sameContent(m, phone)).toBe(false)
  })

  it('os cartões do Kindle entram no agendador como novos', () => {
    const n = schedule(d.words.k0ead0000001!.srs, 3, 1797000005000, { fuzz: false })
    expect(n.state).toBe('learning')
  })

  it('as frases sem tradução ficam para o celular traduzir (também os cartões de frase)', () => {
    expect(pendingSentences(d).map((w) => w.id).sort()).toEqual(['k0ead0000001', 'k0ead0000004'])
    const done = structuredClone(d)
    done.words.k0ead0000001!.sentencePt = 'Ela disse que ainda não tinha visto Moscou.'
    done.words.k0ead0000004!.sentencePt = 'Começamos a ler livros sobre o velho castelo.'
    expect(pendingSentences(done)).toEqual([])
  })
})
