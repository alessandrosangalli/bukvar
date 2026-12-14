/**
 * Pronúncia de uma frase inteira, palavra por palavra, pelo dicionário: a frase com a tônica marcada em cada
 * palavra e a IPA juntando a de cada palavra. Não há gerador de IPA para frases; é a melhor aproximação (as
 * palavras se ligam na fala, e homógrafos como замок/замок ficam com a primeira análise).
 *
 * O plugin do KOReader faz igual (bukvar_dict.lua, stressSentence); spec/dict_ref.json compara os dois.
 */
import type { Lookup } from './dict'

const ACCENT = /[́̀]/
const ACCENTS = /[́̀]/g
const VOWELS = /[аеёиоуыэюяАЕЁИОУЫЭЮЯ]/g

/** Palavras cirílicas (com tônica e hífen no meio) e o que fica entre elas. */
const TOKEN = /([Ѐ-ӿ́̀]+(?:-[Ѐ-ӿ́̀]+)*)/u

const isE = (c: string) => c === 'е' || c === 'ё'

/**
 * Põe na palavra do texto a tônica que o dicionário achou, mantendo as maiúsculas do texto (o dicionário devolve
 * minúsculas): `Книги` + `кни́ги` → `Кни́ги`. е e ё valem como a mesma letra; o ё de qualquer um dos dois fica (e
 * dispensa o acento: ele já é a tônica). Palavras de uma sílaba ficam sem acento. Se as letras não baterem,
 * devolve a palavra do texto.
 */
export const withCase = (orig: string, stressed: string) => {
  const o = [...orig.replace(ACCENTS, '')]
  let i = 0
  let out = ''
  for (const sch of stressed) {
    if (ACCENT.test(sch)) {
      out += sch
      continue
    }
    const ch = sch.toLowerCase() // o dicionário às vezes guarda nomes próprios com maiúscula
    const c = o[i++]
    if (c === undefined) return orig
    const lc = c.toLowerCase()
    if (lc !== ch && !(isE(lc) && isE(ch))) return orig
    const letter = isE(ch) && (lc === 'ё' || ch === 'ё') ? 'ё' : ch
    out += c !== lc ? letter.toUpperCase() : letter
  }
  if (i !== o.length) return orig
  if (/[ёЁ]/.test(out) || (out.match(VOWELS) ?? []).length <= 1) out = out.replace(ACCENTS, '')
  return out
}

const bare = (ipa: string) => ipa.replace(/^\s*\[|\]\s*$/g, '').trim()

export type SentenceSound = { stressed: string; ipa: string | null }

/** A frase com as tônicas e a IPA (null se nenhuma palavra tiver pronúncia no dicionário). */
export const stressSentence = async (sentence: string, lookup: (w: string) => Promise<Lookup>): Promise<SentenceSound> => {
  const parts = sentence.split(TOKEN)
  const ipa: string[] = []
  let any = false
  for (let i = 1; i < parts.length; i += 2) {
    const w = parts[i]!
    const r = await lookup(w)
    if (r.stressed) parts[i] = withCase(w, r.stressed)
    if (r.ipa) {
      ipa.push(bare(r.ipa))
      any = true
      continue
    }
    // кто-то, по-русски: a pronúncia de cada parte
    const bits: string[] = []
    for (const part of w.includes('-') ? w.split('-').filter(Boolean) : [w]) {
      const rp = part === w ? r : await lookup(part)
      if (rp.ipa) any = true
      bits.push(rp.ipa ? bare(rp.ipa) : part.toLowerCase().replace(ACCENTS, ''))
    }
    ipa.push(bits.join('-'))
  }
  return { stressed: parts.join(''), ipa: any ? `[${ipa.join(' ')}]` : null }
}
