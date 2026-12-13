# Formato dos dados

Tudo o que o app guarda é um único JSON, `leitor-russo.json`, na pasta **Leitor de russo** do Google Drive
(e no IndexedDB de cada aparelho). Os PDFs ficam na mesma pasta. O formato foi pensado para ser lido e
escrito também fora do app, por exemplo por um plugin do KOReader.

```jsonc
{
  "v": 1,
  "app": "leitor-russo",
  "updatedAt": 1797174767004,            // ms desde 1970
  "books":   { "<id>": Book },
  "words":   { "<id>": Word },           // cada palavra salva é um flashcard
  "mine":    { "word:<chave>" | "sentence:<frase normalizada>": Mine },
  "reviews": { "<id>": Review },         // histórico de respostas (para desfazer e contar o dia)
  "settings": { "newLimit": 20, "updated": 0 }
}
```

Todo registro tem `updated` (ms). Para apagar, o registro fica com `"deleted": true` por 120 dias.

| Registro | Campos |
|---|---|
| Book | `id`, `title`, `driveId` (PDF no Drive), `size`, `page`, `zoom`, `added` |
| Word | `id`, `lemma`, `form` (como estava no texto), `stressed`, `meaning`, `sentence`, `sentencePt`, `bookId`, `page`, `created`, `srs` |
| srs | `state` (`new` · `learning` · `relearning` · `review`), `due` (ms), `ivl` (dias), `ease`, `step`, `reps`, `lapses` |
| Review | `id`, `wordId`, `ts`, `grade` (1–4), `wasNew`, `before` (o `srs` anterior) |
| Mine | `kind` (`word` · `sentence`), `key`, `text`, `original` |

**Chave** de uma palavra: minúsculas, sem acento tônico (U+0301, U+0300), `ё` → `е`. Frase: a mesma coisa com os espaços colapsados.

## Sincronização

Cada aparelho lê o arquivo, mescla registro a registro (vence o `updated` maior; empate fica com o local) e grava
de volta se algo mudou. Ver `src/lib/merge.ts`. Um cliente novo só precisa seguir essa regra para conviver com os outros.

## Agendador (flashcards)

`src/lib/srs.ts`, estilo Anki (SM-2): passos de 1 e 10 min, reaprendizado de 10 min, intervalos em dias
multiplicados pela facilidade, dia de estudo virando às 4h. Os testes (`srs.test.ts`) comparam com o servidor Python antigo.

## Dicionário

`tools/build_dict_app.py` gera `dict-out/leitor-dict.sqlite`:

```sql
entries(key, stressed, pos, ipa, audio, senses)  -- senses: JSON [[inglês, português|null], ...]
forms(key, lemma_key, rank, stressed, tags)      -- rank 0 = análise mais provável; tags: JSON ["genitive,singular", ...]
```

Buscar uma palavra: `forms WHERE key = chave ORDER BY rank` dá os lemas, a tônica e a gramática; depois
`entries WHERE key = lemma_key` dá os significados. O app usa o mesmo conteúdo em pedaços JSON (`dict-out/web`).

## KOReader (plano)

Um plugin em Lua (`leitor-russo.koplugin`) poderia:

1. Abrir `leitor-dict.sqlite` com `lua-ljsqlite3` (já vem no KOReader) e responder ao toque numa palavra
   (`onWordLookup` / um `DictQuickLookup` próprio) com tônica, gramática e significado.
2. Salvar a palavra com a frase em volta num `leitor-russo.json` local, no formato acima.
3. Sincronizar esse arquivo com o Drive usando a mesma mescla, ou trocá-lo por um arquivo na nuvem que o KOReader
   já sincronize (WebDAV/Dropbox), deixando a mescla para o app.
4. Revisar os flashcards no próprio Kindle, com `srs.ts` portado para Lua (são umas 80 linhas, sem dependências).
