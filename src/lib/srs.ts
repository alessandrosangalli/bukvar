/**
 * Agendador no estilo do Anki (SM-2), portado de server/app.py.
 * Passos de aprendizado em minutos, depois intervalos em dias multiplicados pela facilidade.
 * Tempos em milissegundos desde 1970. Funções puras: fáceis de portar para Lua (KOReader).
 */
export type CardState = 'new' | 'learning' | 'relearning' | 'review'
export type Srs = {
  state: CardState
  due: number
  ivl: number // dias
  ease: number
  step: number
  reps: number
  lapses: number
}
export type Grade = 1 | 2 | 3 | 4

export const MIN = 60_000
export const DAY = 86_400_000
export const LEARN_STEPS = [1 * MIN, 10 * MIN]
export const RELEARN_STEPS = [10 * MIN]
/** Mostra cartões em aprendizado que vencem nos próximos 20 min. */
export const LEARN_AHEAD = 20 * MIN
/** O dia de estudo vira às 4h. */
export const DAY_START_HOUR = 4

export const newSrs = (): Srs => ({ state: 'new', due: 0, ivl: 0, ease: 2.5, step: 0, reps: 0, lapses: 0 })

/** Início do dia de estudo (4h, hora local) que contém `ts`. */
export const dayStart = (ts: number) => {
  const d = new Date(ts - DAY_START_HOUR * 3_600_000)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), DAY_START_HOUR).getTime()
}

/** Meia-noite e 4h de daqui a N dias, respeitando horário de verão. */
const dueInDays = (days: number, now: number) => {
  const d = new Date(dayStart(now))
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + Math.round(days), DAY_START_HOUR).getTime()
}

export const schedule = (card: Srs, grade: Grade, now: number, rand: () => number = Math.random, fuzz = true): Srs => {
  const c: Srs = { ...card, reps: card.reps + 1 }
  const st = card.state

  const graduate = (days: number) => {
    days = Math.max(1, days)
    if (fuzz && days > 4) days *= 0.95 + rand() * 0.1
    days = Math.floor(days + 0.5)
    Object.assign(c, { state: 'review', ivl: days, step: 0, due: dueInDays(days, now) })
  }

  if (st !== 'review') {
    const steps = st === 'relearning' ? RELEARN_STEPS : LEARN_STEPS
    if (st === 'new') Object.assign(c, { state: 'learning', step: 0 })
    const step = Math.min(c.step, steps.length - 1)
    if (grade === 1) Object.assign(c, { step: 0, due: now + steps[0]! })
    else if (grade === 2) {
      const wait = step === 0 && steps.length > 1 ? (steps[0]! + steps[1]!) / 2 : steps[step]! * 1.5
      c.due = now + wait
    } else if (grade === 3) {
      if (step + 1 < steps.length) Object.assign(c, { step: step + 1, due: now + steps[step + 1]! })
      else graduate(st === 'relearning' ? c.ivl : 1)
    } else graduate(st === 'relearning' ? c.ivl + 1 : 4)
    return c
  }

  const late = Math.max(0, (now - c.due) / DAY)
  const ivl = Math.max(1, c.ivl)
  const ease = c.ease
  if (grade === 1) {
    Object.assign(c, {
      lapses: c.lapses + 1,
      ease: Math.max(1.3, ease - 0.2),
      state: 'relearning',
      step: 0,
      ivl: Math.max(1, Math.round(ivl * 0.5)),
      due: now + RELEARN_STEPS[0]!,
    })
    return c
  }
  const hard = Math.max(ivl + 1, (ivl + late / 4) * 1.2)
  const good = Math.max(hard + 1, (ivl + late / 2) * ease)
  const easy = Math.max(good + 1, (ivl + late) * ease * 1.3)
  let next: number
  if (grade === 2) {
    c.ease = Math.max(1.3, ease - 0.15)
    next = hard
  } else if (grade === 3) next = good
  else {
    c.ease = ease + 0.15
    next = easy
  }
  graduate(Math.min(next, 36500))
  return c
}

export const fmtWait = (ms: number) => {
  const s = ms / 1000
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min`
  if (s < 86400 * 0.9) return `${Math.round(s / 3600)} h`
  const d = s / 86400
  const one = (x: number, u: string) => `${x.toFixed(1).replace(/\.0$/, '').replace('.', ',')} ${u}`
  if (d < 30) return `${Math.round(d)} d`
  if (d < 365) return one(d / 30, 'm')
  return one(d / 365, 'a')
}

/** Quanto tempo cada botão daria: {1: "1 min", 2: "6 min", ...}. */
export const preview = (c: Srs, now: number) =>
  Object.fromEntries(
    ([1, 2, 3, 4] as Grade[]).map((g) => {
      const n = schedule(c, g, now, Math.random, false)
      return [g, fmtWait(n.state === 'review' ? n.ivl * DAY : n.due - now)]
    }),
  ) as Record<Grade, string>

/** Situação curta para a lista de vocabulário. */
export const statusLabel = (c: Srs, now: number): { cls: string; text: string } => {
  if (c.state === 'new') return { cls: 'c-new', text: 'nova' }
  const left = c.due - now
  if (left <= 0) return { cls: 'c-rev', text: 'hoje' }
  if (c.state !== 'review') return { cls: 'c-learn', text: 'aprendendo' }
  const d = Math.ceil(left / DAY)
  return { cls: '', text: d < 31 ? `em ${d} d` : d < 365 ? `em ${Math.round(d / 30)} m` : `em ${(d / 365).toFixed(1)} a` }
}
