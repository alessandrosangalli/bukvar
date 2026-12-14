/**
 * In-app updates for the sideloaded APK: compares the installed build with the latest GitHub
 * Release and, when there is a newer one, downloads the APK on its own and opens Android's
 * installer (the system still asks for one confirmation tap: a sideloaded app can't skip it).
 *
 * Release tags are v1.0.<build>, where <build> is the APK's versionCode (the CI run number).
 */
import { App } from '@capacitor/app'
import { registerPlugin } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { APK_NAME, GITHUB_REPO } from '../config'
import { useStore, type Update } from '../store'

const LATEST = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`
const CHECK_EVERY = 15 * 60_000

const ApkInstaller = registerPlugin<{ install(options: { path: string }): Promise<void> }>('ApkInstaller')

let lastCheck = 0
// versão cujo instalador já abrimos sozinhos nesta sessão: se o usuário cancelar, não insiste
let autoTried = ''

/** Looks for a newer release (at start and on resume, at most every 15 min) and installs it. Silent on any failure. */
export const checkForUpdate = async (force = false) => {
  if (!force && Date.now() - lastCheck < CHECK_EVERY) return
  lastCheck = Date.now()
  try {
    const [{ build }, res] = await Promise.all([App.getInfo(), fetch(LATEST, { headers: { Accept: 'application/vnd.github+json' } })])
    if (!res.ok) return
    const release = (await res.json()) as { tag_name?: string; assets?: { name: string; browser_download_url: string }[] }
    const latest = Number(/^v\d+\.\d+\.(\d+)$/.exec(release.tag_name ?? '')?.[1])
    const apk = release.assets?.find((a) => a.name === APK_NAME)
    if (!apk || !latest || latest <= Number(build)) return
    const version = release.tag_name!.slice(1)
    if (useStore.getState().update?.progress != null) return
    useStore.setState({ update: { version, url: apk.browser_download_url, progress: null } })
    if (autoTried !== version) {
      autoTried = version
      void installUpdate()
    }
  } catch {
    /* try again later */
  }
}

/** Downloads the APK with progress, then shows Android's "Update Bukvar?" screen. */
export const installUpdate = async () => {
  const update = useStore.getState().update
  if (!update || update.progress !== null) return
  const set = (patch: Partial<Update>) => useStore.setState((s) => ({ update: s.update && { ...s.update, ...patch } }))
  set({ progress: 0, error: undefined })
  const listener = await Filesystem.addListener('progress', (p) => {
    if (p.contentLength > 0) set({ progress: p.bytes / p.contentLength })
  })
  try {
    const file = await Filesystem.downloadFile({ url: update.url, path: 'bukvar-update.apk', directory: Directory.Cache, progress: true })
    if (!file.path) throw new Error('download failed')
    set({ progress: 1 })
    await ApkInstaller.install({ path: file.path })
  } catch {
    set({ error: 'O download falhou. Tente de novo.' })
  } finally {
    set({ progress: null })
    void listener.remove()
  }
}
