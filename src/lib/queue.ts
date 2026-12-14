/** Fila de flashcards (portada de review_next/queue_counts do servidor). Funções puras. */
import type { AppData, Word } from './schema'
import { dayStart, fromSm2, LEARN_AHEAD, replay, type Srs } from './srs'

const live = (d: AppData) => Object.values(d.words).filter((w) => !w.deleted)
const liveReviews = (d: AppData) => Object.values(d.reviews).filter((r) => !r.deleted)

export type Counts = { new: number; learn: number; review: number; doneToday: number; newTotal: number }

export const counts = (d: AppData, now: number): Counts => {
  const today = dayStart(now)
  const words = live(d)
  const reviews = liveReviews(d).filter((r) => r.ts >= today)
  const newDone = reviews.filter((r) => r.wasNew).length
  const newLeft = Math.max(0, d.settings.newLimit - newDone)
  const nNew = words.filter((w) => w.srs.state === 'new').length
  return {
    new: Math.min(nNew, newLeft),
    learn: words.filter((w) => (w.srs.state === 'learning' || w.srs.state === 'relearning') && w.srs.due <= now + LEARN_AHEAD).length,
    review: words.filter((w) => w.srs.state === 'review' && w.srs.due <= now).length,
    doneToday: reviews.length,
    newTotal: nNew,
  }
}

const byDue = (a: Word, b: Word) => a.srs.due - b.srs.due
const learning = (w: Word) => w.srs.state === 'learning' || w.srs.state === 'relearning'

/** Próximo cartão: aprendizado vencido, revisões vencidas, novas (até o limite), aprendizado nos próximos 20 min. */
export const nextCard = (d: AppData, now: number): { card: Word | null; counts: Counts; nextDue: number | null } => {
  const c = counts(d, now)
  const words = live(d)
  const pick =
    words.filter((w) => learning(w) && w.srs.due <= now).sort(byDue)[0] ??
    words.filter((w) => w.srs.state === 'review' && w.srs.due <= now).sort(byDue)[0] ??
    (c.new ? words.filter((w) => w.srs.state === 'new').sort((a, b) => a.created - b.created)[0] : undefined) ??
    words.filter((w) => learning(w) && w.srs.due <= now + LEARN_AHEAD).sort(byDue)[0] ??
    null
  const scheduled = words.filter((w) => w.srs.state !== 'new').map((w) => w.srs.due)
  return { card: pick, counts: c, nextDue: pick ? null : scheduled.length ? Math.min(...scheduled) : null }
}

/** A última resposta (para desfazer). */
export const lastReview = (d: AppData) => liveReviews(d).sort((a, b) => b.ts - a.ts)[0] ?? null

/**
 * O `srs` do cartão com a memória do FSRS preenchida. Cartões de antes do FSRS (sem `s`) têm a
 * memória refeita pelo histórico de respostas desde a última vez que estavam novos; sem histórico,
 * ela é estimada pelo intervalo e pela facilidade do SM-2. Datas e estado do cartão não mudam.
 */
export const withMemory = (d: AppData, w: Word, now: number): Srs => {
  const c = w.srs
  if (c.state === 'new' || (c.s != null && c.d != null)) return c
  const hist = liveReviews(d)
    .filter((r) => r.wordId === w.id)
    .sort((a, b) => a.ts - b.ts)
  let start = -1
  hist.forEach((r, i) => r.wasNew && (start = i))
  if (start < 0) return fromSm2(c, now)
  const m = replay(hist.slice(start))
  return m.s == null ? fromSm2(c, now) : { ...c, ...m }
}

/**
 * Palavras com frase e sem a tradução dela: as salvas no Kindle (KOReader), que não traduz para o português
 * offline. O app completa no aparelho (fillSentenceTranslations em store.ts).
 */
export const pendingSentences = (d: AppData) =>
  live(d).filter((w) => !!w.sentence?.trim() && !w.sentencePt?.trim())
