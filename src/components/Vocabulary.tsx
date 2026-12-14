import { useState } from 'react'
import { ankiCsv } from '../lib/anki'
import type { Word } from '../lib/schema'
import { recallChance, statusLabel } from '../lib/srs'
import { fold } from '../lib/text'
import { back } from '../router'
import { saveFile } from '../services/files'
import { deleteWords, editWord, quickAdd, toast, useStore } from '../store'
import { ReviewCta } from './Library'

const Editable = ({ w, field, className }: { w: Word; field: 'meaning' | 'sentence'; className: string }) => {
  const [text, setText] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    if (text === null) return
    setBusy(true)
    await editWord(w.id, { [field]: text.trim() })
    setBusy(false)
    setText(null)
    toast('Salvo')
  }
  if (busy) return <div className={className}><span className="loading">Salvando…</span></div>
  if (text !== null)
    return (
      <div className={className}>
        <textarea
          rows={3}
          autoFocus
          className={field === 'sentence' ? 'ru' : ''}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void save()
            if (e.key === 'Escape') setText(null)
          }}
        />
        <div className="row">
          <button className="primary small" onClick={() => void save()}>Salvar</button>
          <button className="small" onClick={() => setText(null)}>Cancelar</button>
        </div>
        {field === 'sentence' && <div className="note">a tradução da frase é refeita ao salvar</div>}
      </div>
    )
  const value = w[field]
  return (
    <div className={`${className} editable ${field === 'sentence' ? 'ru' : ''}`} title="Toque para editar" onClick={() => setText(value ?? '')}>
      {value || <i className="empty">{field === 'meaning' ? 'sem significado' : 'sem frase'}</i>}
      {field === 'sentence' && w.sentencePt && <small>{w.sentencePt}</small>}
    </div>
  )
}

export const Vocabulary = () => {
  const words = useStore((s) => s.data.words)
  const [q, setQ] = useState('')
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [form, setForm] = useState({ word: '', meaning: '', sentence: '' })
  const [adding, setAdding] = useState(false)
  const all = Object.values(words)
    .filter((w) => !w.deleted)
    .sort((a, b) => b.created - a.created)
  const f = fold(q.trim())
  const list = f ? all.filter((w) => [w.lemma, w.form, w.stressed, w.meaning, w.sentence, w.sentencePt].some((x) => fold(x).includes(f))) : all
  const now = Date.now()

  const add = async (e: React.FormEvent) => {
    e.preventDefault()
    setAdding(true)
    try {
      const r = await quickAdd(form.word, form.meaning, form.sentence)
      toast(r.duplicate ? `“${r.lemma}” já estava no vocabulário` : `“${r.lemma}” adicionada 🃏`)
      setForm({ word: '', meaning: '', sentence: '' })
    } catch (err) {
      toast((err as Error).message)
    } finally {
      setAdding(false)
    }
  }

  return (
    <main className="lib">
      <h1>
        <button className="icon" title="Voltar" onClick={back}>←</button> Vocabulário
      </h1>
      <ReviewCta />
      <h2>
        Adicionar
        <button className="small" onClick={() => void saveFile('vocabulario-russo.csv', ankiCsv(useStore.getState().data), 'text/csv')}>
          Exportar para Anki (CSV)
        </button>
      </h2>
      <form className="addword" onSubmit={(e) => void add(e)}>
        <input className="ru" placeholder="Palavra em russo (ex.: книга)" required value={form.word} onChange={(e) => setForm({ ...form, word: e.target.value })} />
        <input placeholder="Significado (opcional — o dicionário preenche)" value={form.meaning} onChange={(e) => setForm({ ...form, meaning: e.target.value })} />
        <input className="ru" placeholder="Frase de exemplo (opcional)" value={form.sentence} onChange={(e) => setForm({ ...form, sentence: e.target.value })} />
        <button className="primary" disabled={adding}>{adding ? 'Consultando…' : '+ Adicionar'}</button>
      </form>
      <div className="wtools">
        <input type="search" placeholder="Buscar (russo ou português)…" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="muted">{f ? `${list.length} de ${all.length}` : `${all.length} palavras`}</span>
        {sel.size > 0 && (
          <button
            onClick={() => {
              if (!confirm(`Excluir ${sel.size} palavra(s) e os flashcards delas?`)) return
              deleteWords([...sel])
              toast(`${sel.size} excluída(s)`)
              setSel(new Set())
            }}
          >
            Excluir selecionadas ({sel.size})
          </button>
        )}
      </div>
      {list.length ? (
        <div className="wcards">
          {list.map((w) => {
            const st = statusLabel(w.srs, now)
            const r = recallChance(w.srs, now)
            return (
              <div className="wcard" key={w.id}>
                <input
                  type="checkbox"
                  checked={sel.has(w.id)}
                  onChange={(e) => {
                    const n = new Set(sel)
                    if (e.target.checked) n.add(w.id)
                    else n.delete(w.id)
                    setSel(n)
                  }}
                />
                <div className="ru">
                  {w.kind === 'sentence' ? (
                    <>
                      <span className="badge-s">frase</span>{' '}
                      <b className="w">{(w.sentence ?? w.lemma).length > 48 ? `${(w.sentence ?? w.lemma).slice(0, 45)}…` : (w.sentence ?? w.lemma)}</b>
                    </>
                  ) : (
                    <>
                      <b className="w">{w.stressed || w.lemma}</b> {w.form && <small className="muted">{w.form}</small>}
                    </>
                  )}
                </div>
                <div>
                  <span
                    className={`st ${st.cls}`}
                    title={r == null ? undefined : `Chance de lembrar hoje: ${Math.round(r * 100)}% · erros: ${w.srs.lapses}`}
                  >
                    {st.text}
                  </span>{' '}
                  <button
                    className="icon"
                    title="Excluir"
                    onClick={() => {
                      if (confirm(w.kind === 'sentence' ? 'Excluir esta frase e o flashcard dela?' : `Excluir “${w.lemma}” e o flashcard dela?`))
                        deleteWords([w.id])
                    }}
                  >
                    ✕
                  </button>
                </div>
                {w.kind !== 'sentence' && <Editable w={w} field="meaning" className="m" />}
                <Editable w={w} field="sentence" className="s" />
              </div>
            )
          })}
        </div>
      ) : (
        <p className="empty">{all.length ? 'Nada encontrado.' : 'Toque em ★ Salvar no leitor, ou adicione uma palavra acima.'}</p>
      )}
    </main>
  )
}
