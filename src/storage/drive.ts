/**
 * Google Drive: uma pasta "Leitor de russo" no Drive de quem entrou, com o arquivo de dados
 * (leitor-russo.json) e os PDFs dos livros.
 *
 * Login pelo Google Identity Services (navegador) ou pelo login nativo (Android), como no Riji.
 * Escopo `drive.file`: o app só enxerga os arquivos que ele mesmo criou.
 */
import { registerPlugin } from '@capacitor/core'
import { DRIVE_APP_TAG, DRIVE_DATA_FILE, DRIVE_FOLDER, STORAGE_PREFIX } from '../config'
import { GOOGLE_CLIENT_ID } from '../env'
import { parseData, type AppData } from '../lib/schema'
import { isNative } from '../platform'

const SCOPE = 'https://www.googleapis.com/auth/drive.file'
const APP_TAG = DRIVE_APP_TAG
const TOKEN_KEY = `${STORAGE_PREFIX}.google.token`
const FILE_KEY = `${STORAGE_PREFIX}.google.fileId`
const FOLDER_KEY = `${STORAGE_PREFIX}.google.folderId`
const ACCOUNT_KEY = `${STORAGE_PREFIX}.google.email`

const SilentAuth = registerPlugin<{
  authorize(options: { scope: string; email?: string }): Promise<{ accessToken: string }>
  clearToken(options: { token: string }): Promise<void>
}>('SilentAuth')

export class AuthError extends Error {
  constructor() {
    super('A sessão do Google expirou')
  }
}

type Token = { value: string; exp: number }

let token: Token | null = (() => {
  try {
    const t = JSON.parse(localStorage.getItem(TOKEN_KEY) ?? 'null') as Token | null
    return t && t.exp > Date.now() ? t : null
  } catch {
    return null
  }
})()
let fileId: string | null = (() => {
  try {
    return localStorage.getItem(FILE_KEY)
  } catch {
    return null
  }
})()
let folderId: string | null = (() => {
  try {
    return localStorage.getItem(FOLDER_KEY)
  } catch {
    return null
  }
})()
let accountEmail: string | null = (() => {
  try {
    return localStorage.getItem(ACCOUNT_KEY)
  } catch {
    return null
  }
})()

const remember = (key: string, value: string | null) => {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    /* ignore */
  }
}

export const hasValidToken = () => !!token && token.exp > Date.now() + 30_000

let gisPromise: Promise<void> | null = null
const loadGis = () =>
  (gisPromise ??= new Promise<void>((resolve, reject) => {
    if (window.google?.accounts?.oauth2) return resolve()
    const s = document.createElement('script')
    s.src = 'https://accounts.google.com/gsi/client'
    s.async = true
    s.onload = () => resolve()
    s.onerror = () => {
      gisPromise = null
      reject(new Error('Não foi possível carregar o login do Google'))
    }
    document.head.appendChild(s)
  }))

/**
 * Opens Google's consent popup. Call it from a click handler, or browsers block the popup.
 * `prompt: ''` skips the account chooser when the user already granted access.
 */
export const signIn = async (prompt: '' | 'select_account' = ''): Promise<void> => {
  if (isNative) return nativeSignIn(true)
  await loadGis()
  await new Promise<void>((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: SCOPE,
      callback: (resp) => {
        if (resp.error || !resp.access_token) return reject(new Error(resp.error ?? 'Login cancelado'))
        setToken(resp.access_token, Number(resp.expires_in) || 3600)
        resolve()
      },
      error_callback: (err) => reject(new Error(err.message ?? err.type ?? 'Login cancelado')),
    })
    client.requestAccessToken({ prompt })
  })
}

const setToken = (value: string, seconds: number) => {
  token = { value, exp: Date.now() + seconds * 1000 }
  remember(TOKEN_KEY, JSON.stringify(token))
}

/**
 * Android: native Google sign-in (Credential Manager + AuthorizationClient). The web popup
 * flow is not allowed inside apps.
 */
let nativeReady: Promise<void> | null = null
const nativeSignIn = async (interactive: boolean) => {
  const { SocialLogin } = await import('@capgo/capacitor-social-login')
  nativeReady ??= SocialLogin.initialize({ google: { webClientId: GOOGLE_CLIENT_ID } })
  await nativeReady
  const res = await SocialLogin.login({
    provider: 'google',
    options: interactive
      ? { scopes: [SCOPE] }
      : { scopes: [SCOPE], style: 'bottom', filterByAuthorizedAccounts: true, autoSelectEnabled: true },
  })
  const access = 'accessToken' in res.result ? res.result.accessToken?.token : undefined
  if (!access) throw new Error('O Google não devolveu um token de acesso')
  const email = 'profile' in res.result ? res.result.profile?.email : undefined
  if (email) {
    accountEmail = email
    remember(ACCOUNT_KEY, email)
  }
  setToken(access, 55 * 60) // Google tokens last an hour
}

let silentPromise: Promise<void> | null = null
/**
 * Renews the token without UI where the platform allows it (the Android app).
 * Calls Play Services' AuthorizationClient directly so Credential Manager's
 * bottom sheet never appears; falls back to Credential Manager only if needed.
 */
export const silentSignIn = async () => {
  if (!isNative) throw new AuthError()
  if (silentPromise) return silentPromise
  silentPromise = (async () => {
    try {
      const { accessToken } = await SilentAuth.authorize({
        scope: SCOPE,
        ...(accountEmail ? { email: accountEmail } : {}),
      })
      setToken(accessToken, 55 * 60)
      return
    } catch {
      // Fall back to Credential Manager (e.g. before an account is cached).
    }
    await nativeSignIn(false)
  })().finally(() => {
    silentPromise = null
  })
  return silentPromise
}

export const signOut = () => {
  if (isNative) {
    if (token?.value) void SilentAuth.clearToken({ token: token.value }).catch(() => {})
    void import('@capgo/capacitor-social-login').then(({ SocialLogin }) => SocialLogin.logout({ provider: 'google' })).catch(() => {})
  } else if (token && window.google?.accounts?.oauth2) {
    window.google.accounts.oauth2.revoke(token.value, () => {})
  }
  token = null
  fileId = null
  folderId = null
  accountEmail = null
  remember(TOKEN_KEY, null)
  remember(FILE_KEY, null)
  remember(FOLDER_KEY, null)
  remember(ACCOUNT_KEY, null)
}

const api = async (url: string, init: RequestInit = {}, retried = false): Promise<Response> => {
  if (!hasValidToken()) throw new AuthError()
  const used = token!.value
  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${used}`)
  const res = await fetch(url, { ...init, headers })
  if (res.status === 401) {
    token = null
    remember(TOKEN_KEY, null)
    if (isNative && !retried) {
      await SilentAuth.clearToken({ token: used }).catch(() => {})
      try {
        await silentSignIn()
      } catch {
        throw new AuthError()
      }
      return api(url, init, true)
    }
    throw new AuthError()
  }
  return res
}

export const accountName = () => accountEmail

const FILES = 'https://www.googleapis.com/drive/v3/files'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files'

const list = async (q: string): Promise<{ id: string; name: string; size?: string }[]> => {
  const res = await api(`${FILES}?spaces=drive&fields=files(id,name,size)&orderBy=modifiedTime desc&pageSize=100&q=${encodeURIComponent(q)}`)
  if (!res.ok) throw new Error(`Drive list ${res.status}`)
  return ((await res.json()) as { files?: { id: string; name: string; size?: string }[] }).files ?? []
}

const tagged = (extra: string) => `trashed=false and appProperties has { key='app' and value='${APP_TAG}' } and ${extra}`

/** A pasta do app (criada no primeiro uso). */
const ensureFolder = async () => {
  if (folderId) return folderId
  const found = await list(tagged(`mimeType='application/vnd.google-apps.folder'`))
  if (found[0]) folderId = found[0].id
  else {
    const res = await api(`${FILES}?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: DRIVE_FOLDER, mimeType: 'application/vnd.google-apps.folder', appProperties: { app: APP_TAG } }),
    })
    if (!res.ok) throw new Error(`Drive folder ${res.status}`)
    folderId = ((await res.json()) as { id: string }).id
  }
  remember(FOLDER_KEY, folderId)
  return folderId
}

const resolveFileId = async () => {
  if (!fileId) {
    fileId = (await list(tagged(`name='${DRIVE_DATA_FILE}'`)))[0]?.id ?? null
    remember(FILE_KEY, fileId)
  }
  return fileId
}

/** Lê o arquivo de dados. null quando ainda não existe. */
export const pull = async (): Promise<AppData | null> => {
  const id = await resolveFileId()
  if (!id) return null
  const res = await api(`${FILES}/${id}?alt=media`)
  if (res.status === 404) {
    fileId = null
    remember(FILE_KEY, null)
    return null
  }
  if (!res.ok) throw new Error(`Drive read ${res.status}`)
  return parseData(await res.json())
}

const create = async (meta: Record<string, unknown>, body: Blob) => {
  const form = new FormData()
  form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }))
  form.append('file', body)
  const res = await api(`${UPLOAD}?uploadType=multipart&fields=id`, { method: 'POST', body: form })
  if (!res.ok) throw new Error(`Drive create ${res.status}`)
  return ((await res.json()) as { id: string }).id
}

/** Grava o arquivo de dados, criando-o no primeiro uso. */
export const push = async (data: AppData): Promise<void> => {
  const body = JSON.stringify(data)
  const id = await resolveFileId()
  if (id) {
    const res = await api(`${UPLOAD}/${id}?uploadType=media`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body,
    })
    if (res.ok) return
    if (res.status !== 404) throw new Error(`Drive write ${res.status}`)
    fileId = null // apagado no Drive: cria de novo
  }
  const parent = await ensureFolder()
  fileId = await create(
    { name: DRIVE_DATA_FILE, mimeType: 'application/json', parents: [parent], appProperties: { app: APP_TAG } },
    new Blob([body], { type: 'application/json' }),
  )
  remember(FILE_KEY, fileId)
}

/** Envia um PDF para a pasta do app (upload retomável: aguenta livros grandes). Devolve o id no Drive. */
export const uploadPdf = async (bookId: string, title: string, pdf: Blob): Promise<string> => {
  const existing = await list(tagged(`appProperties has { key='book' and value='${bookId}' }`))
  if (existing[0]) return existing[0].id
  const parent = await ensureFolder()
  const meta = {
    name: `${title.replace(/[\\/]/g, '-')}.pdf`,
    mimeType: 'application/pdf',
    parents: [parent],
    appProperties: { app: APP_TAG, book: bookId },
  }
  const start = await api(`${UPLOAD}?uploadType=resumable&fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'application/pdf' },
    body: JSON.stringify(meta),
  })
  const session = start.ok ? start.headers.get('Location') : null
  if (!session) return create(meta, pdf) // sem sessão retomável: envia de uma vez
  const res = await fetch(session, { method: 'PUT', headers: { 'Content-Type': 'application/pdf' }, body: pdf })
  if (!res.ok) throw new Error(`Drive upload ${res.status}`)
  return ((await res.json()) as { id: string }).id
}

/** Baixa um PDF da pasta do app. */
export const downloadPdf = async (driveId: string): Promise<Blob> => {
  const res = await api(`${FILES}/${driveId}?alt=media`)
  if (!res.ok) throw new Error(res.status === 404 ? 'O PDF não está mais no Drive' : `Drive download ${res.status}`)
  return res.blob()
}

/** Manda um PDF para a lixeira do Drive (dá para recuperar por 30 dias). */
export const trashFile = async (driveId: string) => {
  const res = await api(`${FILES}/${driveId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trashed: true }),
  })
  if (!res.ok && res.status !== 404) throw new Error(`Drive trash ${res.status}`)
}
