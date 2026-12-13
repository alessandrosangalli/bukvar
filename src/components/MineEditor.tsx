import { useEffect, useRef, useState } from 'react'
import { setMine, toast } from '../store'

type Props = {
  kind: 'word' | 'sentence'
  k: string
  original: string
  mine: string | null
  machine: string | null
  addLabel?: string
}

/** Caixa de tradução com edição: mostra a sua versão (se houver) por cima da automática. */
export const MineEditor = ({ kind, k, original, mine, machine, addLabel }: Props) => {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const ta = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (editing) {
      ta.current?.focus()
      ta.current?.select()
    }
  }, [editing])

  const save = (t: string) => {
    setMine(kind, k, t, original)
    toast(t.trim() ? 'Sua tradução foi salva' : 'Sua tradução foi apagada')
    setEditing(false)
  }
  const edit = () => {
    setText(mine ?? machine ?? '')
    setEditing(true)
  }

  if (editing)
    return (
      <div className="mine editing">
        <textarea
          ref={ta}
          rows={kind === 'word' ? 2 : 4}
          value={text}
          placeholder="Escreva a sua tradução…"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save(text)
            if (e.key === 'Escape') setEditing(false)
          }}
        />
        <div className="row">
          <button className="primary small" onClick={() => save(text)}>Salvar</button>
          <button className="small" onClick={() => setEditing(false)}>Cancelar</button>
          {mine && <button className="small" onClick={() => save('')}>Apagar a minha</button>}
        </div>
        <p className="note">
          Fica salva e aparece sempre que {kind === 'word' ? 'esta palavra (em qualquer forma)' : 'este trecho'} surgir.
        </p>
      </div>
    )
  if (mine)
    return (
      <>
        <div className="mine">
          <div className="mine-h">
            <span className="badge">✓ Sua tradução</span>
            <button className="icon" title="Editar" onClick={edit}>✏️</button>
          </div>
          <div>{mine}</div>
        </div>
        {machine && <div className="machine">automática: {machine}</div>}
      </>
    )
  if (machine)
    return (
      <div className="translation">
        {machine}
        <div className="row">
          <button className="small" onClick={edit}>✏️ Corrigir e salvar</button>
        </div>
      </div>
    )
  return <button className="small add-mine" onClick={edit}>{addLabel ?? '✏️ Minha tradução'}</button>
}
