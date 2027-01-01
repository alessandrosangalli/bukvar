/**
 * Formato dos dados (o arquivo bukvar.json no Google Drive). Documentado em docs/DADOS.md.
 *
 * Cada registro tem `updated` (ms). A sincronização mescla registro a registro: vence o mais
 * recente. Apagar vira `deleted: true` (lápide) para a exclusão chegar aos outros aparelhos.
 */
import { z } from 'zod'

export const SCHEMA_VERSION = 1

const srs = z.object({
  state: z.enum(['new', 'learning', 'relearning', 'review']).catch('new'),
  due: z.number().catch(0),
  ivl: z.number().catch(0),
  step: z.number().catch(0),
  reps: z.number().catch(0),
  lapses: z.number().catch(0),
  /** memória do FSRS: estabilidade (dias), dificuldade (1–10), última resposta (ms) */
  s: z.number().nullish().catch(null),
  d: z.number().nullish().catch(null),
  last: z.number().nullish().catch(null),
  /** facilidade do antigo SM-2 (cartões de antes do FSRS) */
  ease: z.number().optional().catch(undefined),
})

const base = { updated: z.number().catch(0), deleted: z.boolean().optional() }

export const bookSchema = z.object({
  id: z.string(),
  title: z.string().catch('Sem título'),
  /** id do PDF no Drive (ainda não enviado: ausente). */
  driveId: z.string().nullish(),
  size: z.number().nullish(),
  page: z.number().catch(1),
  /** zoom relativo à largura da tela (1 = página na largura). */
  zoom: z.number().catch(1),
  added: z.number().catch(0),
  ...base,
})

export const wordSchema = z.object({
  id: z.string(),
  /** "sentence": cartão de frase (a frente é a frase; o verso, a tradução). Ausente: cartão de palavra. */
  kind: z.enum(['word', 'sentence']).optional().catch(undefined),
  /** num cartão de frase, a própria frase (é a chave para não duplicar) */
  lemma: z.string(),
  form: z.string().catch(''),
  stressed: z.string().nullish(),
  meaning: z.string().nullish(),
  sentence: z.string().nullish(),
  sentencePt: z.string().nullish(),
  bookId: z.string().nullish(),
  page: z.number().nullish(),
  created: z.number().catch(0),
  srs: srs,
  /** marcado como true apenas pela IA ao revisar o baralho; o app só inicializa como false e preserva o valor */
  aiReviewed: z.boolean().optional().catch(undefined),
  ...base,
})

/** Sua tradução de uma palavra (kind word, chave = forma de dicionário) ou de uma frase. */
export const mineSchema = z.object({
  kind: z.enum(['word', 'sentence']),
  key: z.string(),
  text: z.string(),
  original: z.string().nullish(),
  ...base,
})

export const reviewSchema = z.object({
  id: z.string(),
  wordId: z.string(),
  ts: z.number(),
  grade: z.number(),
  wasNew: z.boolean(),
  before: srs,
  ...base,
})

export const settingsSchema = z.object({
  newLimit: z.number().catch(20),
  /** retenção desejada do FSRS: a chance de lembrar quando o cartão volta */
  retention: z.number().min(0.7).max(0.99).catch(0.9),
  updated: z.number().catch(0),
})

export const dataSchema = z.object({
  v: z.number().catch(SCHEMA_VERSION),
  app: z.literal('bukvar').catch('bukvar'),
  updatedAt: z.number().catch(0),
  books: z.record(z.string(), bookSchema).catch({}),
  words: z.record(z.string(), wordSchema).catch({}),
  mine: z.record(z.string(), mineSchema).catch({}),
  reviews: z.record(z.string(), reviewSchema).catch({}),
  settings: settingsSchema.catch({ newLimit: 20, retention: 0.9, updated: 0 }),
})

export type Book = z.infer<typeof bookSchema>
export type Word = z.infer<typeof wordSchema>
export type Mine = z.infer<typeof mineSchema>
export type Review = z.infer<typeof reviewSchema>
export type Settings = z.infer<typeof settingsSchema>
export type AppData = z.infer<typeof dataSchema>

export const emptyData = (): AppData => ({
  v: SCHEMA_VERSION,
  app: 'bukvar',
  updatedAt: 0,
  books: {},
  words: {},
  mine: {},
  reviews: {},
  settings: { newLimit: 20, retention: 0.9, updated: 0 },
})

/** Valida dados vindos de fora (Drive, backup). Lança erro se não for um arquivo do leitor. */
export const parseData = (raw: unknown): AppData => {
  if (!raw || typeof raw !== 'object' || !('words' in raw || 'books' in raw)) throw new Error('Arquivo não é do Bukvar')
  return dataSchema.parse(raw)
}

export const mineKey = (kind: Mine['kind'], k: string) => `${kind}:${k}`
