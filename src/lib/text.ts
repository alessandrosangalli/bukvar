/** Normalização de texto russo, igual em todo lugar (app, dicionário, KOReader). */

/** Chave de busca: minúsculas, sem acento tônico, ё → е. */
export const key = (s: string) =>
  s.toLowerCase().replace(/[́̀]/g, '').replace(/ё/g, 'е').trim()

/** Tira só os acentos tônicos. */
export const plain = (s: string | null | undefined) => (s ?? '').replace(/[́̀]/g, '')

/** Chave de uma frase: espaços colapsados. */
export const normSentence = (s: string) => key(s).replace(/\s+/g, ' ')

/** Tem pelo menos uma letra cirílica. */
export const hasCyr = (s: string) => /[Ѐ-ӿ]/.test(s)

/** Hash FNV-1a de 32 bits sobre os code points (o mesmo de tools/build_dict.py). */
export const fnv1a = (s: string) => {
  let h = 0x811c9dc5
  for (const ch of s) {
    h ^= ch.codePointAt(0)!
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

export const uid = () => {
  const b = crypto.getRandomValues(new Uint8Array(6))
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
}

/** Busca sem se importar com acentos, maiúsculas ou ё. */
export const fold = (s: string | null | undefined) => key(s ?? '')
