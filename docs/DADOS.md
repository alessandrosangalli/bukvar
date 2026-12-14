# Formato dos dados

Tudo o que o app guarda é um único JSON, `bukvar.json`, na pasta **Bukvar** do Google Drive
(e no IndexedDB de cada aparelho). Os PDFs ficam na mesma pasta. O formato foi pensado para ser lido e
escrito também fora do app, por exemplo por um plugin do KOReader.

```jsonc
{
  "v": 1,
  "app": "bukvar",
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
| Word | `id`, `kind` (ausente = palavra; `"sentence"` = cartão de frase: `lemma` e `sentence` são a frase, a tradução vai em `sentencePt`), `lemma`, `form` (como estava no texto), `stressed`, `meaning`, `sentence`, `sentencePt`, `bookId`, `page`, `created`, `srs` |
| srs | `state` (`new` · `learning` · `relearning` · `review`), `due` (ms), `ivl` (dias), `step`, `reps`, `lapses`, `s` (estabilidade, dias), `d` (dificuldade, 1–10), `last` (ms da última resposta); `ease` só em cartões de antes do FSRS |
| Review | `id`, `wordId`, `ts`, `grade` (1–4), `wasNew`, `before` (o `srs` anterior) |
| Settings | `newLimit` (novas por dia), `retention` (retenção desejada, 0,8–0,97; padrão 0,9) |
| Mine | `kind` (`word` · `sentence`), `key`, `text`, `original` |

**Chave** de uma palavra: minúsculas, sem acento tônico (U+0301, U+0300), `ё` → `е`. Frase: a mesma coisa com os espaços colapsados.

## Sincronização

Cada aparelho lê o arquivo, mescla registro a registro (vence o `updated` maior; empate fica com o local) e grava
de volta se algo mudou. Ver `src/lib/merge.ts`. Um cliente novo só precisa seguir essa regra para conviver com os outros.

## Agendador (flashcards)

`src/lib/srs.ts`, FSRS-6 com os parâmetros padrão (o agendador do Anki desde a 23.10), seguindo o py-fsrs:
cada cartão tem estabilidade `s` e dificuldade `d`, e volta quando a chance de lembrar cai à retenção desejada.
Passos de 1 e 10 min, reaprendizado de 10 min, fuzz do py-fsrs, Difícil < Bom < Fácil como no Anki, dia de estudo virando às 4h.
Os testes (`srs.test.ts`) comparam a memória e os intervalos com casos gerados a partir das fórmulas do py-fsrs.

Cartões de antes do FSRS (sem `s`) ganham memória na primeira resposta (`withMemory` em `src/lib/queue.ts`):
ela é refeita pelo histórico de `Review` desde a última vez que o cartão estava novo; sem histórico,
`s` ≈ intervalo e `d` vem da facilidade. As datas já marcadas não mudam.

## Dicionário

`tools/build_dict_app.py` gera `dict-out/bukvar-dict.sqlite`:

```sql
entries(key, stressed, pos, ipa, audio, senses)  -- senses: JSON [[inglês, português|null], ...]
forms(key, lemma_key, rank, stressed, tags, ipa) -- rank 0 = análise mais provável; tags: JSON ["genitive,singular", ...]
                                                 -- ipa (desde a v2): pronúncia da forma, de tools/ru_ipa.py
```

Buscar uma palavra: `forms WHERE key = chave ORDER BY rank` dá os lemas, a tônica e a gramática; depois
`entries WHERE key = lemma_key` dá os significados. O app usa o mesmo conteúdo em pedaços JSON (`dict-out/web`).

## KOReader (plano)

Estudo completo e etapas em `docs/KOREADER.md`; o plugin tem repositório próprio, [bukvar.koplugin](https://github.com/alessandrosangalli/bukvar.koplugin), onde o agendador e a mescla já estão portados.

Um plugin em Lua (`bukvar.koplugin`) poderia:

1. Abrir `bukvar-dict.sqlite` com `lua-ljsqlite3` (já vem no KOReader) e responder ao toque numa palavra
   (`onWordLookup` / um `DictQuickLookup` próprio) com tônica, gramática e significado.
2. Salvar a palavra com a frase em volta num `bukvar.json` local, no formato acima.
3. Sincronizar esse arquivo com o Drive usando a mesma mescla, ou trocá-lo por um arquivo na nuvem que o KOReader
   já sincronize (WebDAV/Dropbox), deixando a mescla para o app.
4. Revisar os flashcards no próprio Kindle, com `srs.ts` portado para Lua (umas 150 linhas, sem dependências).
