/**
 * Mescla duas versões dos dados (deste aparelho e do Drive), registro a registro.
 * Vence o registro com `updated` maior; empate fica com `a`. Lápides antigas são descartadas.
 */
import type { AppData } from './schema'

/** Lápides mais velhas que isso já chegaram a todos os aparelhos. */
export const TOMBSTONE_TTL = 120 * 86_400_000

type Rec = { updated: number; deleted?: boolean }

const mergeRecords = <T extends Rec>(a: Record<string, T>, b: Record<string, T>, now: number) => {
  const out: Record<string, T> = {}
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[k], y = b[k]
    const win = !x ? y! : !y ? x : y.updated > x.updated ? y : x
    if (win.deleted && now - win.updated > TOMBSTONE_TTL) continue
    out[k] = win
  }
  return out
}

const same = (a: Record<string, Rec>, b: Record<string, Rec>) => {
  const ka = Object.keys(a)
  if (ka.length !== Object.keys(b).length) return false
  return ka.every((k) => b[k] && b[k].updated === a[k]!.updated && !!b[k].deleted === !!a[k]!.deleted)
}

export const merge = (a: AppData, b: AppData, now = Date.now()): AppData => ({
  v: Math.max(a.v, b.v),
  app: 'leitor-russo',
  updatedAt: Math.max(a.updatedAt, b.updatedAt),
  books: mergeRecords(a.books, b.books, now),
  words: mergeRecords(a.words, b.words, now),
  mine: mergeRecords(a.mine, b.mine, now),
  reviews: mergeRecords(a.reviews, b.reviews, now),
  settings: b.settings.updated > a.settings.updated ? b.settings : a.settings,
})

/** Mesmo conteúdo (ignora updatedAt). */
export const sameContent = (a: AppData, b: AppData) =>
  same(a.books, b.books) &&
  same(a.words, b.words) &&
  same(a.mine, b.mine) &&
  same(a.reviews, b.reviews) &&
  a.settings.updated === b.settings.updated
