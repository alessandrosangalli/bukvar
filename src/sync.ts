/**
 * Persistência. Os dados ficam sempre no aparelho (IndexedDB); no modo Google também no Drive.
 *
 * Diferente do Riji (o arquivo mais novo vence), aqui cada sincronização lê o Drive, mescla
 * registro a registro (lib/merge.ts) e grava de volta. Assim uma revisão feita no celular e uma
 * palavra salva no PC no mesmo dia não se apagam.
 *
 * Os PDFs vão para a mesma pasta do Drive em segundo plano e são baixados quando abertos.
 */
import { driveConfigured } from './env'
import { merge, sameContent } from './lib/merge'
import { emptyData, parseData } from './lib/schema'
import { isNative } from './platform'
import { fillSentenceTranslations, patchBook, useStore, type Mode, type SyncState } from './store'
import * as drive from './storage/drive'
import { idbDel, idbGet, idbKeys, idbSet } from './storage/idb'

const MODE_KEY = 'bukvar.mode'
const PUSH_DELAY = 2500
/** Com o app aberto e na tela, busca no Drive o que chegou de outro aparelho (ex.: palavras salvas no Kindle). */
export const PULL_EVERY = 60_000

let pushTimer: ReturnType<typeof setTimeout> | undefined
let busy = false
let again = false
/** updatedAt do que já está no Drive. */
let syncedAt = -1

const setSync = (sync: SyncState) => useStore.setState({ sync })

const failed = (err: unknown) => {
  if (err instanceof drive.AuthError) setSync('needs-auth')
  else if (!navigator.onLine) setSync('offline')
  else {
    console.error(err)
    setSync('error')
  }
}

const ensureToken = async () => {
  if (drive.hasValidToken()) return
  try {
    await drive.silentSignIn()
  } catch {
    throw new drive.AuthError()
  }
}

/**
 * Lê o Drive, mescla e grava o que faltar dos dois lados. `quiet` (a busca periódica): não mostra "sincronizando"
 * e uma falha passageira de rede não vira aviso de erro (a próxima tentativa resolve).
 */
export const syncNow = async ({ quiet = false } = {}) => {
  const { mode } = useStore.getState()
  if (mode !== 'google') return
  if (busy) {
    again = true
    return
  }
  busy = true
  clearTimeout(pushTimer)
  if (!quiet) setSync('syncing')
  try {
    await ensureToken()
    const remote = await drive.pull()
    const local = useStore.getState().data
    const merged = remote ? merge(local, remote) : local
    if (!sameContent(merged, local)) {
      // mudanças feitas aqui durante a leitura do Drive também entram
      const now = useStore.getState().data
      const next = now === local ? merged : merge(now, merged)
      useStore.setState({ data: next })
      // palavras vindas do Kindle chegam sem a tradução da frase
      void fillSentenceTranslations()
    }
    if (!remote || !sameContent(merged, remote)) {
      const toPush = useStore.getState().data
      await drive.push(toPush)
      syncedAt = toPush.updatedAt
    } else syncedAt = useStore.getState().data.updatedAt
    setSync('saved')
    void syncBooks()
  } catch (err) {
    if (!quiet || err instanceof drive.AuthError) failed(err)
  } finally {
    busy = false
    if (again) {
      again = false
      schedulePush()
    }
  }
}

const schedulePush = (delay = PUSH_DELAY) => {
  clearTimeout(pushTimer)
  pushTimer = setTimeout(() => void syncNow(), delay)
}

// ---------------------------------------------------------------------- PDFs
const setTransfer = (id: string, msg: string | null) =>
  useStore.setState((s) => {
    const t = { ...s.transfers }
    if (msg) t[id] = msg
    else delete t[id]
    return { transfers: t }
  })

let booksBusy = false
/** Envia ao Drive os PDFs que só existem aqui e manda para a lixeira os de livros removidos. */
const syncBooks = async () => {
  if (booksBusy) return
  booksBusy = true
  try {
    const local = new Set(await idbKeys('pdf'))
    for (const b of Object.values(useStore.getState().data.books)) {
      if (b.deleted) {
        if (local.has(b.id)) await idbDel('pdf', b.id).catch(() => {})
        if (b.driveId) {
          await drive.trashFile(b.driveId)
          patchDeleted(b.id)
        }
        continue
      }
      if (b.driveId || !local.has(b.id)) continue
      const pdf = await idbGet<Blob>('pdf', b.id)
      if (!pdf) continue
      setTransfer(b.id, 'Enviando ao Drive…')
      try {
        const driveId = await drive.uploadPdf(b.id, b.title, pdf)
        patchBook(b.id, { driveId })
      } finally {
        setTransfer(b.id, null)
      }
    }
  } catch (err) {
    failed(err)
  } finally {
    booksBusy = false
  }
}

/** Tira o driveId da lápide (o arquivo já foi para a lixeira). */
const patchDeleted = (id: string) =>
  useStore.setState((s) => {
    const b = s.data.books[id]
    if (!b) return s
    const now = Date.now()
    return {
      data: { ...s.data, updatedAt: Math.max(now, s.data.updatedAt + 1), books: { ...s.data.books, [id]: { ...b, driveId: null, updated: now } } },
    }
  })

/** O PDF de um livro: do aparelho ou, se não estiver aqui, baixado do Drive. */
export const getPdf = async (bookId: string): Promise<Blob> => {
  const local = await idbGet<Blob>('pdf', bookId)
  if (local) return local
  const b = useStore.getState().data.books[bookId]
  if (!b?.driveId) throw new Error('Este livro ainda não tem o PDF neste aparelho.')
  if (useStore.getState().mode !== 'google') throw new Error('Entre com o Google para baixar o PDF do Drive.')
  setTransfer(bookId, 'Baixando do Drive…')
  try {
    await ensureToken()
    const blob = await drive.downloadPdf(b.driveId)
    await idbSet('pdf', bookId, blob)
    return blob
  } finally {
    setTransfer(bookId, null)
  }
}

export const hasLocalPdf = async (bookId: string) => !!(await idbGet<Blob>('pdf', bookId))

// ------------------------------------------------------------------- partida
/** Carrega os dados do aparelho e liga a sincronização. Chamar uma vez. */
export const startSync = async () => {
  let data = emptyData()
  try {
    const saved = await idbGet<unknown>('kv', 'data')
    if (saved) data = parseData(saved)
  } catch (err) {
    console.error('dados locais ilegíveis', err)
  }
  const mode = (localStorage.getItem(MODE_KEY) as Mode | null) ?? null
  useStore.setState({ data, mode: mode === 'google' && !driveConfigured ? 'local' : mode, ready: true })

  let saveTimer: ReturnType<typeof setTimeout> | undefined
  useStore.subscribe((s, prev) => {
    if (s.data === prev.data) return
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => void idbSet('kv', 'data', useStore.getState().data).catch(console.error), 300)
    if (s.mode === 'google' && s.data.updatedAt !== syncedAt) schedulePush()
  })

  if (useStore.getState().mode === 'google') {
    if (drive.hasValidToken() || isNative) void syncNow()
    else setSync('needs-auth')
  }

  const refresh = () => {
    const s = useStore.getState()
    if (s.mode !== 'google') return
    if (!drive.hasValidToken() && !isNative) return setSync('needs-auth')
    void syncNow()
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refresh()
    // saindo do app: grava já o que estiver pendente
    else if (useStore.getState().data.updatedAt !== syncedAt) void syncNow()
  })
  window.addEventListener('online', refresh)
  setInterval(() => {
    if (document.visibilityState === 'visible' && navigator.onLine) pullQuietly()
  }, PULL_EVERY)
}

/**
 * A busca periódica: só com o login válido (no navegador, renovar abriria uma janela) e sem mexer no aviso de
 * "sincronizando" quando não chegou nada.
 */
const pullQuietly = () => {
  const s = useStore.getState()
  if (s.mode !== 'google' || busy || (!drive.hasValidToken() && !isNative)) return
  void syncNow({ quiet: true })
}

export const chooseMode = async (mode: Mode) => {
  if (mode === 'local') {
    localStorage.setItem(MODE_KEY, 'local')
    useStore.setState({ mode: 'local', sync: 'off' })
    return
  }
  await connectGoogle()
}

/** Entra com o Google (chamar a partir de um clique) e sincroniza. */
export const connectGoogle = async () => {
  if (!driveConfigured) return
  try {
    await drive.signIn(useStore.getState().mode === 'google' ? '' : 'select_account')
  } catch (err) {
    failed(err)
    throw err
  }
  localStorage.setItem(MODE_KEY, 'google')
  useStore.setState({ mode: 'google' })
  await syncNow()
}

/** Sai da conta: os dados continuam neste aparelho. */
export const disconnectGoogle = () => {
  drive.signOut()
  localStorage.setItem(MODE_KEY, 'local')
  syncedAt = -1
  useStore.setState({ mode: 'local', sync: 'off' })
}
