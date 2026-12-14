import { describe, expect, it } from 'vitest'
import { counts, nextCard } from './queue'
import { emptyData, type AppData, type Word } from './schema'
import { newSrs, schedule } from './srs'

const w = (id: string, created: number, srs = newSrs()): Word => ({ id, lemma: id, form: id, created, srs, updated: created })

describe('fila de flashcards', () => {
  const now = new Date(2026, 5, 10, 12).getTime()
  const d: AppData = {
    ...emptyData(),
    words: {
      n1: w('n1', 1),
      n2: w('n2', 2),
      r1: w('r1', 0, { ...newSrs(), state: 'review', ivl: 3, due: now - 1000 }),
      l1: w('l1', 0, { ...newSrs(), state: 'learning', due: now + 5 * 60_000 }),
    },
  }

  it('conta novas, aprendendo e revisões', () => {
    expect(counts(d, now)).toMatchObject({ new: 2, learn: 1, review: 1, newTotal: 2 })
  })

  it('revisões vencidas antes das novas; aprendizado próximo por último', () => {
    expect(nextCard(d, now).card!.id).toBe('r1')
    const noReview = { ...d, words: { ...d.words, r1: { ...d.words.r1!, deleted: true } } }
    expect(nextCard(noReview, now).card!.id).toBe('n1')
    const noNew = { ...noReview, settings: { newLimit: 0, retention: 0.9, updated: 0 } }
    expect(nextCard(noNew, now).card!.id).toBe('l1')
  })

  it('respeita o limite de novas por dia', () => {
    const done = { ...d, settings: { newLimit: 1, retention: 0.9, updated: 0 }, reviews: { x: { id: 'x', wordId: 'n0', ts: now - 1000, grade: 3, wasNew: true, before: newSrs(), updated: 0 } } }
    expect(counts(done, now).new).toBe(0)
  })

  it('sem cartões, diz quando vem o próximo', () => {
    const later = schedule(newSrs(), 4, now)
    const r = nextCard({ ...emptyData(), words: { a: w('a', 0, later) } }, now)
    expect(r.card).toBeNull()
    expect(r.nextDue).toBe(later.due)
  })
})
