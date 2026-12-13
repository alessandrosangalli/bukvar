/**
 * Voz em russo. Android: o sintetizador do sistema (Google, offline depois de instalada a voz russa).
 * Navegador: Web Speech API. A gravação de falante nativo (Wikimedia) toca direto da internet.
 */
import { isNative } from '../platform'
import { plain } from '../lib/text'

export type Voice = { id: string; name: string }

const prefs = {
  get voice() {
    return localStorage.getItem('leitor.voice') ?? ''
  },
  get slow() {
    return localStorage.getItem('leitor.slow') === '1'
  },
}
export const setVoice = (id: string) => localStorage.setItem('leitor.voice', id)
export const setSlow = (v: boolean) => localStorage.setItem('leitor.slow', v ? '1' : '0')
export const getSlow = () => prefs.slow
export const getVoice = () => prefs.voice

let audio: HTMLAudioElement | null = null
const stopAll = () => {
  audio?.pause()
  audio = null
  if (!isNative && 'speechSynthesis' in window) speechSynthesis.cancel()
}

const webVoices = (): SpeechSynthesisVoice[] =>
  'speechSynthesis' in window ? speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith('ru')) : []

export const listVoices = async (): Promise<Voice[]> => {
  if (isNative) {
    const { TextToSpeech } = await import('@capacitor-community/text-to-speech')
    const { voices } = await TextToSpeech.getSupportedVoices()
    return voices
      .map((v, i) => ({ v, i }))
      .filter(({ v }) => v.lang.toLowerCase().startsWith('ru'))
      .map(({ v, i }) => ({ id: String(i), name: v.name.replace(/^ru-ru-x-/i, '').replace(/-(local|network)$/i, ' ($1)') }))
  }
  if (!('speechSynthesis' in window)) return []
  if (!speechSynthesis.getVoices().length)
    await new Promise<void>((r) => {
      speechSynthesis.addEventListener('voiceschanged', () => r(), { once: true })
      setTimeout(r, 1500)
    })
  return webVoices().map((v) => ({ id: v.voiceURI, name: v.name }))
}

/** Fala um texto em russo (sem os acentos tônicos, que confundem alguns sintetizadores). */
export const say = async (text: string) => {
  text = plain(text).replace(/¬\s*/g, '').trim()
  if (!text) return
  stopAll()
  const rate = prefs.slow ? 0.65 : 0.95
  if (isNative) {
    const { TextToSpeech } = await import('@capacitor-community/text-to-speech')
    await TextToSpeech.stop().catch(() => {})
    const v = prefs.voice ? Number(prefs.voice) : undefined
    try {
      await TextToSpeech.speak({ text, lang: 'ru-RU', rate, ...(v !== undefined && !Number.isNaN(v) ? { voice: v } : {}) })
    } catch {
      throw new Error('Sem voz russa no celular. Instale em Ajustes → Idiomas → Conversão de texto em voz.')
    }
    return
  }
  if (!('speechSynthesis' in window)) throw new Error('Este navegador não fala.')
  const u = new SpeechSynthesisUtterance(text)
  u.lang = 'ru-RU'
  u.rate = rate
  const voice = webVoices().find((v) => v.voiceURI === prefs.voice) ?? webVoices()[0]
  if (voice) u.voice = voice
  else throw new Error('Nenhuma voz russa neste navegador.')
  speechSynthesis.speak(u)
}

/** Toca uma gravação (Wikimedia Commons). */
export const playUrl = async (url: string) => {
  stopAll()
  audio = new Audio(url)
  try {
    await audio.play()
  } catch {
    throw new Error('Não foi possível tocar a gravação (precisa de internet).')
  }
}
