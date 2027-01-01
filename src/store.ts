/**
 * Estado do app (Zustand). Toda alteração passa por `commit`, que carimba `updated` nos
 * registros e `updatedAt` nos dados: é o que a sincronização usa para mesclar.
 */
import { create } from 'zustand'
import { lookup, shortMeaning } from './lib/dict'
import { emptyData, mineKey, type AppData, type Book, type Mine, type Word } from './lib/schema'
import { newSrs, schedule, type Grade } from './lib/srs'
import { merge } from './lib/merge'
import { lastReview, pendingSentences, withMemory } from './lib/queue'
import { hasCyr, key, normSentence, uid } from './lib/text'
import { engine, translate } from './services/translate'
import { idbDel, idbSet } from './storage/idb'

export type Mode = 'local' | 'google'
export type SyncState = 'off' | 'syncing' | 'saved' | 'offline' | 'error' | 'needs-auth'
export type Update = { version: string; url: string; progress: number | null; error?: string }

type State = {
  ready: boolean
  data: AppData
  mode: Mode | null
  sync: SyncState
  update: Update | null
  toast: { text: string; id: number } | null
  /** livros cujo PDF está sendo baixado ou enviado: id → mensagem */
  transfers: Record<string, string>
}

export const useStore = create<State>(() => ({
  ready: false,
  data: emptyData(),
  mode: null,
  sync: 'off',
  update: null,
  toast: null,
  transfers: {},
}))

export const toast = (text: string) => useStore.setState({ toast: { text, id: Date.now() } })

const commit = (fn: (d: AppData, now: number) => void) => {
  const now = Date.now()
  const d = structuredClone(useStore.getState().data)
  fn(d, now)
  d.updatedAt = Math.max(now, d.updatedAt + 1)
  useStore.setState({ data: d })
  return d
}

export const getMine = (d: AppData, kind: Mine['kind'], k: string) => {
  const m = d.mine[mineKey(kind, kind === 'word' ? key(k) : normSentence(k))]
  return m && !m.deleted ? m.text : null
}

// ---------------------------------------------------------------------- livros
export const addBook = async (file: File) => {
  const id = uid()
  await idbSet('pdf', id, file)
  const title = file.name.replace(/\.pdf$/i, '').replace(/_/g, ' ')
  commit((d, now) => {
    d.books[id] = { id, title, driveId: null, size: file.size, page: 1, zoom: 1, added: now, updated: now }
  })
  return id
}

/** Liga um PDF a um livro que veio sem arquivo (ex.: importado do leitor antigo). */
export const attachPdf = async (bookId: string, file: File) => {
  await idbSet('pdf', bookId, file)
  commit((d, now) => {
    const b = d.books[bookId]
    if (b) Object.assign(b, { size: file.size, driveId: null, updated: now })
  })
}

export const deleteBook = async (id: string) => {
  await idbDel('pdf', id).catch(() => {})
  commit((d, now) => {
    const b = d.books[id]
    if (b) d.books[id] = { ...b, deleted: true, updated: now }
  })
}

export const patchBook = (id: string, patch: Partial<Pick<Book, 'page' | 'zoom' | 'driveId' | 'title'>>) =>
  commit((d, now) => {
    const b = d.books[id]
    if (b && !b.deleted) Object.assign(b, patch, { updated: now })
  })

// ----------------------------------------------------------------- vocabulário
export type NewWord = Pick<Word, 'lemma' | 'form'> & Partial<Pick<Word, 'stressed' | 'meaning' | 'sentence' | 'sentencePt' | 'bookId' | 'page'>>

/** Salva uma palavra (vira flashcard). Não duplica a mesma palavra do mesmo livro. */
export const saveWord = (w: NewWord): { id: string; duplicate: boolean } => {
  const d0 = useStore.getState().data
  const dup = Object.values(d0.words).find((x) => !x.deleted && x.lemma === w.lemma && (x.bookId ?? null) === (w.bookId ?? null))
  if (dup) return { id: dup.id, duplicate: true }
  const id = uid()
  commit((d, now) => {
    d.words[id] = {
      id,
      lemma: w.lemma,
      form: w.form,
      stressed: w.stressed ?? null,
      meaning: w.meaning ?? null,
      sentence: w.sentence ?? null,
      sentencePt: w.sentencePt ?? null,
      bookId: w.bookId ?? null,
      page: w.page ?? null,
      created: now,
      srs: newSrs(),
      aiReviewed: false,
      updated: now,
    }
  })
  return { id, duplicate: false }
}

/** Adiciona uma palavra digitada à mão: o dicionário completa tônica e significado. */
export const quickAdd = async (word: string, meaning?: string, sentence?: string) => {
  word = word.trim().replace(/́/g, '')
  if (!hasCyr(word)) throw new Error('Digite uma palavra em russo')
  const r = await lookup(word)
  const lemma = r.analyses[0]?.lemma ?? key(word)
  const entry = r.entries.find((e) => e.lemma === lemma) ?? r.entries[0]
  let m = meaning?.trim() || getMine(useStore.getState().data, 'word', lemma) || shortMeaning(entry)
  if (!m) m = await translate(word).catch(() => '')
  const s = sentence?.trim() || null
  const sentencePt = s ? await translate(s).catch(() => null) : null
  const res = saveWord({
    lemma,
    form: word,
    stressed: (entry && entry.lemma === lemma ? entry.stressed : null) ?? r.stressed,
    meaning: m,
    sentence: s,
    sentencePt,
  })
  return { ...res, lemma, meaning: m }
}

export const editWord = async (id: string, patch: Partial<Pick<Word, 'meaning' | 'sentence' | 'stressed'>>) => {
  const p: Partial<Word> = { ...patch }
  const sent = patch.sentence
  if (sent !== undefined) p.sentencePt = sent?.trim() ? await translate(sent).catch(() => null) : null
  commit((d, now) => {
    const w = d.words[id]
    // num cartão de frase, a frase também é a chave (lemma)
    if (w?.kind === 'sentence' && sent?.trim()) p.lemma = sent.trim()
    if (w) Object.assign(w, p, { updated: now })
  })
}

export const deleteWords = (ids: string[]) =>
  commit((d, now) => {
    for (const id of ids) {
      const w = d.words[id]
      if (w) d.words[id] = { ...w, deleted: true, updated: now }
      for (const r of Object.values(d.reviews)) if (r.wordId === id && !r.deleted) d.reviews[r.id] = { ...r, deleted: true, updated: now }
    }
  })

// ------------------------------------------------------------- suas traduções
export const setMine = (kind: Mine['kind'], k: string, text: string, original?: string) =>
  commit((d, now) => {
    const nk = kind === 'word' ? key(k) : normSentence(k)
    const id = mineKey(kind, nk)
    const t = text.trim()
    if (t) d.mine[id] = { kind, key: nk, text: t, original: original ?? k, updated: now }
    else if (d.mine[id]) d.mine[id] = { ...d.mine[id], deleted: true, updated: now }
  })

// ------------------------------------------------------------------ flashcards
export const answer = (wordId: string, grade: Grade) =>
  commit((d, now) => {
    const w = d.words[wordId]
    if (!w) return
    const before = w.srs
    w.srs = schedule(withMemory(d, w, now), grade, now, { retention: d.settings.retention })
    w.updated = now
    const id = uid()
    d.reviews[id] = { id, wordId, ts: now, grade, wasNew: before.state === 'new', before, updated: now }
  })

export const undo = () => {
  const last = lastReview(useStore.getState().data)
  if (!last) return false
  commit((d, now) => {
    const w = d.words[last.wordId]
    if (w) Object.assign(w, { srs: last.before, updated: now })
    d.reviews[last.id] = { ...last, deleted: true, updated: now }
  })
  return true
}

export const resetCard = (id: string) =>
  commit((d, now) => {
    const w = d.words[id]
    if (w) Object.assign(w, { srs: newSrs(), updated: now })
  })

export const setNewLimit = (n: number) =>
  commit((d, now) => {
    d.settings = { ...d.settings, newLimit: Math.max(0, Math.min(999, Math.round(n) || 0)), updated: now }
  })

/** Retenção desejada (0,8–0,97): mais alta, mais revisões; mais baixa, mais esquecimento. */
export const setRetention = (r: number) =>
  commit((d, now) => {
    d.settings = { ...d.settings, retention: Math.max(0.8, Math.min(0.97, Math.round(r * 100) / 100 || 0.9)), updated: now }
  })

/** Junta um backup (ou o export do leitor antigo) aos dados atuais. */
export const importData = (incoming: AppData) => {
  const d = commit((d) => {
    Object.assign(d, merge(d, incoming))
  })
  void fillSentenceTranslations()
  return d
}

let filling = false
/**
 * Traduz, no aparelho e em segundo plano, as frases das palavras que chegaram sem tradução (salvas no Kindle).
 * Usa as suas traduções de frases primeiro. Sem tradutor disponível, tenta de novo na próxima importação ou
 * sincronização.
 */
export const fillSentenceTranslations = async (limit = 40) => {
  if (filling || !engine()) return
  filling = true
  try {
    for (const w of pendingSentences(useStore.getState().data).slice(0, limit)) {
      const sentence = w.sentence!
      const pt = getMine(useStore.getState().data, 'sentence', sentence) ?? (await translate(sentence).catch(() => null))
      if (!pt) break
      commit((d, now) => {
        const x = d.words[w.id]
        if (x && !x.deleted && x.sentence === sentence && !x.sentencePt?.trim()) d.words[w.id] = { ...x, sentencePt: pt, updated: now }
      })
    }
  } finally {
    filling = false
  }
}
