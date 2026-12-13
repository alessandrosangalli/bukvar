/**
 * Tradução automática russo → português de frases e trechos, no próprio aparelho:
 * - Android: Google ML Kit (offline; baixa os modelos de russo e português uma vez, ~30 MB cada).
 * - Navegador: a API de tradução embutida do Chrome (Translator), também local.
 * As traduções ficam guardadas no aparelho: da segunda vez são instantâneas.
 */
import { splitSentences } from '../lib/pdfText'
import { isNative } from '../platform'
import { idbGet, idbSet } from '../storage/idb'

export type Engine = 'mlkit' | 'chrome' | null

type ChromeTranslator = { translate(text: string): Promise<string> }
type ChromeTranslatorApi = {
  availability(o: { sourceLanguage: string; targetLanguage: string }): Promise<string>
  create(o: {
    sourceLanguage: string
    targetLanguage: string
    monitor?: (m: EventTarget) => void
  }): Promise<ChromeTranslator>
}
const chromeApi = () => (globalThis as { Translator?: ChromeTranslatorApi }).Translator

export const engineName = (e: Engine) =>
  e === 'mlkit' ? 'Google ML Kit, no celular' : e === 'chrome' ? 'tradutor do Chrome, no computador' : 'indisponível'

/** Qual motor este aparelho tem. */
export const engine = (): Engine => (isNative ? 'mlkit' : chromeApi() ? 'chrome' : null)

let mlkitReady: Promise<void> | null = null
const mlkit = async () => {
  const { Translation, Language } = await import('@capacitor-mlkit/translation')
  mlkitReady ??= (async () => {
    const { languages } = await Translation.getDownloadedModels()
    for (const l of [Language.Russian, Language.Portuguese])
      if (!languages.includes(l)) await Translation.downloadModel({ language: l })
  })().catch((e) => {
    mlkitReady = null
    throw new Error('Não foi possível baixar o tradutor (precisa de internet na primeira vez).', { cause: e })
  })
  await mlkitReady
  return (text: string) =>
    Translation.translate({ text, sourceLanguage: Language.Russian, targetLanguage: Language.Portuguese }).then((r) => r.text)
}

let chrome: Promise<ChromeTranslator> | null = null
const chromeTranslator = () => {
  const api = chromeApi()
  if (!api) return Promise.reject(new Error('Este navegador não tem tradutor embutido. Use o Chrome 138 ou mais novo.'))
  chrome ??= (async () => {
    const opts = { sourceLanguage: 'ru', targetLanguage: 'pt' }
    const avail = await withTimeout(api.availability(opts), 8000, 'O tradutor do navegador não respondeu. Use o Chrome 138 ou mais novo.')
    if (avail === 'unavailable') throw new Error('O Chrome não traduz russo → português neste computador.')
    // na primeira vez o Chrome baixa o modelo de idioma
    return withTimeout(api.create(opts), 180_000, 'O Chrome não terminou de baixar o tradutor. Tente de novo.')
  })().catch((e) => {
    chrome = null
    throw e
  })
  return chrome
}

const withTimeout = <T>(p: Promise<T>, ms: number, msg: string) =>
  Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(msg)), ms))])

const memory = new Map<string, string>()

const translateOne = async (text: string, fn: (t: string) => Promise<string>) => {
  const k = `ru|pt|${text}`
  const hit = memory.get(k) ?? (await idbGet<string>('mt', k).catch(() => undefined))
  if (hit !== undefined) {
    memory.set(k, hit)
    return hit
  }
  const out = (await withTimeout(fn(text), 60_000, 'A tradução demorou demais.')).trim()
  memory.set(k, out)
  void idbSet('mt', k, out).catch(() => {})
  return out
}

/** Traduz um trecho, frase por frase. Lança erro com mensagem em português se não houver motor. */
export const translate = async (text: string): Promise<string> => {
  text = text.replace(/\s+/g, ' ').trim()
  if (!text) return ''
  const fn = isNative ? await mlkit() : await chromeTranslator().then((t) => (s: string) => t.translate(s))
  const parts = await Promise.all(splitSentences(text).map((p) => translateOne(p, fn)))
  return parts.join(' ')
}

/** Link para conferir no Google Tradutor (precisa de internet). */
export const googleTranslateUrl = (text: string) =>
  `https://translate.google.com/?sl=ru&tl=pt&op=translate&text=${encodeURIComponent(text)}`
