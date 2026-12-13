import { driveConfigured } from '../env'
import { toast, useStore } from '../store'
import { connectGoogle, syncNow } from '../sync'

const LABEL: Record<string, [string, string]> = {
  syncing: ['busy', 'Sincronizando…'],
  saved: ['ok', 'Salvo no Drive'],
  offline: ['bad', 'Sem internet: salvo aqui'],
  error: ['bad', 'Erro ao sincronizar'],
  'needs-auth': ['bad', 'Sessão do Google expirou'],
}

export const SyncBadge = () => {
  const mode = useStore((s) => s.mode)
  const sync = useStore((s) => s.sync)
  if (mode !== 'google' || !driveConfigured) return null
  const [cls, text] = LABEL[sync] ?? ['', '']
  return (
    <span className="sync">
      <i className={`dot ${cls}`} />
      {text}
      {sync === 'needs-auth' && (
        <button onClick={() => void connectGoogle().catch((e: Error) => toast(e.message))}>Reconectar</button>
      )}
      {sync === 'error' && <button onClick={() => void syncNow()}>Tentar de novo</button>}
    </span>
  )
}
