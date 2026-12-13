import { describe, expect, it } from 'vitest'
// casos gerados pelo servidor Python no fuso America/Sao_Paulo (package.json fixa TZ nos testes)
import cases from './__fixtures__/srs_python.json'
import { dayStart, fmtWait, newSrs, preview, schedule, type Grade, type Srs } from './srs'

describe('agendador (igual ao servidor Python)', () => {
  for (const c of cases) {
    it(`sequência ${c.seq.join(',')}`, () => {
      let card: Srs = newSrs()
      c.seq.forEach((g, i) => {
        const exp = c.out[i]!
        card = schedule(card, g as Grade, exp.t * 1000, Math.random, false)
        expect(card.state).toBe(exp.state)
        expect(card.ivl).toBe(exp.ivl)
        expect(card.ease).toBeCloseTo(exp.ease, 10)
        expect(card.step).toBe(exp.step)
        expect(card.reps).toBe(exp.reps)
        expect(card.lapses).toBe(exp.lapses)
        expect(card.due).toBe(exp.due * 1000)
      })
    })
  }

  it('o dia vira às 4h', () => {
    const t = new Date(2026, 5, 10, 3, 59).getTime()
    expect(dayStart(t)).toBe(new Date(2026, 5, 9, 4).getTime())
    expect(dayStart(new Date(2026, 5, 10, 4, 0).getTime())).toBe(new Date(2026, 5, 10, 4).getTime())
  })

  it('mostra quanto tempo cada resposta daria', () => {
    expect(preview(newSrs(), 0)).toEqual({ 1: '1 min', 2: '6 min', 3: '10 min', 4: '4 d' })
    expect(fmtWait(45 * 86_400_000)).toBe('1,5 m')
    expect(fmtWait(365 * 86_400_000)).toBe('1 a')
  })
})
