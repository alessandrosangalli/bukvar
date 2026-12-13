// Copia para public/ o que o PDF.js precisa (cmaps, fontes padrão) e, se existir, o dicionário
// gerado por tools/build_dict_app.py (dict-out/web → public/dict).
import { cpSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pdfjs = join(root, 'node_modules/pdfjs-dist')
mkdirSync(join(root, 'public/pdfjs'), { recursive: true })
for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) cpSync(join(pdfjs, d), join(root, 'public/pdfjs', d), { recursive: true })

const dict = join(root, 'dict-out/web')
if (existsSync(dict)) cpSync(dict, join(root, 'public/dict'), { recursive: true })
if (!existsSync(join(root, 'public/dict/meta.json')))
  console.warn('⚠ public/dict está vazio: rode tools/build_dict_app.py ou baixe o dicionário (scripts/fetch-dict.sh)')
