// Gera os casos de referência do agendador a partir do TypeScript (src/lib/srs.ts) para o port em Lua do
// plugin do KOReader (github.com/alessandrosangalli/bukvar.koplugin). Rodar de novo quando srs.ts mudar:
//
//   for tz in America/Sao_Paulo Europe/Berlin; do
//     TZ=$tz node --experimental-strip-types --no-warnings tools/gen_koreader_ref.mjs ../bukvar.koplugin/spec
//   done
//   cp src/lib/__fixtures__/fsrs_ref.json ../bukvar.koplugin/spec/
//
// Grava <pasta>/ref_<fuso>.json. O fuso importa: o dia de estudo vira às 4h da hora local.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const srs = await import('../src/lib/srs.ts')
const tz = process.env.TZ
if (!tz) throw new Error('defina TZ (ex.: TZ=America/Sao_Paulo)')

// gerador determinístico (mulberry32)
let seed = 20261214
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = seed
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const pick = (xs) => xs[Math.floor(rnd() * xs.length)]
const grade = () => {
  const x = rnd()
  return x < 0.15 ? 1 : x < 0.3 ? 2 : x < 0.85 ? 3 : 4
}
const { MIN, DAY } = srs
const T0 = new Date(2025, 0, 1).getTime()
const T1 = new Date(2027, 0, 1).getTime()

// ---------------------------------------------------------------- sequências
const sequences = []
for (let n = 0; n < 80; n++) {
  const retention = pick([0.9, 0.9, 0.85, 0.95, 0.8])
  let now = Math.floor(T0 + rnd() * (T1 - T0))
  let card
  if (n % 8 === 7) {
    // cartão de antes do FSRS (SM-2, sem memória)
    const ivl = pick([0, 1, 3, 12, 40, 200])
    card = {
      state: ivl ? 'review' : pick(['learning', 'relearning']),
      due: now - Math.floor(rnd() * 3 * DAY),
      ivl,
      step: 0,
      reps: 4,
      lapses: 1,
      ease: pick([1.3, 2.1, 2.5, 2.9]),
    }
  } else card = srs.newSrs()
  const first = card
  const steps = []
  const len = 5 + Math.floor(rnd() * 10)
  for (let i = 0; i < len; i++) {
    const g = grade()
    const fuzz = rnd() < 0.5
    const r = rnd()
    const before = card
    const out = srs.schedule(card, g, now, { retention, fuzz, rand: () => r })
    steps.push({
      now,
      grade: g,
      fuzz,
      r,
      preview: srs.preview(before, now, retention),
      recall: srs.recallChance(before, now),
      out,
    })
    card = out
    // próxima resposta: no vencimento, um pouco antes ou bem depois
    const x = rnd()
    if (x < 0.6) now = Math.max(now + MIN, card.due) + Math.floor(rnd() * (card.state === 'review' ? 2 * DAY : 30 * MIN))
    else if (x < 0.8) now = now + Math.floor(rnd() * 6 * 3_600_000) + MIN
    else now = Math.max(now, card.due) + Math.floor(rnd() * 60 * DAY)
  }
  sequences.push({ retention, card: first, steps })
}

// ---------------------------------------------------------------- datas
const dates = []
for (let i = 0; i < 300; i++) {
  const a = Math.floor(T0 + rnd() * (T1 - T0))
  const b = a + Math.floor(rnd() * 400 * DAY)
  dates.push({ a, b, dayStart: srs.dayStart(a), days: srs.daysBetween(a, b) })
}
// perto das 4h e das mudanças de horário de verão (Europa: fim de março e de outubro)
for (const [y, m, d] of [[2026, 2, 29], [2026, 9, 25], [2026, 5, 10], [2025, 11, 31]]) {
  for (let h = -2; h <= 30; h++) {
    for (const mi of [0, 59]) {
      const a = new Date(y, m, d, h, mi).getTime()
      dates.push({ a, b: a + 3 * DAY, dayStart: srs.dayStart(a), days: srs.daysBetween(a, a + 3 * DAY) })
    }
  }
}

// ---------------------------------------------------------------- replay e fmtWait
const replays = []
for (let i = 0; i < 40; i++) {
  let ts = Math.floor(T0 + rnd() * (T1 - T0))
  const answers = []
  for (let j = 0; j < 1 + Math.floor(rnd() * 8); j++) {
    answers.push({ ts, grade: grade() })
    ts += Math.floor(rnd() * (rnd() < 0.3 ? 30 * MIN : 20 * DAY))
  }
  replays.push({ answers, out: srs.replay(answers) })
}
const waits = []
for (const ms of [0, 1, 30_000, 89_999, 90_000, 59 * MIN, 60 * MIN, 21 * 60 * MIN, 22 * 60 * MIN, 29 * DAY, 30 * DAY,
  45 * DAY, 364 * DAY, 365 * DAY, 400 * DAY, 3650 * DAY]) waits.push({ ms, out: srs.fmtWait(ms) })
for (let i = 0; i < 100; i++) {
  const ms = Math.floor(rnd() ** 3 * 2000 * DAY)
  waits.push({ ms, out: srs.fmtWait(ms) })
}

const outDir = process.argv[2]
if (!outDir) throw new Error('diga a pasta de saída (ex.: ../bukvar.koplugin/spec)')
mkdirSync(outDir, { recursive: true })
const file = join(outDir, `ref_${tz.replace(/\//g, '_')}.json`)
writeFileSync(file, JSON.stringify({ tz, sequences, dates, replays, waits }))
console.log(`${file}: ${sequences.length} sequências, ${dates.length} datas, ${replays.length} replays, ${waits.length} esperas`)
