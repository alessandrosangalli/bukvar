import { describe, expect, it } from 'vitest'
// casos gerados por uma transcrição em Python das funções do py-fsrs (parâmetros padrão do FSRS-6)
import cases from './__fixtures__/fsrs_ref.json'
import { withMemory } from './queue'
import { emptyData, type AppData } from './schema'
import {
  DAY,
  dayStart,
  fmtWait,
  fuzzed,
  MIN,
  newSrs,
  nextInterval,
  nextMemory,
  preview,
  replay,
  retrievability,
  schedule,
  type Grade,
  type Memory,
  type Srs,
} from './srs'

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m, d, h).getTime()

describe('memória do FSRS (igual ao py-fsrs)', () => {
  for (const c of cases) {
    it(`sequência ${c.seq.map(([g, e]) => `${g}@${e}d`).join(' ')}`, () => {
      let m: Memory | null = null
      c.seq.forEach(([g, e], i) => {
        const exp = c.out[i]!
        m = nextMemory(m, e!, g as Grade)
        expect(m.s).toBeCloseTo(exp.s, 9)
        expect(m.d).toBeCloseTo(exp.d, 9)
        expect(nextInterval(m.s)).toBe(exp.ivl)
        expect(nextInterval(m.s, 0.95)).toBe(exp.ivl95)
      })
    })
  }

  it('na estabilidade, a chance de lembrar é 90%', () => {
    expect(retrievability(10, 10)).toBeCloseTo(0.9, 10)
    expect(nextInterval(10)).toBe(10)
    expect(nextInterval(10, 0.95)).toBeLessThan(10)
  })
})

describe('agendador', () => {
  const t0 = at(2026, 5, 10)

  it('passos de aprendizado de 1 e 10 min, depois dias', () => {
    let c = schedule(newSrs(), 3, t0, { fuzz: false })
    expect(c).toMatchObject({ state: 'learning', step: 1, due: t0 + 10 * MIN })
    c = schedule(c, 3, t0 + 10 * MIN, { fuzz: false })
    expect(c.state).toBe('review')
    expect(c.ivl).toBe(nextInterval(c.s!))
    expect(c.due).toBe(at(2026, 5, 10 + c.ivl, 4))
  })

  it('erro numa revisão: reaprende em 10 min e conta o lapso', () => {
    const c: Srs = { ...newSrs(), state: 'review', ivl: 10, s: 10, d: 5, last: t0 - 10 * DAY, due: t0, reps: 3 }
    const n = schedule(c, 1, t0, { fuzz: false })
    expect(n).toMatchObject({ state: 'relearning', step: 0, lapses: 1, due: t0 + 10 * MIN })
    expect(n.s!).toBeLessThan(10)
    const back = schedule(n, 3, t0 + 10 * MIN, { fuzz: false })
    expect(back.state).toBe('review')
    expect(back.ivl).toBeGreaterThanOrEqual(1)
  })

  it('Difícil < Bom < Fácil, e intervalos crescem com acertos', () => {
    const c: Srs = { ...newSrs(), state: 'review', ivl: 10, s: 10, d: 5, last: t0 - 10 * DAY, due: t0, reps: 3 }
    const [h, g, e] = ([2, 3, 4] as Grade[]).map((x) => schedule(c, x, t0, { fuzz: false }).ivl)
    expect(h).toBeLessThan(g!)
    expect(g).toBeLessThan(e!)
    expect(g).toBeGreaterThan(10)
  })

  it('retenção mais alta dá intervalos menores', () => {
    const c: Srs = { ...newSrs(), state: 'review', ivl: 10, s: 10, d: 5, last: t0 - 10 * DAY, due: t0, reps: 3 }
    expect(schedule(c, 3, t0, { fuzz: false, retention: 0.95 }).ivl).toBeLessThan(schedule(c, 3, t0, { fuzz: false }).ivl)
  })

  it('fuzz fica perto do intervalo', () => {
    expect(fuzzed(2, Math.random)).toBe(2)
    for (const r of [0, 0.5, 0.9999]) {
      const f = fuzzed(30, () => r)
      expect(f).toBeGreaterThanOrEqual(27)
      expect(f).toBeLessThanOrEqual(33)
    }
  })

  it('o dia vira às 4h', () => {
    const t = new Date(2026, 5, 10, 3, 59).getTime()
    expect(dayStart(t)).toBe(new Date(2026, 5, 9, 4).getTime())
    expect(dayStart(new Date(2026, 5, 10, 4, 0).getTime())).toBe(new Date(2026, 5, 10, 4).getTime())
  })

  it('mostra quanto tempo cada resposta daria', () => {
    const p = preview(newSrs(), 0)
    expect(p[1]).toBe('1 min')
    expect(p[2]).toBe('6 min')
    expect(p[3]).toBe('10 min')
    expect(p[4]).toBe(`${nextInterval(8.2956)} d`)
    expect(fmtWait(45 * 86_400_000)).toBe('1,5 m')
    expect(fmtWait(365 * 86_400_000)).toBe('1 a')
  })
})

describe('cartões do SM-2', () => {
  const t0 = at(2026, 5, 10)
  const old: Srs = { state: 'review', due: t0, ivl: 20, ease: 2.5, step: 0, reps: 5, lapses: 0 }
  const word = { id: 'a', lemma: 'a', form: 'a', created: 0, srs: old, updated: 0 }

  it('refaz a memória pelo histórico, desde a última vez que o cartão era novo', () => {
    const answers = [
      { ts: at(2026, 4, 1), grade: 3, wasNew: true },
      { ts: at(2026, 4, 2), grade: 1, wasNew: false },
      // recomeçado: conta só daqui em diante
      { ts: at(2026, 4, 5), grade: 4, wasNew: true },
      { ts: at(2026, 4, 13), grade: 3, wasNew: false },
    ]
    const d: AppData = {
      ...emptyData(),
      words: { a: word },
      reviews: Object.fromEntries(answers.map((a, i) => [`r${i}`, { id: `r${i}`, wordId: 'a', before: newSrs(), updated: 0, ...a }])),
    }
    const m = withMemory(d, word, t0)
    expect(m).toMatchObject({ ...replay(answers.slice(2)), state: 'review', due: t0, ivl: 20 })
    expect(m.s).toBeCloseTo(nextMemory(nextMemory(null, 0, 4), 8, 3).s, 10)
  })

  it('sem histórico, estima pela facilidade e pelo intervalo', () => {
    const m = withMemory(emptyData(), word, t0)
    expect(m).toMatchObject({ s: 20, d: 5, last: t0 - 20 * DAY })
    const n = schedule(old, 3, t0, { fuzz: false })
    expect(n.ease).toBeUndefined()
    expect(n.ivl).toBeGreaterThan(20)
  })
})
