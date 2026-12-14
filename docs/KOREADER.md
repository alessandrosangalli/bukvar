# Bukvar no KOReader (e no Kindle)

Estudo de viabilidade e plano. Resumo: **dá para fazer, e sem nada pesado no aparelho.** O dicionário já é um
SQLite com as formas flexionadas pré-calculadas, o KOReader já traz SQLite, JSON, HTTPS e ganchos para o toque
numa palavra, e o agendador e a mescla já estão portados para Lua e testados contra o TypeScript
(repositório próprio: [bukvar.koplugin](https://github.com/alessandrosangalli/bukvar.koplugin)). O que é difícil de verdade é a **sincronização com o Drive** e a **tradução de frases
offline**; as duas têm saídas razoáveis (abaixo).

Pesquisa feita em dezembro de 2026, lendo o código do KOReader (`master`, commit `d53bb2e`) e a documentação
do Google e do Kindle Modding.

## 1. Como é um plugin do KOReader

Um plugin é uma pasta `nome.koplugin/` dentro de `koreader/plugins/` com dois arquivos obrigatórios:

- `_meta.lua`: devolve `{ name, fullname, description }` (aparece em *Ferramentas → Plugins*, onde dá para desligar).
- `main.lua`: devolve uma classe `WidgetContainer:extend{ name = "bukvar", is_doc_only = false }`. O KOReader cria
  uma instância para o leitor (`self.ui` é o `ReaderUI`, com `self.ui.document`, `self.ui.dictionary`,
  `self.ui.highlight`…) e outra para o gerenciador de arquivos (`is_doc_only = false` faz o plugin aparecer nos dois).
  Outros `.lua` da pasta são carregados com `require("nome")` (a pasta entra no `package.path`); por isso os nossos
  têm prefixo (`bukvar_srs`, `bukvar_merge`) para não colidir com módulos do KOReader.

Eventos chegam como métodos `on<Evento>` (ex.: `onWordLookedUp`, `onReaderReady`, `onCloseDocument`) e se
propagam pela árvore de widgets até alguém devolver `true`. Menus: `self.ui.menu:registerToMainMenu(self)` e um
`addToMainMenu(menu_items)` que acrescenta `menu_items.bukvar = { text, sorting_hint = "more_tools", sub_item_table = {…} }`.
Ações para gestos e atalhos: `Dispatcher:registerAction`.

Bibliotecas que já vêm no KOReader e que o plugin usa:

| Para quê | Módulo |
|---|---|
| SQLite (dicionário) | `require("lua-ljsqlite3/init")` (usado pelo vocabbuilder e pelo statistics) |
| JSON (`bukvar.json`) | `require("rapidjson")` (ou `require("json")`) |
| HTTP(S) (Drive) | `socket.http`, `ssl.https`, `ltn12`, `socketutil` (timeouts), `ui/network/manager` (liga o Wi-Fi) |
| Arquivos | `libs/libkoreader-lfs`, `datastorage` (`getDataDir()` = `/mnt/us/koreader` no Kindle) |
| Minúsculas UTF-8 (cirílico) | `ffi/utf8proc` (`Utf8Proc.lowercase`), `util` |
| Configurações | `luasettings` (`LuaSettings:open(DataStorage:getSettingsDir() .. "/bukvar.lua")`) |
| Telas | `ui/widget/*`: `InfoMessage`, `ConfirmBox`, `ButtonDialog`, `TextViewer`, `Menu`, `InputDialog`, e `DictQuickLookup` (o popup do dicionário) |

### Toque numa palavra: três ganchos possíveis

O fluxo do KOReader é `ReaderHighlight` (toque longo) → `ReaderDictionary:onLookupWord(word, …)` →
`stardictLookup` (dispara o evento `WordLookedUp`, chama o `sdcv` nos dicionários StarDict instalados) →
`showDict(word, results, boxes)` → `DictQuickLookup`. Há três pontos de entrada, e o plano usa os três:

1. **Suporte a idioma** (`LanguageSupport:registerPlugin(self)`, como o `japanese.koplugin`): o plugin implementa
   `onWordLookup({ text })` e devolve **formas de dicionário candidatas**; o KOReader procura essas formas além da
   palavra tocada. É exatamente a lematização: `книги` → `книга`, usando a tabela `forms` do nosso SQLite. Funciona
   com *qualquer* dicionário StarDict russo instalado, e o KOReader cai neste plugin mesmo quando o documento não
   declara idioma (PDFs quase nunca declaram). Também há `onWordSelection` para ajustar a seleção.
2. **Botão no popup** (`self.ui.dictionary:addToDictButtons{ id, text, callback(dict_popup) }`, como o vocabbuilder):
   um botão *Salvar no Bukvar* no popup do dicionário, que já sabe a palavra (`dict_popup.lookupword`).
3. **Resultado próprio**: chamar `self.ui.dictionary:showDict(word, results, boxes)` com resultados montados por nós
   (`{ dict = "Bukvar", word, definition, is_html = true }`). Assim a tônica, a gramática em português e os sentidos
   aparecem no popup padrão, com todos os botões dele. Para isso o plugin troca `self.ui.dictionary.stardictLookup`
   por uma versão que, para palavras cirílicas, consulta o SQLite primeiro e junta o resultado ao do `sdcv`
   (*monkeypatch* na instância, no `init`; é como os *user patches* do KOReader fazem, e o ponto frágil do plano:
   se a assinatura mudar numa versão futura, o plugin cai para os ganchos 1 e 2).

### Frase em volta

`self.ui.highlight:getSelectedWordContext(n)` devolve as `n` palavras antes e depois da seleção (o vocabbuilder
usa 15). Funciona em EPUB (crengine) **e em PDF/DjVu** (`PdfDocument:getSelectedWordContext`). Para EPUB há ainda
`document:extendXPointersToSentenceSegment(pos0, pos1)`, que estende a seleção até a frase. Em PDF cortamos o
contexto nas pontuações de fim de frase (`.!?…`) em Lua, como o app faz com o texto do pdf.js. Seleções de frase
(toque longo e arrastar) ganham um botão no menu de destaque com
`self.ui.highlight:addToHighlightDialog("12_bukvar", function(this) return { text, callback } end)`.

### Armazenamento

Tudo em `koreader/bukvar/` (no Kindle `/mnt/us/koreader/bukvar/`, visível por USB):

- `bukvar-dict.sqlite`: o mesmo arquivo de `tools/build_dict_app.py` (197 MB; 38 MB comprimido no Release
  `dicionario-v1`). O SQLite não carrega o arquivo na memória; uma busca indexada leva milissegundos mesmo num Kindle.
- `bukvar.json`: o formato de `docs/DADOS.md`, inteiro. O plugin lê com `rapidjson`, altera e grava num arquivo
  temporário + `os.rename` (atômico), para não corromper se a bateria acabar.
- `bukvar.lua` (em `settings/`): configurações do plugin e o token do Drive.

## 2. Limitações do Kindle

- **Jailbreak obrigatório.** O KOReader não roda num Kindle de fábrica. Situação em dez/2026, segundo o
  Kindle Modding: o jailbreak mais novo (Véra) cobre firmware acima de 5.17 e abaixo de 5.19.6; há outros
  (WinterBreak, AdBreak/NoseBleed, SpringBreak, Sanctuary) para versões mais antigas. **Para a série 5.20 não
  encontramos jailbreak público** (só uma fonte de terceiros afirma isso; vale conferir o modelo e a versão em
  *Configurações → Opções do dispositivo* antes de qualquer coisa). Um Kindle atualizado por OTA para 5.20 hoje
  não roda o plugin.
- **Como o KOReader é aberto.** Nos jailbreaks atuais ele é instalado e aberto pelo **KPM** (`;kpm install koreader`,
  depois um *scriptlet* na biblioteca); o KUAL/KUALA ficou para firmwares antigos e foi descontinuado a partir do
  5.19.4. Para o plugin não muda nada: ele mora em `koreader/plugins/`. O próprio KOReader se atualiza pelo menu.
- **Atualizações da Amazon desfazem o jailbreak.** Os guias mandam bloquear o OTA (o Véra bloqueia sozinho) e
  evitar conectar o Wi-Fi antes disso. Isso importa para a sincronização: o Wi-Fi fica ligado só quando o plugin
  pede, pelo `NetworkMgr`.
- **Tela e-ink.** Nada de animações; telas com poucos redesenhos, botões grandes, texto preto. Revisar flashcards é
  perfeito para e-ink (uma tela por cartão). Os widgets do KOReader já cuidam do refresh (`UIManager:setDirty`).
- **Sem som.** A maioria dos Kindles não tem saída de áudio utilizável pelo KOReader, e o KOReader não tem TTS no
  Kindle (só no Android, pelo sistema). Então nada de pronúncia em áudio: no lugar, **tônica e IPA** (as duas já estão
  no dicionário).
- **Teclado na tela** existe (o do KOReader), mas digitar é lento: tudo o que der deve ser toque.
- **Memória** de 256–512 MB: ler um `bukvar.json` de alguns MB com rapidjson é tranquilo; nada de carregar o
  dicionário inteiro.
- **Rede**: Wi-Fi 2,4 GHz, HTTPS funciona (o KOReader traz OpenSSL e certificados). Fora de casa, sem rede: tudo
  tem de funcionar offline e sincronizar depois.

## 3. Lematização no aparelho: cabe, e já está pronta

No app a lematização não roda no aparelho: o pymorphy roda uma vez em `tools/build_dict_app.py`, e o resultado está
na tabela `forms` (1,18 milhão de formas → lema, com `rank` pela probabilidade do pymorphy, a forma com tônica e as
etiquetas gramaticais). No Kindle é a mesma consulta que o `src/lib/dict.ts` faz nos pedaços JSON:

```sql
SELECT lemma_key, stressed, tags FROM forms WHERE key = ? ORDER BY rank;   -- lemas e gramática
SELECT stressed, pos, ipa, senses FROM entries WHERE key = ?;              -- significados
```

A chave é a de `src/lib/text.ts` (`key`): minúsculas, sem U+0301/U+0300, `ё` → `е`. Em Lua: `Utf8Proc.lowercase`
mais dois `gsub` (`"\204\129"`, `"\204\128"` e `"ё"`→`"е"`). As traduções das etiquetas para o português
(`TAGS_PT`, `POS_PT`, `tagsPt`, `tagSets` em `dict.ts`) são tabelas e funções curtas para portar.

Não dá (nem precisa) rodar o pymorphy no Kindle: é Python com dicionários próprios (DAWG) e não há Python no Kindle. Palavras que não
estão em `forms` (nomes raros, erros de OCR do PDF) caem nos dicionários StarDict instalados, como hoje.

**Atalho sem código (feito: etapa 0)**: `tools/build_stardict.py` converte o SQLite num dicionário **StarDict**
que o KOReader usa sem plugin nenhum (Kindle, Kobo, PocketBook). Cada forma flexionada tem um verbete curto com a
sua tônica, a gramática em português e o lema (com link); um arquivo de sinônimos (`.syn`) faz o verbete completo do
lema aparecer junto. A busca aceita a grafia do texto: sem acento, com acento tônico (livros didáticos; o KOReader
não tira o acento antes de buscar) e com `ё`. Ao tocar em `стали` aparecem `ста́ли` (passado plural de `стать`;
genitivo/dativo… de `сталь`), `сталь — aço` e `стать — ficar, começar…`.

```sh
python3 tools/build_stardict.py            # lê dict-out/bukvar-dict.sqlite(.gz); ~1 min, ~270 MB de RAM
# → stardict-out/bukvar-ru-pt.zip (36 MB): 1,1 milhão de verbetes, 2,5 milhões de sinônimos
```

Instalar: descompactar o zip em `koreader/data/dict/` (no Kindle, `/mnt/us/koreader/data/dict/bukvar-ru-pt/`) e
reiniciar o KOReader; o dicionário aparece em *Configurações do dicionário*. Verificado com o `sdcv` 0.5.5 (o motor
de dicionários do KOReader) e com um leitor próprio (ordem do índice, offsets, CRC e blocos do dictzip). Ainda não
foi aberto num Kindle. O script é independente: não muda nada do app nem do site (a saída fica em `stardict-out/`,
fora do git).

## 4. Tradução de frases

No app a frase é traduzida pelo ML Kit (Android) ou pelo tradutor do Chrome. No Kindle não existe tradutor offline,
e um modelo neural (Bergamot/Argos, 20–50 MB por par de idiomas, C++ compilado para ARM, centenas de MB de RAM ao
rodar) não é razoável num e-reader. Saídas, em ordem:

1. **Traduzir depois, no celular.** A palavra é salva com `sentence` e `sentencePt = null`. Quando o app recebe os
   dados (sincronização ou importação), traduz as frases pendentes com o ML Kit e grava `sentencePt`. Exige uma
   pequena mudança no app (uma passada "traduzir frases sem tradução" depois de mesclar); nada no formato.
2. **Online, quando houver Wi-Fi.** O KOReader já tem tradução pelo Google Translate no menu de destaque. O plugin
   pode oferecer *Traduzir agora* quando houver rede, e cair no item 1 sem rede.
3. **Suas traduções (`mine`).** O que o usuário já traduziu no app (palavras e frases em `mine`) vem junto no
   `bukvar.json`; o plugin mostra essas traduções primeiro, como o app.

Para palavras soltas o dicionário basta: os sentidos já têm português (`senses: [[inglês, português|null], …]`).

## 5. Sincronização com o Drive

O app guarda `bukvar.json` na pasta *Bukvar* do Drive com o escopo `drive.file` (o app só enxerga arquivos que ele
mesmo criou), marcando pasta e arquivo com `appProperties.app = "bukvar-app"`.

**OAuth num e-reader**: o fluxo do Google para *TVs e dispositivos de entrada limitada* resolve a parte difícil. O
Kindle pede um código (`POST https://oauth2.googleapis.com/device/code` com `client_id` e `scope`), mostra
"abra google.com/device no celular e digite ABCD-EFGH", e consulta `https://oauth2.googleapis.com/token` a cada
`interval` segundos até a pessoa autorizar. Vem um *refresh token*; daí em diante é só renová-lo, sem tela nenhuma.
Pela documentação do Google, os escopos permitidos nesse fluxo incluem **`drive.file` e `drive.appdata`**, e o
cliente é do tipo "TVs and Limited Input devices" (o `client_secret` vai no plugin; o Google assume que esses
apps não guardam segredo).

Pontos a verificar antes de escrever o código (cada um é um teste de 10 minutos com `curl`):

- **O mesmo projeto do Google Cloud.** O `drive.file` vale por projeto: o cliente do Kindle precisa ser criado no
  **mesmo projeto** do `VITE_GOOGLE_CLIENT_ID` do app, senão não enxerga o `bukvar.json` que o app criou. Testar:
  autorizar o cliente novo e listar `appProperties has { key='app' and value='bukvar-app' }`.
- **Validade do refresh token.** Projetos em modo *Testing* têm refresh tokens que expiram em 7 dias. Para o Kindle
  ficar logado, a tela de consentimento precisa estar *Em produção* (como `drive.file` não é escopo sensível, não
  deve exigir a verificação completa).
- **Concorrência.** A API v3 do Drive não tem `If-Match`; o app já faz ler → mesclar → gravar, e a mescla registro a
  registro (`bukvar_merge.lua`, igual à do app) torna inofensiva uma gravação concorrente rara: no pior caso uma
  das duas versões perde uma alteração que volta na próxima sincronização de quem a fez, porque o registro local
  continua com `updated` maior.

O ciclo no Kindle: ligar o Wi-Fi (`NetworkMgr:runWhenOnline`), achar o arquivo (id em cache), baixar
(`alt=media`), `merge(local, remoto)`, gravar local e, se mudou (`sameContent`), enviar
(`PATCH /upload/drive/v3/files/{id}?uploadType=media`). Ao abrir e ao fechar um livro e no menu.

**Alternativas consideradas:**

| Caminho | Trabalho | Contras |
|---|---|---|
| Drive pelo fluxo de dispositivo (recomendado) | ~250 linhas de Lua + criar um cliente OAuth | os dois pontos a verificar acima |
| Arquivo por USB (o app já exporta `bukvar-backup.json` e importa mesclando) | nenhum no app; ~20 linhas no plugin | manual; serve para o MVP |
| WebDAV/Dropbox do `cloudstorage.koplugin` (o `Cloud:sync` já faz baixar → mesclar → enviar com repetição em conflito, e o vocabbuilder usa) | pouco no plugin | o **app** teria de falar WebDAV/Dropbox também |
| Syncthing / pasta compartilhada | nenhum código | precisa de outro programa no Kindle e no celular; o app não lê pasta local na web |

Cuidados de formato, porque o app valida o arquivo com zod: **gravar só os campos documentados** (o zod descarta
campos desconhecidos, então qualquer extra do Kindle some na próxima gravação do app), usar `rapidjson.object()`
para mapas vazios (senão `"words": {}` vira `[]`) e gerar ids como o app (`uid()`: 12 hex aleatórios, de
`/dev/urandom`). Palavras salvas no Kindle vão com `bookId = null` até existir um jeito de casar o livro do KOReader
com o `Book` do app (título ou o `partial_md5` que o KOReader já calcula); não criar `Book` sem PDF no Drive, que o
app mostraria como livro sem arquivo.

## 6. Caminho incremental

Cada etapa é usável sozinha.

0. ~~**Dicionário StarDict**~~ **feito** (`tools/build_stardict.py`, seção 3): tônica, gramática e significado ao
   tocar, em qualquer KOReader, sem plugin. Falta testar num aparelho e decidir se vai para um Release.
1. **MVP do plugin: consulta.** Abrir `bukvar-dict.sqlite`, registrar o suporte ao russo (`onWordLookup` devolve os
   lemas) e mostrar o resultado próprio no popup (tônica da forma, gramática em português, sentidos PT/EN, IPA).
   Instalação: copiar `bukvar.koplugin/` para `koreader/plugins/` e o SQLite para `koreader/bukvar/`. *1–2 dias.*
2. **Salvar palavras.** Botão *Salvar no Bukvar* no popup (`addToDictButtons`) com a frase em volta; grava no
   `bukvar.json` local no formato do app (mesma regra de duplicata do `saveWord`: mesmo lema e mesmo livro).
   Botão *Frase para traduzir depois* no menu de destaque. Troca de arquivo por USB com o backup do app.
   No app: traduzir `sentencePt` pendentes depois de importar ou sincronizar. *2 dias.*
3. **Revisão no Kindle.** Fila (`src/lib/queue.ts`: `counts`, `nextCard`, `withMemory`, ~60 linhas) e uma tela por
   cartão com os quatro botões e o tempo de cada um (`preview`). O agendador já está pronto (`bukvar_srs.lua`).
   Grava `Review` como o app, para o desfazer e a contagem do dia baterem. *2–3 dias.*
4. **Drive.** Fluxo de dispositivo, cache do id do arquivo, sincronizar ao abrir e fechar livros e pelo menu.
   *2–3 dias, depois dos dois testes do item 5.*
5. Depois: casar livros com o app (progresso de leitura), suas traduções (`mine`) editáveis no Kindle, ações no
   Dispatcher (gesto para "revisar agora"), empacotar o plugin num Release.

## 7. Onde está o plugin

O plugin tem repositório próprio, como é o costume dos plugins do KOReader:
[alessandrosangalli/bukvar.koplugin](https://github.com/alessandrosangalli/bukvar.koplugin). Lá estão o esqueleto
(`main.lua`, ainda **não testado num KOReader**), o agendador (`bukvar_srs.lua`, port completo de `src/lib/srs.ts`), a
mescla (`bukvar_merge.lua`, port de `src/lib/merge.ts`) e os testes, que rodam no CI e antes de cada Release
(tag `vX.Y.Z` → `bukvar.koplugin.zip`).

Ficam aqui, no repositório do app, as peças que dependem dele:

- `docs/DADOS.md`: o contrato entre os dois (formato do `bukvar.json` e regra da mescla);
- `tools/build_stardict.py`: o dicionário StarDict (etapa 0), gerado do mesmo SQLite;
- `tools/gen_koreader_ref.mjs`: gera os casos de referência do agendador a partir de `srs.ts`. **Quando o agendador
  mudar**, rodar e copiar para o plugin (os testes de lá acusam se o port em Lua ficar para trás):

```sh
for tz in America/Sao_Paulo Europe/Berlin; do
  TZ=$tz node --experimental-strip-types --no-warnings tools/gen_koreader_ref.mjs ../bukvar.koplugin/spec
done
cp src/lib/__fixtures__/fsrs_ref.json ../bukvar.koplugin/spec/
```

## Referências

- KOReader: [repositório](https://github.com/koreader/koreader), [documentação dos módulos](https://koreader.rocks/doc/),
  plugins lidos: `hello.koplugin` (modelo mínimo), `vocabbuilder.koplugin` (botão no popup, contexto, `Cloud:sync`),
  `japanese.koplugin` (suporte a idioma/deinflexão), `cloudstorage.koplugin` (WebDAV/Dropbox/FTP), `kosync.koplugin`;
  `frontend/apps/reader/modules/readerdictionary.lua` e `readerhighlight.lua`.
- Kindle: [Kindle Modding: jailbreak](https://kindlemodding.org/jailbreaking/),
  [Véra](https://kindlemodding.org/jailbreaking/Vera/),
  [bloquear atualizações](https://kindlemodding.org/jailbreaking/prevent-auto-update/),
  [KOReader no Kindle (wiki)](https://github.com/koreader/koreader/wiki/Installation-on-Kindle-devices),
  [ReaderTweaks, KOReader no Kindle em 2026](https://readertweaks.com/guides/koreader-on-kindle-2026/) (terceiros).
- Google: [OAuth para TVs e dispositivos de entrada limitada](https://developers.google.com/identity/protocols/oauth2/limited-input-device)
  (escopos permitidos), [escopos do Drive](https://developers.google.com/workspace/drive/api/guides/api-specific-auth).
