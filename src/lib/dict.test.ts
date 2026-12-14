import { describe, expect, it } from 'vitest'
import { dedupePt } from './dict'

describe('dedupePt', () => {
  it('tira palavras repetidas e mantém a ordem', () => {
    expect(dedupePt('base, base, base')).toBe('base')
    expect(dedupePt('fundamentos, princípios essenciais, ABC, fundamentos, fundamentos')).toBe('fundamentos, princípios essenciais, ABC')
    expect(dedupePt('carro, carrinho, carro')).toBe('carro, carrinho')
  })
  it('não diferencia maiúsculas e fica com a primeira grafia', () => {
    expect(dedupePt('Bovinos, bovinos')).toBe('Bovinos')
  })
  it('não separa vírgulas dentro de parênteses', () => {
    expect(dedupePt('de, de, de baixo (com substantivos abstratos; uma área plana, aberta; e exceções)')).toBe(
      'de, de baixo (com substantivos abstratos; uma área plana, aberta; e exceções)',
    )
  })
  it('tira vazios e deixa nulo como está', () => {
    expect(dedupePt('ABC, ')).toBe('ABC')
    expect(dedupePt(null)).toBe(null)
    expect(dedupePt(' , ')).toBe(null)
  })
})
