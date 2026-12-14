import { useEffect, useState } from 'react'
import { lookup, POS_PT, shortMeaning, type Lookup } from '../lib/dict'
import type { Sentence } from '../lib/pdfText'
import { key } from '../lib/text'
import { playUrl, say } from '../services/speech'
import { engine, engineName, googleTranslateUrl, translate } from '../services/translate'
import { getMine, saveWord, toast, useStore } from '../store'
import { MineEditor } from './MineEditor'

export const SayBtn = ({ text, label = '🔊', title = 'Ouvir' }: { text: string; label?: string; title?: string }) => (
  <button className="icon" title={title} onClick={() => void say(text).catch((e: Error) => toast(e.message))}>
    {label}
  </button>
)

/** Tradução automática de um trecho, com estado de carregamento e erro. */
const useTranslation = (text: string, auto: boolean) => {
  const [state, setState] = useState<{ pt: string | null; error: string | null; busy: boolean }>({ pt: null, error: null, busy: false })
  const run = async () => {
    if (state.pt !== null) return state.pt
    setState({ pt: null, error: null, busy: true })
    try {
      const pt = await translate(text)
      setState({ pt, error: null, busy: false })
      return pt
    } catch (e) {
      setState({ pt: null, error: (e as Error).message, busy: false })
      return null
    }
  }
  useEffect(() => {
    setState({ pt: null, error: null, busy: false })
    if (auto) void run()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text])
  return { ...state, run }
}

const Translated = ({ text, tr }: { text: string; tr: ReturnType<typeof useTranslation> }) => {
  const mine = useStore((s) => getMine(s.data, 'sentence', text))
  if (tr.busy) return <div className="translation loading">Traduzindo…</div>
  if (tr.error)
    return (
      <div className="warn">
        {tr.error}{' '}
        <a href={googleTranslateUrl(text)} target="_blank" rel="noreferrer">Abrir no Google Tradutor</a>
        <MineEditor kind="sentence" k={text} original={text} mine={mine} machine={null} />
      </div>
    )
  if (tr.pt === null && !mine) return null
  return <MineEditor kind="sentence" k={text} original={text} mine={mine} machine={tr.pt} />
}

export const WordPanel = ({ word, sentence, page, bookId }: { word: string; sentence: Sentence; page: number; bookId: string }) => {
  const [r, setR] = useState<Lookup | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [fallback, setFallback] = useState<string | null>(null)
  const tr = useTranslation(sentence.text, false)

  useEffect(() => {
    let live = true
    setR(null)
    setErr(null)
    setFallback(null)
    lookup(word)
      .then((res) => {
        if (!live) return
        setR(res)
        if (!res.entries.length) void translate(word).then((t) => live && setFallback(t)).catch(() => {})
      })
      .catch((e: Error) => live && setErr(e.message))
    return () => {
      live = false
    }
  }, [word])

  const a0 = r?.analyses[0]
  const mainLemma = a0?.lemma ?? key(word)
  const wordMine = useStore((s) => getMine(s.data, 'word', mainLemma))

  if (err) return <p className="warn">{err}</p>
  if (!r)
    return (
      <>
        <div className="headword"><span className="w ru">{word}</span></div>
        <p className="loading">Consultando dicionário…</p>
      </>
    )

  const mainEntry = r.entries.find((e) => e.lemma === mainLemma) ?? r.entries[0]
  const head = r.stressed ?? word
  const lemmaStressed = mainEntry && mainEntry.lemma === mainLemma ? mainEntry.stressed : (a0?.stressed ?? mainLemma)
  const showLemma = !!a0 && key(lemmaStressed) !== key(head)
  // pronúncia da forma clicada: a do Wiktionary quando ela é o próprio verbete (com a mesma tônica), senão a gerada
  const headIpa =
    (mainEntry?.ipa && mainEntry.stressed.toLowerCase() === head.toLowerCase() ? mainEntry.ipa : null) ?? r.ipa
  const pos = mainEntry ? POS_PT[mainEntry.pos] ?? mainEntry.pos : null
  const [g0, ...gRest] = a0?.grammar ?? []
  const chips = [...(g0?.some((g) => /particípio|gerúndio/.test(g)) ? [] : pos ? [pos] : []), ...(g0 ?? [])]
  const otherLemmas = [...new Set(r.analyses.slice(1).map((a) => a.stressed).filter((l) => key(l) !== mainLemma))]
  const meaningPt = mainEntry ? shortMeaning(mainEntry) : (fallback ?? '')

  const before = sentence.text.slice(0, sentence.wl)
  const mid = sentence.text.slice(sentence.wl, sentence.wr)
  const after = sentence.text.slice(sentence.wr)

  const onSave = async () => {
    const pt = getMine(useStore.getState().data, 'sentence', sentence.text) ?? (await tr.run())
    const res = saveWord({
      lemma: mainLemma,
      form: word,
      stressed: mainEntry?.stressed ?? r.stressed,
      meaning: wordMine ?? meaningPt,
      sentence: sentence.text,
      sentencePt: pt,
      bookId,
      page,
    })
    toast(res.duplicate ? 'Essa palavra já estava salva' : 'Palavra salva ★ — já virou flashcard 🃏')
  }

  return (
    <>
      <div className="headword">
        <span className="w ru">{head}</span>
        {headIpa && <span className="ipa">{headIpa}</span>}
        <SayBtn text={word} title="Ouvir esta forma" />
      </div>
      {showLemma && (
        <div className="lemma-line">
          forma de dicionário: <span className="ru">{lemmaStressed}</span>
          <SayBtn text={lemmaStressed} />
        </div>
      )}
      {chips.length > 0 && (
        <div className="chips">
          {chips.map((g, i) => (
            <span key={i} className={`chip ${i === 0 && pos ? 'pos' : ''}`}>{g}</span>
          ))}
        </div>
      )}
      {gRest.length > 0 && <div className="alt">ou também: {gRest.map((g) => g.join(' ')).join(' · ')}</div>}
      {otherLemmas.length > 0 && (
        <div className="alt">pode vir também de: <span className="ru">{otherLemmas.join(', ')}</span></div>
      )}
      <div id="wordMine">
        <MineEditor kind="word" k={mainLemma} original={lemmaStressed} mine={wordMine} machine={null} addLabel="✏️ Anotar minha tradução desta palavra" />
      </div>

      <div className="section">
        <h3>Significado</h3>
        {r.entries.length ? (
          r.entries.map((e, i) => (
            <div className="entry" key={i}>
              <div className="eh">
                <span className="ru">{e.stressed}</span>
                <small>{POS_PT[e.pos] ?? e.pos}</small>
                {e.ipa && <span className="ipa">{e.ipa}</span>}
                {e.audio && (
                  <button
                    className="icon"
                    title="Gravação de falante nativo (Wikimedia Commons, precisa de internet)"
                    onClick={() => void playUrl(e.audio!).catch((x: Error) => toast(x.message))}
                  >
                    🎙
                  </button>
                )}
              </div>
              <ol className="senses">
                {e.senses.map((s, j) => (
                  <li key={j}>
                    {s.pt ? (
                      <>
                        {s.pt}
                        <span className="en">{s.en}</span>
                      </>
                    ) : (
                      s.en
                    )}
                  </li>
                ))}
              </ol>
            </div>
          ))
        ) : (
          <>
            <p>{fallback ?? (engine() ? '…' : '—')}</p>
            <p className="note">Palavra não encontrada no dicionário; tradução automática.</p>
          </>
        )}
      </div>

      <div className="section">
        <h3>Frase · página {page}</h3>
        <div className="sentence ru">
          {before}
          <mark>{mid}</mark>
          {after}
        </div>
        <div className="row">
          <button onClick={() => void tr.run()}>Traduzir frase</button>
          <SayBtn text={sentence.text} label="🔊 Ouvir frase" title="Ouvir a frase" />
          <button onClick={() => void onSave()}>★ Salvar</button>
        </div>
        <Translated text={sentence.text} tr={tr} />
      </div>
      <p className="note">Definições: Wiktionary, traduzidas para o português offline (Argos). Frases: {engineName(engine())}.</p>
    </>
  )
}

export const SelectionPanel = ({ text, page }: { text: string; page: number }) => {
  const tr = useTranslation(text, true)
  return (
    <>
      <div className="section" style={{ border: 0, margin: 0, padding: 0 }}>
        <h3>Trecho selecionado · página {page}</h3>
        <div className="sentence ru">{text}</div>
        <div className="row">
          <SayBtn text={text} label="🔊 Ouvir" title="Ouvir o trecho" />
        </div>
        <Translated text={text} tr={tr} />
      </div>
      <p className="note">
        Tradução automática ({engineName(engine())}). Se encontrar algo melhor, corrija com ✏️: fica salvo para a próxima vez.
      </p>
    </>
  )
}

