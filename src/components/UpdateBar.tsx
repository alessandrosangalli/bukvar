import { installUpdate } from '../native/updater'
import { useStore } from '../store'

/** Uma linha discreta no topo quando sai uma versão nova do APK. */
export const UpdateBar = () => {
  const update = useStore((s) => s.update)
  if (!update) return null
  const busy = update.progress !== null
  return (
    <div className="update-bar">
      <span>
        {update.error ??
          (busy
            ? `Baixando a versão ${update.version}… ${Math.round((update.progress ?? 0) * 100)}%`
            : `Versão ${update.version} disponível`)}
      </span>
      {!busy && (
        <>
          <button className="small" onClick={() => useStore.setState({ update: null })}>
            Depois
          </button>
          <button className="small primary" onClick={() => void installUpdate()}>
            {update.error ? 'Tentar de novo' : 'Atualizar'}
          </button>
        </>
      )}
    </div>
  )
}
