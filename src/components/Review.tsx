import { useEffect, useMemo, useState } from 'react'
import { nextCard, withMemory } from '../lib/queue'
import { preview, type Grade } from '../lib/srs'
import { plain } from '../lib/text'
import { back, go } from '../router'
import { getSlow, say, setSlow } from '../services/speech'
import { answer, deleteWords, getMine, resetCard, setNewLimit, toast, undo, useStore } from '../store'
import { SayBtn } from './WordPanel'

const TAG = { new: 'nova', learning: 'aprendendo', relearning: 'reaprendendo', review: 'revisão' } as const
const GRADES: [Grade, string, string][] = [
  [1, 'De novo', 'again'],
  [2, 'Difícil', 'hard'],
  [3, 'Bom', 'good'],
  [4, 'Fácil', 'easy'],
]

/** Marca a palavra estudada dentro da frase. */
const Marked = ({ sentence, form }: { sentence: string; form: string }) => {
  if (!form) return <>{sentence}</>
  const re = new RegExp(`(^|[^\\p{L}])(${form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?![\\p{L}])`, 'iu')
  const m = re.exec(sentence)
  if (!m) return <>{sentence}</>
  const i = m.index + m[1]!.length
  return (
    <>
      {sentence.slice(0, i)}
      <mark>{m[2]}</mark>
      {sentence.slice(i + m[2]!.length)}
    </>
  )
}

export const Review = () => {
  const data = useStore((s) => s.data)
  const [tick, setTick] = useState(0)
  const [shown, setShown] = useState(false)
  const [auto, setAuto] = useState(() => localStorage.getItem('bukvar.autoAudio') !== '0')
  const [slow, setSlowState] = useState(getSlow())
  // "agora" só muda ao responder: a fila não pula sozinha enquanto o cartão está na tela
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const now = useMemo(() => Date.now(), [tick])
  const q = useMemo(() => nextCard(data, now), [data, now])
  const card = q.card
  const c = q.counts

  // um cartão de aprendizado que vence daqui a pouco aparece sozinho
  useEffect(() => {
    if (card) return
    const h = setInterval(() => setTick((t) => t + 1), 30_000)
    return () => clearInterval(h)
  }, [card])

  const cardId = card?.id
  useEffect(() => {
    setShown(false)
    if (card && auto) void say(card.stressed || card.lemma).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardId, tick])

  const grade = (g: Grade) => {
    if (!card || !shown) return
    answer(card.id, g)
    setTick((t) => t + 1)
  }
  const doUndo = () => {
    toast(undo() ? 'Resposta desfeita' : 'Nada para desfazer')
    setTick((t) => t + 1)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).matches('input, select, textarea')) return
      if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
        e.preventDefault()
        doUndo()
        return
      }
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault()
        if (shown) grade(3)
        else setShown(true)
      } else if (['1', '2', '3', '4'].includes(e.key)) grade(Number(e.key) as Grade)
      else if (e.key.toLowerCase() === 'r' && card) void say(card.stressed || card.lemma).catch(() => {})
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })

  const meaningMine = card ? getMine(data, 'word', card.lemma) : null
  const sentMine = card?.sentence ? getMine(data, 'sentence', card.sentence) : null
  const p = card ? preview(withMemory(data, card, now), now, data.settings.retention) : null

  return (
    <div className="review">
      <header className="topbar page-head">
        <button className="icon" title="Voltar" onClick={back}>←</button>
        <div className="title">Revisão</div>
        <div className="counts" title="novas · aprendendo · para revisar">
          <span className="c-new">{c.new}</span> · <span className="c-learn">{c.learn}</span> · <span className="c-rev">{c.review}</span>
        </div>
        <div className="group">
          <label>
            <input type="checkbox" checked={slow} onChange={(e) => (setSlow(e.target.checked), setSlowState(e.target.checked))} /> lento
          </label>
          <label title="Tocar a palavra ao mostrar o cartão">
            <input
              type="checkbox"
              checked={auto}
              onChange={(e) => {
                localStorage.setItem('bukvar.autoAudio', e.target.checked ? '1' : '0')
                setAuto(e.target.checked)
              }}
            />{' '}
            áudio
          </label>
          <label title="Quantas palavras novas por dia">
            novas/dia{' '}
            <input
              type="number"
              min={0}
              max={999}
              style={{ width: 56 }}
              value={data.settings.newLimit}
              onChange={(e) => setNewLimit(Number(e.target.value))}
            />
          </label>
        </div>
      </header>

      <main className="stage">
        <div className="card">
          {card ? (
            <>
              <div className={`tag tag-${card.srs.state}`}>{TAG[card.srs.state]}</div>
              <div className="front">
                <div className="big ru">
                  {card.stressed || card.lemma} <SayBtn text={plain(card.stressed || card.lemma)} />
                </div>
                {card.sentence && (
                  <div className="ctx ru">
                    <Marked sentence={card.sentence} form={card.form} /> <SayBtn text={card.sentence} label="🔊 frase" />
                  </div>
                )}
              </div>
              {shown ? (
                <div className="back">
                  <div className="meaning">
                    {meaningMine || card.meaning || <i className="empty">sem significado salvo</i>}
                    {meaningMine && <span className="badge-s"> sua</span>}
                  </div>
                  {card.form && plain(card.form).toLowerCase() !== plain(card.lemma).toLowerCase() && (
                    <div className="note">
                      no texto: <span className="ru">{card.form}</span> · dicionário: <span className="ru">{card.lemma}</span>
                    </div>
                  )}
                  {(sentMine || card.sentencePt) && (
                    <div className="translation">
                      {sentMine || card.sentencePt}
                      {sentMine && <span className="badge-s"> sua</span>}
                    </div>
                  )}
                  {card.bookId && data.books[card.bookId] && !data.books[card.bookId]!.deleted && (
                    <div className="note">
                      <a href={`#/ler/${card.bookId}?p=${card.page ?? 1}`}>Ver no livro, página {card.page ?? '?'}</a>
                    </div>
                  )}
                </div>
              ) : (
                <button className="primary show" onClick={() => setShown(true)}>
                  Mostrar resposta <kbd>Espaço</kbd>
                </button>
              )}
            </>
          ) : (
            <Done counts={c} nextDue={q.nextDue} />
          )}
        </div>
        {card && shown && p && (
          <div className="answer">
            {GRADES.map(([g, label, cls]) => (
              <button key={g} className={`grade ${cls}`} onClick={() => grade(g)}>
                <small>{p[g]}</small>
                {label}
                <kbd>{g}</kbd>
              </button>
            ))}
          </div>
        )}
        <div className="tools" style={{ visibility: card ? 'visible' : 'hidden' }}>
          <button className="small" title="Desfazer a última resposta (Ctrl+Z)" onClick={doUndo}>↶ Desfazer</button>
          <button
            className="small"
            title="Voltar o cartão para novo"
            onClick={() => {
              if (!card) return
              resetCard(card.id)
              toast('Cartão recomeçado')
            }}
          >
            Recomeçar cartão
          </button>
          <button
            className="small"
            title="Apagar este cartão do vocabulário"
            onClick={() => {
              if (card && confirm(`Excluir “${card.lemma}” do vocabulário?`)) {
                deleteWords([card.id])
                toast('Cartão excluído')
              }
            }}
          >
            Excluir cartão
          </button>
        </div>
        <p className="keys">
          <kbd>Espaço</kbd> mostra a resposta · <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> <kbd>4</kbd> respondem · <kbd>R</kbd> ouve de novo · <kbd>Ctrl+Z</kbd> desfaz
        </p>
      </main>
    </div>
  )
}

const Done = ({ counts: c, nextDue }: { counts: ReturnType<typeof nextCard>['counts']; nextDue: number | null }) => {
  let msg: React.ReactNode
  if (!c.newTotal && !nextDue)
    msg = (
      <>
        Você ainda não tem cartões. No leitor, toque numa palavra e use <b>★ Salvar</b>: ela vira um flashcard aqui.
      </>
    )
  else {
    const d = nextDue ? new Date(nextDue) : null
    msg = (
      <>
        <b>Tudo em dia!</b> Você fez {c.doneToday} revisões hoje.
        {d && (
          <>
            <br />
            Próximo cartão: {d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}
            {nextDue! - Date.now() < 86_400_000 && ` às ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`}.
          </>
        )}
        {c.newTotal > 0 && (
          <>
            <br />
            Há {c.newTotal} palavras novas esperando. Para estudar mais hoje, aumente <i>novas/dia</i> lá em cima.
          </>
        )}
      </>
    )
  }
  return (
    <div className="done">
      <div className="emoji">🎉</div>
      <p>{msg}</p>
      <button onClick={() => go('/')}>Voltar à biblioteca</button>
    </div>
  )
}
