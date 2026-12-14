/**
 * Dicionário russo → português, offline. Substitui o /api/lookup do servidor Python.
 *
 * Os dados ficam em pedaços JSON (dict/NNN.json, gerados por tools/build_dict_app.py);
 * cada palavra está no pedaço fnv1a(chave) % N. Só os pedaços usados são carregados.
 */
import { fnv1a, key } from './text'

export type Sense = { en: string; pt: string | null }
export type Entry = {
  lemma: string // chave do lema
  stressed: string
  pos: string
  ipa: string | null
  audio: string | null
  senses: Sense[]
}
/** grammar: uma lista de etiquetas em português por combinação possível (ex.: [[genitivo, singular], [nominativo, plural]]). */
export type Analysis = { lemma: string; stressed: string; grammar: string[][] }
export type Lookup = {
  word: string
  /** A forma clicada com a sílaba tônica, se conhecida. */
  stressed: string | null
  /** Pronúncia (IPA) da forma clicada, gerada a partir da tônica (dicionário v2; tools/ru_ipa.py). */
  ipa: string | null
  analyses: Analysis[]
  entries: Entry[]
}

type RawEntry = { s: string; p: string; i: string | null; a: string | null; g: [string, string | null][] }
/** [lema ("" = a própria forma), tônica, etiquetas, IPA (desde a versão 2 do dicionário)] */
type RawForm = [string, number[] | string, number[], string?]
type Shard = { f: Record<string, RawForm[]>; e: Record<string, RawEntry[]> }
type Meta = { version: number; shards: number; tags: string[] }

let base = `${import.meta.env.BASE_URL}dict/`
/** Para testes: lê os pedaços de outro lugar. */
export const setDictBase = (url: string) => {
  base = url
  meta = null
  shards.clear()
}

let meta: Promise<Meta> | null = null
const shards = new Map<number, Promise<Shard>>()

const getJson = async <T>(url: string): Promise<T> => {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Dicionário indisponível (${res.status})`)
  return (await res.json()) as T
}

const loadMeta = () =>
  (meta ??= getJson<Meta>(`${base}meta.json`).catch((e) => {
    meta = null
    throw e
  }))

const shardFor = async (k: string) => {
  const m = await loadMeta()
  const n = fnv1a(k) % m.shards
  let p = shards.get(n)
  if (!p) {
    p = getJson<Shard>(`${base}${n.toString(16).padStart(3, '0')}.json`)
    p.catch(() => shards.delete(n))
    shards.set(n, p)
  }
  return p
}

/** Reconstrói a forma com acento a partir da chave e das posições do acento. */
export const applyStress = (k: string, st: number[] | string) => {
  if (typeof st === 'string') return st
  let out = ''
  let ki = 0
  for (let i = 0; ki < k.length || st.includes(i); i++) {
    if (st.includes(i)) out += '́'
    else out += k[ki++]
  }
  return out
}

/**
 * Tira da tradução as palavras repetidas e vazias ("base, base, base" → "base"): a tradução automática junta
 * sinônimos ingleses diferentes na mesma palavra em português. Só olha as vírgulas fora de parênteses; mantém a
 * ordem e a primeira grafia. O plugin do KOReader faz igual (bukvar_dict.lua, dedupePt).
 */
export const dedupePt = (pt: string | null): string | null => {
  if (!pt) return pt
  const items: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of pt) {
    if (ch === '(') depth++
    else if (ch === ')') depth = Math.max(0, depth - 1)
    if (ch === ',' && depth === 0) {
      items.push(cur)
      cur = ''
    } else cur += ch
  }
  items.push(cur)
  const seen = new Set<string>()
  const out: string[] = []
  for (const it of items) {
    const t = it.trim()
    const k = t.toLowerCase()
    if (!t || seen.has(k)) continue
    seen.add(k)
    out.push(t)
  }
  return out.length ? out.join(', ') : null
}

export const getEntries = async (lemmaKey: string): Promise<Entry[]> => {
  const sh = await shardFor(lemmaKey)
  return (sh.e[lemmaKey] ?? []).map((e) => ({
    lemma: lemmaKey,
    stressed: e.s,
    pos: e.p,
    ipa: e.i,
    audio: e.a,
    senses: e.g.map(([en, pt]) => ({ en, pt: dedupePt(pt) })),
  }))
}

// ------------------------------------------------------------- gramática em PT
const TAGS_PT: Record<string, string> = {
  nominative: 'nominativo', genitive: 'genitivo', dative: 'dativo', accusative: 'acusativo',
  instrumental: 'instrumental', prepositional: 'preposicional', vocative: 'vocativo',
  partitive: 'genitivo partitivo', locative: 'locativo',
  singular: 'singular', plural: 'plural',
  masculine: 'masculino', feminine: 'feminino', neuter: 'neutro',
  perfective: 'perfectivo', imperfective: 'imperfectivo',
  present: 'presente', past: 'passado', future: 'futuro',
  'first-person': '1ª pessoa', 'second-person': '2ª pessoa', 'third-person': '3ª pessoa',
  imperative: 'imperativo', infinitive: 'infinitivo', active: 'voz ativa', passive: 'voz passiva',
  animate: 'animado', inanimate: 'inanimado', comparative: 'comparativo', superlative: 'superlativo',
  'short-form': 'forma curta', diminutive: 'diminutivo', augmentative: 'aumentativo',
  colloquial: 'coloquial', obsolete: 'obsoleto', archaic: 'arcaico', rare: 'raro',
  reflexive: 'reflexivo', possessive: 'possessivo', relational: 'relacional',
}
const ORDER = Object.keys(TAGS_PT)

export const POS_PT: Record<string, string> = {
  noun: 'substantivo', verb: 'verbo', adj: 'adjetivo', adv: 'advérbio', prep: 'preposição',
  conj: 'conjunção', pron: 'pronome', particle: 'partícula', num: 'numeral', intj: 'interjeição',
  name: 'nome próprio', phrase: 'expressão', prep_phrase: 'locução', det: 'determinante',
  suffix: 'sufixo', prefix: 'prefixo', abbrev: 'abreviação', proverb: 'provérbio',
  participle: 'particípio', 'adverbial participle': 'gerúndio (деепричастие)',
}

/** "genitive,singular" → ["genitivo", "singular"], na ordem de sempre. */
export const tagsPt = (tags: string) => {
  const set = new Set(tags.split(',').filter(Boolean))
  let pos: string | null = null
  if (set.has('participle')) {
    pos = set.has('adverbial') ? POS_PT['adverbial participle']! : POS_PT.participle!
    set.delete('participle')
    set.delete('adverbial')
  }
  const out = [...set].filter((t) => TAGS_PT[t]).sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)).map((t) => TAGS_PT[t]!)
  return pos ? [pos, ...out] : out
}

// ---------------------------------------------------------------------- busca
/** Junta formas sem etiqueta de caso a outras mais completas (ex.: "genitive" e "genitive,singular"). */
const tagSets = (sets: string[]) => {
  const uniq = [...new Set(sets.filter(Boolean))]
  return uniq.filter((t) => {
    const a = new Set(t.split(','))
    return !uniq.some((u) => u !== t && u.split(',').length > a.size && [...a].every((x) => u.split(',').includes(x)))
  })
}

export const lookup = async (raw: string): Promise<Lookup> => {
  const word = raw.trim().replace(/^[¬-]+|[¬-]+$/g, '')
  const k = key(word)
  const [m, sh] = await Promise.all([loadMeta(), shardFor(k)])
  const forms = sh.f[k] ?? []

  let stressed: string | null = null
  let ipa: string | null = null
  const analyses: Analysis[] = []
  for (const [lk0, st, tagIx, formIpa] of forms) {
    const lemma = lk0 || k
    const formStressed = applyStress(k, st)
    if (!stressed && formStressed.includes('́')) {
      stressed = formStressed
      ipa = formIpa ?? null // a pronúncia da mesma análise que deu a tônica
    }
    ipa ??= formIpa ?? null
    const sets = tagSets(tagIx.map((i) => m.tags[i] ?? ''))
    analyses.push({ lemma, stressed: lemma === k ? formStressed : lemma, grammar: [] })
    const a = analyses[analyses.length - 1]!
    // uma linha de gramática por combinação (ex.: genitivo singular; nominativo plural)
    a.grammar = sets.map((s) => tagsPt(s)).filter((g) => g.length)
  }

  const lemmas = analyses.map((a) => a.lemma)
  if (!lemmas.includes(k)) lemmas.push(k) // o próprio verbete (formas com entrada própria)
  const entries: Entry[] = []
  for (const l of lemmas.slice(0, 4)) entries.push(...(await getEntries(l)))

  // tônica e grafia do lema vindas do verbete
  for (const a of analyses) {
    const e = entries.find((x) => x.lemma === a.lemma)
    if (e) a.stressed = e.stressed
  }
  if (!stressed) stressed = entries.find((e) => key(e.stressed) === k)?.stressed ?? null
  return { word, stressed, ipa, analyses, entries }
}

/** Significado curto para salvar no vocabulário: as três primeiras acepções em português. */
export const shortMeaning = (e: Entry | undefined) =>
  e ? e.senses.slice(0, 3).map((s) => s.pt ?? s.en).join('; ') : ''
