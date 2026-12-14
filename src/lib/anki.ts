/** CSV para importar no Anki: frente = palavra + frase; verso = significado + tradução. */
import type { AppData } from './schema'
import { mineKey } from './schema'
import { key, normSentence } from './text'

const cell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)

export const ankiCsv = (d: AppData) => {
  const mine = (kind: 'word' | 'sentence', k: string) => {
    const m = d.mine[mineKey(kind, k)]
    return m && !m.deleted ? m.text : null
  }
  return Object.values(d.words)
    .filter((w) => !w.deleted)
    .sort((a, b) => b.created - a.created)
    .map((w) => {
      const sentPtOf = mine('sentence', normSentence(w.sentence ?? '')) ?? w.sentencePt ?? ''
      if (w.kind === 'sentence') return `${cell(w.sentence ?? w.lemma)},${cell(sentPtOf)}`
      const front = `<b>${w.stressed || w.lemma}</b><br>${w.sentence ?? ''}`
      const meaning = mine('word', key(w.lemma)) ?? w.meaning ?? ''
      const sentPt = sentPtOf
      const back = `${meaning}<br><i>${sentPt}</i><br>(${w.form})`
      return `${cell(front)},${cell(back)}`
    })
    .join('\r\n')
}
