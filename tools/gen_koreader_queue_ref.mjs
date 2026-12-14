// Casos de referência da fila de flashcards (src/lib/queue.ts) para a revisão no plugin do KOReader
// (github.com/alessandrosangalli/bukvar.koplugin, bukvar_queue.lua).
//
//   TZ=America/Sao_Paulo node --experimental-strip-types --no-warnings tools/gen_koreader_queue_ref.mjs ../bukvar.koplugin/spec
//
// Grava <pasta>/queue_ref.json: baralhos aleatórios (cartões novos, em aprendizado, em revisão, de antes do FSRS
// com e sem histórico), e para cada um, em vários momentos, as contagens, o próximo cartão, a memória e a prévia
// dos botões; depois uma sequência de respostas (com o sorteio do fuzz fixo).
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const outDir = process.argv[2]
if (!outDir) throw new Error('diga a pasta de saída (ex.: ../bukvar.koplugin/spec)')
const tz = process.env.TZ
if (tz !== 'America/Sao_Paulo') throw new Error('rode com TZ=America/Sao_Paulo (o fuso dos testes)')
const root = resolve(import.meta.dirname, '..')

// queue.ts importa './schema' e './srs' sem extensão: roda cópias ajustadas dentro do projeto (para achar o zod)
const tmp = join(root, 'dict-out/.gen-queue-ref') // fora do node_modules (o node não tira tipos de lá); dict-out é ignorado pelo git
mkdirSync(tmp, { recursive: true })
for (const f of ['queue', 'schema', 'srs'])
  writeFileSync(
    join(tmp, `${f}.ts`),
    readFileSync(join(root, `src/lib/${f}.ts`), 'utf8').replace(/from '\.\/(schema|srs)'/g, "from './$1.ts'"),
  )
const q = await import(join(tmp, 'queue.ts'))
const srs = await import(join(tmp, 'srs.ts'))
const { emptyData } = await import(join(tmp, 'schema.ts'))
rmSync(tmp, { recursive: true, force: true })

let seed = 7
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = seed
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const pick = (xs) => xs[Math.floor(rnd() * xs.length)]
const { MIN, DAY } = srs
const T0 = new Date(2026, 5, 10, 12).getTime()

const decks = []
for (let n = 0; n < 40; n++) {
  const d = emptyData()
  d.settings = { newLimit: pick([0, 1, 3, 20]), retention: pick([0.9, 0.85, 0.95]), updated: 0 }
  const now0 = T0 + Math.floor(rnd() * 30 * DAY)
  const nWords = 1 + Math.floor(rnd() * 12)
  for (let i = 0; i < nWords; i++) {
    const id = `w${n}_${i}`
    const kind = pick(['new', 'new', 'learning', 'relearning', 'review', 'review', 'sm2', 'sm2hist'])
    let s = srs.newSrs()
    if (kind === 'learning' || kind === 'relearning')
      s = { ...srs.newSrs(), state: kind, step: 0, due: now0 + Math.floor((rnd() - 0.3) * 60 * MIN), reps: 1, s: 1 + rnd() * 3, d: 3 + rnd() * 5, last: now0 - 5 * MIN }
    else if (kind === 'review') {
      const ivl = 1 + Math.floor(rnd() * 40)
      s = { ...srs.newSrs(), state: 'review', ivl, due: now0 + Math.floor((rnd() - 0.6) * 10 * DAY), reps: 3, s: ivl * (0.5 + rnd()), d: 1 + rnd() * 9, last: now0 - ivl * DAY }
    } else if (kind.startsWith('sm2')) {
      const ivl = Math.floor(rnd() * 30)
      s = { state: ivl ? 'review' : 'learning', due: now0 - Math.floor(rnd() * 3 * DAY), ivl, step: 0, reps: 4, lapses: 1, ease: pick([1.3, 2.5, 2.8]) }
      if (kind === 'sm2hist') {
        let ts = now0 - 60 * DAY
        for (let k = 0; k < 1 + Math.floor(rnd() * 4); k++) {
          const rid = `r${n}_${i}_${k}`
          d.reviews[rid] = { id: rid, wordId: id, ts, grade: pick([1, 2, 3, 3, 4]), wasNew: k === 0 || rnd() < 0.2, before: srs.newSrs(), updated: ts }
          ts += Math.floor(rnd() * 15 * DAY)
        }
      }
    }
    d.words[id] = { id, lemma: id, form: id, created: now0 - (nWords - i) * 1000, srs: s, updated: 0, ...(rnd() < 0.1 ? { deleted: true } : {}) }
  }
  // respostas de hoje (contam para o limite de novas)
  for (let k = 0; k < Math.floor(rnd() * 3); k++) {
    const rid = `today${n}_${k}`
    d.reviews[rid] = { id: rid, wordId: 'x', ts: now0 - Math.floor(rnd() * 2 * 3_600_000), grade: 3, wasNew: rnd() < 0.7, before: srs.newSrs(), updated: 0 }
  }

  const snapshot = (now) => {
    const r = q.nextCard(d, now)
    const cards = {}
    for (const w of Object.values(d.words)) {
      if (w.deleted) continue
      const m = q.withMemory(d, w, now)
      cards[w.id] = { s: m.s ?? null, d: m.d ?? null, last: m.last ?? null, preview: srs.preview(m, now, d.settings.retention) }
    }
    return { now, counts: r.counts, card: r.card?.id ?? null, nextDue: r.nextDue, cards }
  }
  const initial = structuredClone(d)
  const snaps = [snapshot(now0), snapshot(now0 + 15 * MIN), snapshot(now0 + 2 * DAY)]

  // sequência de respostas, como answer() do store.ts, com o sorteio do fuzz fixo
  const answers = []
  let now = now0
  for (let k = 0; k < 8; k++) {
    const r = q.nextCard(d, now)
    if (!r.card) {
      now += 10 * MIN
      continue
    }
    const grade = pick([1, 2, 3, 3, 4])
    const rv = rnd()
    const w = d.words[r.card.id]
    const before = w.srs
    w.srs = srs.schedule(q.withMemory(d, w, now), grade, now, { retention: d.settings.retention, rand: () => rv })
    w.updated = now
    const rid = `a${n}_${k}`
    d.reviews[rid] = { id: rid, wordId: w.id, ts: now, grade, wasNew: before.state === 'new', before, updated: now }
    answers.push({ now, card: w.id, grade, r: rv, srs: w.srs })
    now += Math.floor(rnd() * 20 * MIN) + MIN
  }
  decks.push({ data: initial, snaps, answers })
}

mkdirSync(outDir, { recursive: true })
const file = join(outDir, 'queue_ref.json')
writeFileSync(file, JSON.stringify({ tz, decks }))
console.log(`${file}: ${decks.length} baralhos, ${decks.reduce((n, d) => n + d.answers.length, 0)} respostas`)
