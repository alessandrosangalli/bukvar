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
  `dicionario-v2`, com a pronúncia de cada forma). O SQLite não carrega o arquivo na memória; uma busca indexada leva milissegundos mesmo num Kindle.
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
sua tônica, a gramática em português e o lema (com link), e o verbete completo do lema aparece junto (antes).
As formas e grafias alternativas vão no próprio `.idx`, repetindo a palavra e apontando para o verbete, **sem arquivo
`.syn`**: o `sdcv` 0.5.5 relê o `.syn` inteiro a cada consulta, o que custa segundos por toque num Kindle com milhões de
formas (problema documentado pelo `fastdict.koplugin`); o `.idx` ganha um cache (`.oft`) na primeira consulta e depois
é busca binária. A busca aceita a grafia do texto: sem acento, com acento tônico (livros didáticos; o KOReader
não tira o acento antes de buscar) e com `ё`. Ao tocar em `стали` aparecem `ста́ли` (passado plural de `стать`;
genitivo/dativo… de `сталь`), `сталь — aço` e `стать — ficar, começar…`.

```sh
python3 tools/build_stardict.py            # lê dict-out/bukvar-dict.sqlite(.gz); ~1 min, ~270 MB de RAM
# → stardict-out/bukvar-ru-pt.zip (35 MB): 1,1 milhão de verbetes, 3,6 milhões de entradas no índice
```

Instalar: descompactar o zip em `koreader/data/dict/` (no Kindle, `/mnt/us/koreader/data/dict/bukvar-ru-pt/`) e
reiniciar o KOReader; o dicionário aparece em *Configurações do dicionário*. Verificado com o `sdcv` 0.5.5 (o motor
de dicionários do KOReader) e com um leitor próprio (ordem do índice, offsets, CRC e blocos do dictzip). No PC, a
primeira consulta monta o cache (pico de 113 MB, uma vez só); as seguintes levam ~0 s e 6 MB. Ainda não foi aberto
num Kindle: medir lá a primeira consulta (memória) e o tempo por toque. O script é independente: não muda nada do app nem do site (a saída fica em `stardict-out/`,
fora do git).

## 4. Tradução de frases

No app a frase é traduzida pelo ML Kit (Android) ou pelo tradutor do Chrome. **No Kindle já existe tradução
offline**, ao contrário do que esta seção dizia antes: o `ondevicetranslate.koplugin` roda os modelos do Firefox
Translations com um binário estático (`slimt`) em Kindle, Kobo e PocketBook (não no Android). Medidas do autor num
Paperwhite 5 (512 MB): modelo "tiny" de ~20 MB por par, 2–3 s na primeira frase e ~0,25 s nas seguintes, ~85 MB de
RAM. **Limite: só pares com inglês** (russo → inglês existe; russo → português não, e encadear via inglês não cabe na
memória). Saídas, em ordem:

1. **Traduzir depois, no celular.** A palavra é salva com `sentence` e `sentencePt = null`. Quando o app recebe os
   dados (sincronização ou importação), traduz as frases pendentes com o ML Kit e grava `sentencePt`. Exige uma
   pequena mudança no app (uma passada "traduzir frases sem tradução" depois de mesclar); nada no formato.
2. **Russo → inglês offline, na hora.** Usar o motor do `ondevicetranslate.koplugin` (ou conviver com ele) para
   mostrar uma tradução para o inglês na hora, e deixar a de português para o celular (item 1).
3. **Online, quando houver Wi-Fi.** O KOReader já tem tradução pelo Google Translate no menu de destaque. O plugin
   pode oferecer *Traduzir agora* quando houver rede, e cair no item 1 sem rede.
4. **Suas traduções (`mine`).** O que o usuário já traduziu no app (palavras e frases em `mine`) vem junto no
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

Pontos a verificar (o código já trata os dois primeiros; ver o README do plugin) (cada um é um teste de 10 minutos com `curl`):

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
| Como o `gdrive.koplugin` (único plugin de Drive achado): cliente OAuth próprio + refresh token tirado à mão do OAuth Playground, escopo `drive` inteiro | pouco | configuração difícil para um usuário comum; escopo amplo demais |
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
1. **MVP do plugin: consulta — feito, falta testar num KOReader de verdade.** `bukvar_dict.lua` é o port da busca
   de `dict.ts` (e dos cálculos do painel do `WordPanel`), conferido em 607 buscas geradas do app por
   `tools/gen_koreader_dict_ref.mjs`. O `main.lua` põe o resultado do Bukvar no topo do popup (embrulhando
   `startSdcv`/`showDict` da instância do `ReaderDictionary`) e registra o suporte ao russo (`onWordLookup` devolve
   os lemas aos outros dicionários); essa ligação está testada só com imitações dos módulos do KOReader.
   Instalação: copiar `bukvar.koplugin/` para `koreader/plugins/` e o SQLite para `koreader/bukvar/`.
2. **Salvar palavras — feito.** Botão *★ Salvar no Bukvar* no popup (`addToDictButtons`), com a frase do livro
   (contexto do KOReader recortado pela mesma regra do `sentenceAround` do app) e a página; grava no `bukvar.json`
   local no formato do app (mesma regra de duplicata do `saveWord`), com troca atômica do arquivo; *Palavras salvas*
   no menu. O app traduz sozinho as frases que chegam sem tradução (`fillSentenceTranslations`, depois de importar
   ou sincronizar). Testado no KOReader de verdade (`spec/e2e-save.sh`) e o arquivo gravado é testado no app
   (`src/lib/koreader.test.ts`).
3. **Revisão no Kindle — feito.** `bukvar_queue.lua` porta a fila de `src/lib/queue.ts` (contagens, próximo cartão,
   limite de novas, memória de cartões antigos) e o `answer`/`undo` do app; comparada com o app em 40 baralhos
   aleatórios (`tools/gen_koreader_queue_ref.mjs`). A tela (`bukvar_review.lua`) mostra um cartão por vez, os quatro
   botões com o tempo de cada um e *Desfazer*; menu *Revisar flashcards*, *Palavras novas por dia* e a ação
   *Bukvar: revisar flashcards* para gestos. Testada no KOReader de verdade (`spec/e2e-review.sh`).
4. **Drive — feito (14/12/2026).** Primeiro adiado; no mesmo dia o usuário pediu, para revisar no celular. Login
   pelo fluxo de dispositivo (`bukvar_gdrive.lua`: código em google.com/device, refresh token em
   `koreader/bukvar/drive.json`), o mesmo `bukvar.json` do app (pasta *Bukvar*, `appProperties.app`) e a mescla
   da seção 5 (`bukvar_sync.lua`). Sincroniza pelo menu e, com o Wi-Fi já ligado, logo depois de salvar uma palavra,
   ao abrir e fechar a revisão e, se houver algo pendente, ao fechar um livro e quando o Kindle dorme
   (`bukvar_driveui.lua`). O cliente OAuth ("TVs e dispositivos de entrada
   limitada", no mesmo projeto do app) entra no zip pelo `release.yml`, a partir de *secrets* do repositório.
   Testado contra um Google falso (unitário e no KOReader de verdade, `spec/e2e-drive.sh`); falta o Google de
   verdade.
5. **Cartões de frase — feito (14/12/2026).** Selecionar um trecho e tocar em *★ Frase no Bukvar* (menu da
   seleção) cria um cartão `kind: "sentence"`: na frente a frase com a tônica de cada palavra, no verso a IPA da
   frase (juntando a de cada palavra, `src/lib/sentence.ts` = `Dict:stressSentence`) e a tradução (do tradutor do
   KOReader com o Wi-Fi ligado; senão o app traduz ao sincronizar). Mesma fila e agendador das palavras.
6. **Palavras do baralho sublinhadas na página — feito (14/12/2026).** Estudo e decisões na seção 9; no plugin,
   `bukvar_marks.lua` (regras, testadas em `spec/run.lua`) e `bukvar_marksui.lua` (varredura e desenho), testado no
   KOReader de verdade em HTML e PDF (`spec/e2e-marks.sh`), com e sem o índice `ix_fl`.
7. Depois: casar livros com o app (progresso de leitura), suas traduções (`mine`) editáveis no Kindle, ações no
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

## 8. Concorrentes e onde o Bukvar pode ganhar

Levantamento de dez/2026 no [catálogo de plugins do KOReader](https://omer-faruq.github.io/koreader-plugin-index/catalogue.html)
(~1.400 plugins) e nos READMEs. **Nenhum plugin trata russo**: os que lematizam são de japonês, hebraico, cazaque,
páli e inglês; não há nada de tônica do russo (só livros com acentos postos no PC, pelo *add-stress-to-epub*).

| Plugin | O que faz | Onde fica aquém para nós |
|---|---|---|
| vocabbuilder (nativo) | guarda as palavras consultadas, revisão "lembrei/esqueci" | sem FSRS, sem morfologia, sync só por WebDAV/Dropbox |
| anki.koplugin (★~250) | botão no popup → nota no Anki via AnkiConnect | precisa do Anki no PC na mesma rede; sem revisão no aparelho |
| LexiRead | dicas Word Wise, histórico, revisão **FSRS-6** offline | só inglês; só EPUB; sem sync |
| VocabDeck / SmartDeck / FlipSide | baralho com contexto, revisão SRS, enriquecimento por **IA** | IA pede chave e rede; sem sync com celular |
| Readuet | tradução no contexto, palavras sublinhadas, FSRS no app do celular | serviço pago para sync; tradução online; revisão só no celular |
| gdrive.koplugin | sincroniza vocabulário/destaques no Drive | token copiado à mão do OAuth Playground, escopo do Drive inteiro, "mais novo vence" por arquivo |
| ondevicetranslate | tradução neural offline (Firefox) | só pares com inglês |
| fastdict | consulta StarDict rápida em Lua | só acelera; sem conteúdo |

**Diferenciais reais do Bukvar** (os três primeiros já existem em dados ou código):

1. **Morfologia russa de verdade, offline**: 1,18 milhão de formas → lema, homógrafos ordenados pelo pymorphy,
   tônica *da forma tocada* e gramática em português. É o que um aprendiz de russo mais precisa e ninguém oferece.
2. **Feito para quem fala português**: sentidos em português (com o inglês ao lado), interface em português.
3. **O mesmo baralho no celular, no PC e no e-reader**, com FSRS-6 idêntico (testado contra o app) e mescla registro
   a registro, sem conta própria nem assinatura: os dados ficam no Drive da pessoa.
4. **Sem IA, sem chave, sem rede para o essencial**; PDF tratado como cidadão de primeira classe (o app é um leitor
   de PDF; o contexto da frase funciona em PDF no KOReader).

**Onde a usabilidade pode fazer diferença** (a decidir):

- **Tônica na página**: desenhar os acentos sobre as palavras enquanto se lê (como o `pinyin.koplugin` faz com
  pinyin), com a tônica da tabela `forms` e pulando homógrafos ambíguos (`за́мок`/`замо́к`). Não existe para russo em
  lugar nenhum do KOReader, e é a maior dor de quem lê russo.
- **Um toque só**: tocar → tônica, gramática e sentido no popup → *Salvar* (a frase vai junto, sem selecionar nada).
- **Palavras salvas destacadas** nos livros seguintes (o Readuet cobra por isso). Estudo e protótipo na seção 9.
- **Login no Drive com código** (google.com/device no celular), sem copiar tokens à mão como o `gdrive.koplugin`.
- Revisão no e-ink com os quatro botões e o tempo de cada um, e contagem do dia no menu.

## 9. Palavras do baralho sublinhadas na página (feito)

Ideia: ao ler, as palavras que já estão no baralho aparecem sublinhadas, **em qualquer forma** (`книгу` marca
`книга`), com o traço dizendo o estado do cartão. O reencontro no texto é a revisão mais barata que existe, e
nenhum plugin faz isso para russo. Estudo de 14/12/2026 no KOReader v2026.07.1, com um protótipo que rodou no
KOReader de verdade (Linux, tela emulada de 1072×1448): um livro em HTML e um PDF russos (o de `books/`) e um
baralho falso de 1.494 lemas. **Conclusão: dá para fazer, nos dois formatos, sem mexer no KOReader.**

### Como funciona

- **Desenho**: `self.view:registerViewModule("bukvar", widget)`. O `ReaderView:paintTo` chama `widget:paintTo(bb, x, y)`
  em toda repintura, depois do texto e dos destaques do próprio KOReader. Basta pintar retângulos finos (`bb:paintRect`)
  sob as caixas das palavras. Nada é gravado nas anotações do livro, então não suja os destaques da pessoa.
- **Palavras da página, EPUB/HTML/FB2** (CRE): andar de palavra em palavra a partir de `_document:getXPointer()` com
  `getNextVisibleWordStart`/`getNextVisibleWordEnd`, parar quando `isXPointerInCurrentPage` falha, e pegar o texto com
  `getTextFromXPointers`. Para as que casam, `document:getScreenBoxesFromPositions(pos0, pos1, true)` dá as caixas na
  tela (duas quando a palavra é hifenizada entre linhas, e o protótipo sublinhou as duas metades certo).
- **Palavras da página, PDF/DjVu**: `document:getTextBoxes(page)` devolve as linhas com as palavras e as caixas em
  coordenadas da página; `self.view:pageToScreenTransform(page, rect)` leva à tela (é o que o `drawPageSavedHighlight`
  faz). A palavra vem com a pontuação grudada: recortar a parte cirílica antes de buscar.
- **Quando recalcular**: ao mudar de página (`onPageUpdate`/`onPosUpdate`), ao mudar fonte ou margens (o CRE
  repagina) e ao salvar uma palavra. Guardar as caixas por página e só pintar no `paintTo`.

### Medições (PC; o Kindle é mais lento, ver abaixo)

| Etapa por página | EPUB (~125 palavras) | PDF (~350 palavras) |
|---|---|---|
| Achar as palavras e o texto | 3–5 ms | 2–3 ms (`getTextBoxes`) |
| Caixas na tela das que casam | ≤ 1 ms | ≈ 0 |
| Buscar o lema de cada palavra no SQLite (`forms WHERE key = ?`), cache em memória | 22–55 ms | 35–95 ms; ~3 ms quando o disco já está em cache |

O único custo de verdade é **buscar o lema palavra por palavra**: no PC, um acesso aleatório num arquivo de 220 MB
por palavra nova. No Kindle (ARM lento e flash), isso pode chegar a centenas de milissegundos nas primeiras páginas.
As outras etapas, mesmo 20× mais lentas, ficam perto de 100 ms.

**Saída: inverter a busca.** Em vez de perguntar o lema de cada palavra da página, carregar ao abrir o livro
**todas as formas dos lemas do baralho** num conjunto em memória. Aí cada palavra da página vira uma consulta a uma
tabela Lua, sem SQLite.
Para 1.494 lemas são 21.624 formas, carregadas em 40 ms no PC. Isso pede um índice novo no dicionário,
`CREATE INDEX ix_fl ON forms(lemma_key)` em `tools/build_dict_app.py`: +34 MB no SQLite (+7 MB no download
compactado), com o Kindle tendo GB livres. Ao salvar uma palavra, as formas dela entram no conjunto.

Homógrafos: `стали` é forma de `стать` e de `сталь`; com `сталь` no baralho, `стали` sai sublinhada mesmo quando é o
verbo. Aceitável (o popup mostra as duas análises); se incomodar, sublinhar com traço mais fraco as formas ambíguas.

### Desenho na página (decisões a tomar)

- **Traço pelo estado do cartão** (e-ink não tem cor): pontilhado para nova/aprendendo, contínuo fino para revisão,
  nada para madura (configurável), para não encher a página. O protótipo usou pontilhado de 2 px, legível.
- **No PDF o traço tem de descer 2–3 px**: as caixas do PDF são justas, e o traço na borda delas cai sobre as letras
  com perna (`у`, `р`, `д`). No EPUB a caixa já inclui o espaço da linha.
- **Tocar na palavra sublinhada** já abre o popup normal (o resultado do Bukvar vem no topo). Acrescentar nele o
  estado do cartão: quando volta à revisão e a frase em que foi salva.
- **Menu**: *Sublinhar palavras do baralho* (liga/desliga), ligado por padrão.

### Riscos e o que falta testar

- **Velocidade no Kindle**: as medições são do PC. Medir num aparelho de verdade o caminho invertido (carregar as
  formas ao abrir o livro e consultar a tabela).
- **Modos não testados**: rolagem contínua (CRE em `scroll`, e PDF com duas páginas na tela, que precisa de
  `getCurrentPageList` em vez de `getCurrentPage`), duas colunas, e PDF com refluxo (`text_wrap`).
- **Primeira palavra da página**: quando ela é a metade de uma hifenização que vem da página anterior (`-ция`), o
  pedaço não casa com nada e fica sem traço. Aceitável.
- **Contar os reencontros** ("vista 12 vezes em 3 livros") muda o contrato do `bukvar.json` (`docs/DADOS.md`) e a
  mescla. Fica para uma segunda etapa, e não mexe no FSRS: ver no texto não é o mesmo que lembrar.

### Como ficou (14/12/2026)

- **Dicionário**: `tools/add_ipa.py` (último passo do build) e `tools/build_dict_app.py` criam o índice `ix_fl`. O
  plugin vê se ele existe; sem ele (o `bukvar-dict.sqlite` do Release `dicionario-v2` de antes), cai na busca palavra
  por palavra com cache. Não muda `meta.version`: o arquivo antigo continua válido e o atualizador não força download.
  Release `dicionario-v2` atualizado em 14/12/2026 com o índice (zip de 50 MB; 256 MB descompactado).
- **Plugin**: as formas do baralho são carregadas na primeira página e recarregadas só para os lemas que mudaram
  quando o `bukvar.json` muda (salvar, revisar, sincronizar; o plugin compara data e tamanho do arquivo). Traço:
  pontilhado preto (nova/aprendendo), contínuo cinza (em revisão), nenhum (aprendida, intervalo ≥ 21 dias). No PDF o
  traço desce 2 px. Item de menu *Sublinhar palavras do baralho*, ligado por padrão. O popup ganhou a linha
  "★ No seu baralho: em revisão · volta em 3 dias".
- **Limitações conhecidas**: no PDF, a caixa da palavra inclui a pontuação grudada (o traço passa sob o ponto de
  `замке.`). A rolagem contínua tem código, mas não foi testada. A velocidade no Kindle não foi medida.
- **PDF com refluxo (corrigido de novo em 17/12/2026, plugin v0.6.2)**: no Kindle, num livro em PDF com o refluxo ligado
  e página por página, os traços caíam longe das palavras. O `getTextBoxes` dá as caixas da página original, e na tela
  está a página refeita pelo k2pdfopt. A v0.6.1 levava cada palavra para a página refeita com
  `getPageBoxesFromPositions` (o caminho dos destaques do KOReader), mas essa conversão é aproximada: num livro de
  verdade, com a página refeita ocupando várias telas, o traço caía na palavra vizinha ou pegava a linha inteira. O
  teste não pegou porque forçava o refluxo pela configuração global, o que deixava a tela fora de lugar e quase todas
  as palavras "fora da tela", e só conferia uma palavra.
  Agora (v0.6.2), para cada palavra do baralho o plugin leva o centro dela para a página refeita, pega as caixas de
  palavra da tela mais perto dali (primeiro na mesma linha: a conversão erra na horizontal, quase nunca de linha) e
  pergunta ao KOReader qual palavra do texto é cada uma (`getWordFromPosition`, o mesmo de um toque) até achar a mesma;
  o traço fica na caixa da tela. Custo no PC: ~1 ms por consulta, ~0,1 s numa página A4 cheia com 57 palavras do
  baralho (a página é varrida uma vez e guardada). O teste (`spec/e2e-marks.sh`) agora liga o refluxo pelo menu, fecha
  e reabre o livro (`spec/e2e/teste-pagina.pdf`, uma página A4 cheia) e confere cada traço visível; a v0.6.1 falha nele.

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
