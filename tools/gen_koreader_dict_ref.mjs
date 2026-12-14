// Casos de referência da busca no dicionário para o plugin do KOReader (github.com/alessandrosangalli/bukvar.koplugin).
//
// Roda a busca do app (src/lib/dict.ts, sobre os pedaços de dict-out/web) para umas 500 palavras e grava:
//   <pasta>/dict_ref.json        palavra → resultado da busca e o que o painel mostra (como o WordPanel)
//   <pasta>/mini-dict.sqlite     só as linhas de dict-out/leitor-dict.sqlite que essas buscas usam
// O plugin busca no SQLite; o teste de lá compara com estes casos.
//
//   node --experimental-strip-types --experimental-sqlite --no-warnings tools/gen_koreader_dict_ref.mjs ../bukvar.koplugin/spec
//
// Os pedaços (dict-out/web) e o SQLite precisam ser da mesma geração do dicionário (tools/build_dict_app.py).
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const outDir = process.argv[2]
if (!outDir) throw new Error('diga a pasta de saída (ex.: ../bukvar.koplugin/spec)')
const root = resolve(import.meta.dirname, '..')
// o dicionário com IPA (tools/add_ipa.py → dict-out/v2) quando existir; senão o montado por build_dict_app.py
const v2 = existsSync(join(root, 'dict-out/v2/web/meta.json'))
const web = join(root, v2 ? 'dict-out/v2/web' : 'dict-out/web')
const dbPath = (v2
  ? [join(root, 'dict-out/v2/bukvar-dict.sqlite')]
  : [join(root, 'dict-out/leitor-dict.sqlite'), join(root, 'dict-out/bukvar-dict.sqlite')]
).find(existsSync)
if (!dbPath || !existsSync(join(web, 'meta.json'))) throw new Error('faltam dict-out/web e dict-out/*-dict.sqlite')

// dict.ts usa import.meta.env (Vite) e importa './text' sem extensão: roda uma cópia ajustada
const tmp = join(tmpdir(), `bukvar-dict-ref-${process.pid}`)
mkdirSync(tmp, { recursive: true })
writeFileSync(join(tmp, 'text.ts'), readFileSync(join(root, 'src/lib/text.ts'), 'utf8'))
writeFileSync(join(tmp, 'sentence.ts'), readFileSync(join(root, 'src/lib/sentence.ts'), 'utf8'))
writeFileSync(
  join(tmp, 'dict.ts'),
  readFileSync(join(root, 'src/lib/dict.ts'), 'utf8')
    .replace("from './text'", "from './text.ts'")
    .replace('${import.meta.env.BASE_URL}dict/', 'file:///dict/'),
)
globalThis.fetch = async (url) => {
  const p = join(web, String(url).replace('file:///dict/', ''))
  if (!existsSync(p)) return { ok: false, status: 404 }
  const body = readFileSync(p, 'utf8')
  return { ok: true, status: 200, json: async () => JSON.parse(body) }
}
const dict = await import(join(tmp, 'dict.ts'))
const { key } = await import(join(tmp, 'text.ts'))
const { stressSentence } = await import(join(tmp, 'sentence.ts'))
rmSync(tmp, { recursive: true, force: true })

// ------------------------------------------------------------------ palavras
const src = new DatabaseSync(dbPath, { readOnly: true })
const words = [
  // flexões, homógrafos, particípios, formas curtas, ё, acento, maiúsculas, hífen, pontuação, fora do dicionário
  'книги', 'Книги', 'КНИГИ', 'кни́ги', 'книга', 'ещё', 'еще', 'Ещё', 'стали', 'стать', 'замка', 'замок', 'сказал',
  'говорю', 'сделанный', 'сделав', 'читая', 'красив', 'красива', 'лучше', 'людей', 'детьми', 'пошёл', 'шёл',
  'идёт', 'всё', 'все', 'кто-то', 'что-нибудь', '-то', '¬книги', 'книги-', 'по-русски', 'Москва', 'москвы',
  'Пушкина', 'фывапролд', 'hello', '', '  книги  ', 'е', 'а', 'и', 'не', 'был', 'была', 'было', 'были', 'это',
  'мой', 'моя', 'моё', 'моего', 'себя', 'собой', 'ней', 'нём', 'ими', 'своё', 'твоё', 'чьё', 'берёза', 'берёзы',
  'ёлка', 'Ёлки', 'зе́ркало', 'зеркала́', 'рука́', 'ру́ки', 'до́ма', 'дома́', 'мука', 'му́ка', 'мука́',
  // pronúncia: -ого, что, сч, -ться, consoante final, verbete com IPA do Wiktionary
  'красивого', 'его', 'что', 'счастливый', 'учиться', 'хлеб', 'сегодня', 'солнце', 'здравствуйте', 'интернет',
]
// amostra determinística das formas e dos verbetes
for (const { key: k } of src.prepare('SELECT DISTINCT key FROM forms WHERE rowid % 4001 = 7 ORDER BY key').all())
  words.push(k)
for (const { stressed } of src.prepare('SELECT stressed FROM entries WHERE rowid % 263 = 11 ORDER BY rowid').all())
  words.push(stressed)

// ------------------------------------------------------------- o que o painel mostra (WordPanel.tsx)
const view = (word, r) => {
  const a0 = r.analyses[0]
  const mainLemma = a0?.lemma ?? key(word)
  const mainEntry = r.entries.find((e) => e.lemma === mainLemma) ?? r.entries[0]
  const head = r.stressed ?? word
  const lemmaStressed = mainEntry && mainEntry.lemma === mainLemma ? mainEntry.stressed : (a0?.stressed ?? mainLemma)
  const showLemma = !!a0 && key(lemmaStressed) !== key(head)
  const headIpa =
    (mainEntry?.ipa && mainEntry.stressed.toLowerCase() === head.toLowerCase() ? mainEntry.ipa : null) ?? r.ipa
  const pos = mainEntry ? dict.POS_PT[mainEntry.pos] ?? mainEntry.pos : null
  const [g0, ...gRest] = a0?.grammar ?? []
  const chips = [...(g0?.some((g) => /particípio|gerúndio/.test(g)) ? [] : pos ? [pos] : []), ...(g0 ?? [])]
  const otherLemmas = [...new Set(r.analyses.slice(1).map((a) => a.stressed).filter((l) => key(l) !== mainLemma))]
  return {
    mainLemma, head, headIpa, lemmaStressed, showLemma, chips,
    alsoGrammar: gRest.map((g) => g.join(' ')),
    otherLemmas,
    meaning: mainEntry ? dict.shortMeaning(mainEntry) : '',
  }
}

const cases = []
const formKeys = new Set()
const entryKeys = new Set()
for (const w of words) {
  const r = await dict.lookup(w)
  cases.push({ input: w, lookup: r, view: view(w, r) })
  formKeys.add(key(r.word))
  entryKeys.add(key(r.word))
  for (const a of r.analyses) entryKeys.add(a.lemma)
}

// ------------------------------------------------------------- frases (cartões de frase: tônica e IPA)
const sentences = [
  'Мы стали читать книги о старом замке.',
  'Она сказала, что ещё не видела Москвы.',
  'Кто-то сказал по-русски: «Здравствуйте!»',
  'КНИГИ, книги и hello 123 фывапролд.',
  'Сегодня солнце, и мне хочется учиться.',
  'Основы методики обучения и тренировки боксёров',
  'Он шёл домой — а всё было тихо…',
]
const sentenceCases = []
for (const s of sentences) {
  const used = []
  const look = async (w) => {
    const r = await dict.lookup(w)
    used.push(r)
    return r
  }
  sentenceCases.push({ input: s, ...(await stressSentence(s, look)) })
  for (const r of used) {
    formKeys.add(key(r.word))
    entryKeys.add(key(r.word))
    for (const a of r.analyses) entryKeys.add(a.lemma)
  }
}

// ------------------------------------------------------------- mini SQLite
mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, 'dict_ref.json'), JSON.stringify({ source: dbPath.split('/').pop(), cases, sentences: sentenceCases }))
const mini = join(outDir, 'mini-dict.sqlite')
rmSync(mini, { force: true })
const out = new DatabaseSync(mini)
out.exec(`
  CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT);
  CREATE TABLE entries (key TEXT, stressed TEXT, pos TEXT, ipa TEXT, audio TEXT, senses TEXT);
  CREATE TABLE forms (key TEXT, lemma_key TEXT, rank INTEGER, stressed TEXT, tags TEXT, ipa TEXT);
`)
const ins = (table, n) => out.prepare(`INSERT INTO ${table} VALUES (${Array(n).fill('?').join(',')})`)
const insMeta = ins('meta', 2), insE = ins('entries', 6), insF = ins('forms', 6)
for (const m of src.prepare('SELECT k, v FROM meta').all()) insMeta.run(m.k, m.v)
const getF = src.prepare('SELECT key, lemma_key, rank, stressed, tags, ipa FROM forms WHERE key = ? ORDER BY rank')
const getE = src.prepare('SELECT key, stressed, pos, ipa, audio, senses FROM entries WHERE key = ? ORDER BY rowid')
out.exec('BEGIN')
for (const k of [...formKeys].sort())
  for (const f of getF.all(k)) insF.run(f.key, f.lemma_key, f.rank, f.stressed, f.tags, f.ipa ?? null)
for (const k of [...entryKeys].sort())
  for (const e of getE.all(k)) insE.run(e.key, e.stressed, e.pos, e.ipa, e.audio, e.senses)
out.exec('COMMIT; CREATE INDEX ix_e ON entries(key); CREATE INDEX ix_f ON forms(key); VACUUM;')
out.close()
console.log(`${cases.length} casos → ${join(outDir, 'dict_ref.json')}; mini-dict.sqlite com ${formKeys.size} formas`)
