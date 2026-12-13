import { useMemo, useRef, useState } from 'react'
import { counts } from '../lib/queue'
import { go } from '../router'
import { addBook, attachPdf, deleteBook, toast, useStore } from '../store'
import { SyncBadge } from './SyncBadge'

export const ReviewCta = () => {
  const data = useStore((s) => s.data)
  const c = useMemo(() => counts(data, Date.now()), [data])
  const total = c.new + c.learn + c.review
  return (
    <div className="review-cta">
      <div style={{ fontSize: 30 }}>🃏</div>
      <div className="t">
        <b>Flashcards</b>
        <span>
          {total ? (
            <>
              Para hoje: <b className="c-new">{c.new}</b> novas · <b className="c-learn">{c.learn}</b> aprendendo ·{' '}
              <b className="c-rev">{c.review}</b> para revisar
            </>
          ) : c.doneToday ? (
            `Tudo em dia — ${c.doneToday} revisões hoje.`
          ) : (
            'Nada para revisar agora.'
          )}
        </span>
      </div>
      <button className={total ? 'primary' : ''} onClick={() => go('/revisar')}>Revisar</button>
    </div>
  )
}

export const Library = () => {
  const books = useStore((s) => s.data.books)
  const transfers = useStore((s) => s.transfers)
  const mode = useStore((s) => s.mode)
  const nWords = useStore((s) => Object.values(s.data.words).filter((w) => !w.deleted).length)
  const [over, setOver] = useState(false)
  const attachFor = useRef<string | null>(null)
  const attachInput = useRef<HTMLInputElement>(null)
  const list = Object.values(books)
    .filter((b) => !b.deleted)
    .sort((a, b) => b.updated - a.updated)

  const upload = async (file: File | undefined) => {
    if (!file) return
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') return toast('Escolha um arquivo PDF')
    const id = await addBook(file)
    go(`/ler/${id}`)
  }

  return (
    <main className="lib">
      <div className="lib-head">
        <div>
          <h1>Leitor de russo</h1>
          <p className="sub">Seus livros em PDF, do jeito que são, com palavras clicáveis. Funciona offline.</p>
        </div>
        <button className="icon" title="Ajustes" onClick={() => go('/ajustes')}>⚙︎</button>
      </div>
      <SyncBadge />

      <label
        className={`drop ${over ? 'over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          void upload(e.dataTransfer.files[0])
        }}
      >
        <input type="file" accept="application/pdf,.pdf" hidden onChange={(e) => void upload(e.target.files?.[0])} />
        <span className="hide-m">Arraste um PDF aqui ou </span>
        <u>escolha um PDF</u>
      </label>
      <input
        ref={attachInput}
        type="file"
        accept="application/pdf,.pdf"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f && attachFor.current) void attachPdf(attachFor.current, f).then(() => go(`/ler/${attachFor.current}`))
          e.target.value = ''
        }}
      />

      <div className="books">
        {list.length ? (
          list.map((b) => (
            <div className="book" key={b.id}>
              <div className="t">
                <b className="ru">{b.title}</b>
                <span>
                  Parou na página {b.page}
                  {transfers[b.id] && <span className="xfer"> · {transfers[b.id]}</span>}
                  {!b.driveId && mode === 'google' && !transfers[b.id] && ' · só neste aparelho'}
                </span>
              </div>
              {!b.driveId && !b.size ? (
                <button
                  title="Este livro veio sem o arquivo: escolha o PDF"
                  onClick={() => {
                    attachFor.current = b.id
                    attachInput.current?.click()
                  }}
                >
                  Escolher PDF
                </button>
              ) : (
                <button className="primary" onClick={() => go(`/ler/${b.id}`)}>Ler</button>
              )}
              <button
                className="icon"
                title="Remover livro"
                onClick={() => {
                  if (confirm(`Remover “${b.title}” da biblioteca?${b.driveId ? ' O PDF vai para a lixeira do Drive.' : ''}`)) void deleteBook(b.id)
                }}
              >
                ✕
              </button>
            </div>
          ))
        ) : (
          <p className="empty">Nenhum livro ainda.</p>
        )}
      </div>

      <ReviewCta />
      <div className="nav">
        <button onClick={() => go('/vocabulario')}>📒 Vocabulário ({nWords})</button>
        <button onClick={() => go('/ajustes')}>⚙︎ Ajustes</button>
      </div>
    </main>
  )
}
