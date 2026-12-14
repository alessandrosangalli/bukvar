/**
 * Agendador FSRS-6 (o padrão do Anki desde a 23.10), seguindo o py-fsrs com os parâmetros padrão.
 * Cada cartão guarda uma memória: estabilidade `s` (dias até a chance de lembrar cair a 90%) e
 * dificuldade `d` (1–10). O intervalo é o tempo até a chance de lembrar cair à retenção desejada.
 * Passos de aprendizado em minutos, como no Anki. Tempos em milissegundos desde 1970.
 * Funções puras e sem dependências: fáceis de portar para Lua (KOReader).
 */
export type CardState = 'new' | 'learning' | 'relearning' | 'review'
export type Srs = {
  state: CardState
  due: number
  ivl: number // dias (último intervalo de revisão)
  step: number
  reps: number
  lapses: number
  /** estabilidade em dias (null: cartão novo ou ainda do SM-2) */
  s?: number | null
  /** dificuldade, 1 (fácil) a 10 */
  d?: number | null
  /** quando foi a última resposta (ms) */
  last?: number | null
  /** facilidade do antigo SM-2: só serve para converter cartões sem histórico */
  ease?: number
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
export const MAX_IVL = 36500
export const DEFAULT_RETENTION = 0.9

/** Parâmetros padrão do FSRS-6 (py-fsrs DEFAULT_PARAMETERS). */
export const W = [
  0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483,
  0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
] as const
const w = (i: number) => W[i]!
const DECAY = -w(20)
const FACTOR = 0.9 ** (1 / DECAY) - 1
const S_MIN = 0.001

export const newSrs = (): Srs => ({ state: 'new', due: 0, ivl: 0, step: 0, reps: 0, lapses: 0, s: null, d: null, last: null })

/** Início do dia de estudo (4h, hora local) que contém `ts`. */
export const dayStart = (ts: number) => {
  const d = new Date(ts - DAY_START_HOUR * 3_600_000)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), DAY_START_HOUR).getTime()
}

/** Dias de estudo entre duas datas (0 = mesmo dia). */
export const daysBetween = (from: number, to: number) => Math.max(0, Math.round((dayStart(to) - dayStart(from)) / DAY))

/** Meia-noite e 4h de daqui a N dias, respeitando horário de verão. */
const dueInDays = (days: number, now: number) => {
  const d = new Date(dayStart(now))
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + Math.round(days), DAY_START_HOUR).getTime()
}

// ----------------------------------------------------------------- memória
const clampD = (d: number) => Math.min(10, Math.max(1, d))
const clampS = (s: number) => Math.max(S_MIN, s)

/** Chance de lembrar depois de `t` dias com estabilidade `s`. */
export const retrievability = (t: number, s: number) => (1 + (FACTOR * t) / s) ** DECAY

/** Dias até a chance de lembrar cair a `r`. */
export const nextInterval = (s: number, r = DEFAULT_RETENTION) =>
  Math.min(MAX_IVL, Math.max(1, Math.round((s / FACTOR) * (r ** (1 / DECAY) - 1))))

const initS = (g: Grade) => clampS(w(g - 1))
const initD = (g: Grade, clamp = true) => {
  const d = w(4) - Math.exp(w(5) * (g - 1)) + 1
  return clamp ? clampD(d) : d
}
const nextD = (d: number, g: Grade) => {
  const delta = -w(6) * (g - 3)
  const damped = d + ((10 - d) * delta) / 9
  return clampD(w(7) * initD(4, false) + (1 - w(7)) * damped)
}
const recallS = (d: number, s: number, r: number, g: Grade) =>
  s *
  (1 +
    Math.exp(w(8)) *
      (11 - d) *
      s ** -w(9) *
      (Math.exp((1 - r) * w(10)) - 1) *
      (g === 2 ? w(15) : 1) *
      (g === 4 ? w(16) : 1))
const forgetS = (d: number, s: number, r: number) =>
  Math.min(w(11) * d ** -w(12) * ((s + 1) ** w(13) - 1) * Math.exp((1 - r) * w(14)), s / Math.exp(w(17) * w(18)))
const shortTermS = (s: number, g: Grade) => {
  let inc = Math.exp(w(17) * (g - 3 + w(18))) * s ** -w(19)
  if (g >= 2) inc = Math.max(inc, 1)
  return clampS(s * inc)
}

export type Memory = { s: number; d: number }

/** Nova memória depois de responder `g`, `elapsed` dias após a última resposta. */
export const nextMemory = (m: Memory | null, elapsed: number, g: Grade): Memory => {
  if (!m) return { s: initS(g), d: initD(g) }
  if (elapsed < 1) return { s: shortTermS(m.s, g), d: nextD(m.d, g) }
  const r = retrievability(elapsed, m.s)
  return { s: clampS(g === 1 ? forgetS(m.d, m.s, r) : recallS(m.d, m.s, r, g)), d: nextD(m.d, g) }
}

/** Refaz a memória a partir das respostas (em ordem), desde que o cartão era novo. */
export const replay = (answers: { ts: number; grade: number }[]): Pick<Srs, 's' | 'd' | 'last'> => {
  let m: Memory | null = null
  let last: number | null = null
  for (const a of answers) {
    m = nextMemory(m, last === null ? 0 : daysBetween(last, a.ts), a.grade as Grade)
    last = a.ts
  }
  return { s: m?.s ?? null, d: m?.d ?? null, last }
}

/** Estimativa para um cartão do SM-2 sem histórico: estabilidade ≈ intervalo, dificuldade pela facilidade. */
export const fromSm2 = (c: Srs, now: number): Srs => {
  if (c.state === 'new' || c.s != null) return c
  const ease = c.ease ?? 2.5
  const review = c.state === 'review' || c.ivl > 0
  return {
    ...c,
    s: review ? Math.max(c.ivl, 1) : initS(3),
    d: clampD(5 + ((2.5 - ease) * 5) / 1.2),
    last: review ? Math.min(now, c.due - Math.max(c.ivl, 1) * DAY) : Math.min(now, c.due),
  }
}

// -------------------------------------------------------------- agendamento
export type Options = { retention?: number; rand?: () => number; fuzz?: boolean }

const FUZZ_RANGES: [number, number, number][] = [
  [2.5, 7, 0.15],
  [7, 20, 0.1],
  [20, Infinity, 0.05],
]
export const fuzzed = (days: number, rand: () => number) => {
  if (days < 2.5) return days
  let delta = 1
  for (const [start, end, f] of FUZZ_RANGES) delta += f * Math.max(Math.min(days, end) - start, 0)
  let lo = Math.round(days - delta)
  const hi = Math.min(Math.round(days + delta), MAX_IVL)
  lo = Math.min(Math.max(2, lo), hi)
  return Math.min(Math.floor(rand() * (hi - lo + 1) + lo), MAX_IVL)
}

/**
 * Responde um cartão. O cartão precisa ter memória (`s`, `d`), a não ser que seja novo;
 * cartões antigos do SM-2 passam antes por `replay` ou `fromSm2`.
 */
export const schedule = (card: Srs, grade: Grade, now: number, opt: Options = {}): Srs => {
  const { retention = DEFAULT_RETENTION, rand = Math.random, fuzz = true } = opt
  const src = fromSm2(card, now)
  const c: Srs = { ...src, reps: src.reps + 1, last: now }
  delete c.ease
  const st = src.state
  const prev = src.s != null && src.d != null && st !== 'new' ? { s: src.s, d: src.d } : null
  const elapsed = src.last != null ? daysBetween(src.last, now) : 0
  const m = nextMemory(prev, elapsed, grade)
  Object.assign(c, m)

  const toReview = (days: number) => {
    if (fuzz) days = fuzzed(days, rand)
    Object.assign(c, { state: 'review', ivl: days, step: 0, due: dueInDays(days, now) })
  }

  if (st === 'review') {
    if (grade === 1) {
      Object.assign(c, { state: 'relearning', step: 0, lapses: c.lapses + 1, due: now + RELEARN_STEPS[0]! })
      return c
    }
    // Difícil < Bom < Fácil, como no Anki: as três respostas sempre dão intervalos diferentes
    const ivls = ([2, 3, 4] as Grade[]).map((g) => nextInterval(nextMemory(prev, elapsed, g).s, retention))
    let [hard, good, easy] = ivls as [number, number, number]
    hard = Math.min(hard, good)
    good = Math.max(good, hard + 1)
    easy = Math.max(easy, good + 1)
    toReview(Math.min(MAX_IVL, grade === 2 ? hard : grade === 3 ? good : easy))
    return c
  }

  const steps = st === 'relearning' ? RELEARN_STEPS : LEARN_STEPS
  if (st === 'new') c.state = 'learning'
  const step = st === 'new' ? 0 : c.step
  if (step >= steps.length && grade > 1) toReview(nextInterval(m.s, retention))
  else if (grade === 1) Object.assign(c, { step: 0, due: now + steps[0]! })
  else if (grade === 2) {
    const wait = step === 0 ? (steps.length > 1 ? (steps[0]! + steps[1]!) / 2 : steps[0]! * 1.5) : steps[step]!
    Object.assign(c, { step, due: now + wait })
  } else if (grade === 3 && step + 1 < steps.length) Object.assign(c, { step: step + 1, due: now + steps[step + 1]! })
  else toReview(nextInterval(m.s, retention))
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
export const preview = (c: Srs, now: number, retention = DEFAULT_RETENTION) =>
  Object.fromEntries(
    ([1, 2, 3, 4] as Grade[]).map((g) => {
      const n = schedule(c, g, now, { retention, fuzz: false })
      return [g, fmtWait(n.state === 'review' ? n.ivl * DAY : n.due - now)]
    }),
  ) as Record<Grade, string>

/** Chance de lembrar agora (0–1), ou null para cartões novos. */
export const recallChance = (c: Srs, now: number) =>
  c.state === 'new' || c.s == null || c.last == null ? null : retrievability(daysBetween(c.last, now), c.s)

/** Situação curta para a lista de vocabulário. */
export const statusLabel = (c: Srs, now: number): { cls: string; text: string } => {
  if (c.state === 'new') return { cls: 'c-new', text: 'nova' }
  const left = c.due - now
  if (left <= 0) return { cls: 'c-rev', text: 'hoje' }
  if (c.state !== 'review') return { cls: 'c-learn', text: 'aprendendo' }
  const d = Math.ceil(left / DAY)
  return { cls: '', text: d < 31 ? `em ${d} d` : d < 365 ? `em ${Math.round(d / 30)} m` : `em ${(d / 365).toFixed(1)} a` }
}
