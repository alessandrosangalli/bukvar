# Bukvar

*Bukvar* (букварь) é a cartilha russa, o livro em que as crianças aprendem a ler.

Lê PDFs em russo com o layout original e palavras clicáveis. Roda no celular (APK para Android) e no
navegador do PC, offline, com os dados no seu Google Drive.

- **Toque numa palavra**: sílaba tônica, forma de dicionário, gramática em português, IPA, significados
  (Wiktionary, já traduzidos para o português) e áudio.
- **Selecione um trecho**: tradução para o português (no celular, segure o dedo e toque em *Traduzir trecho*).
- **★ Salvar** guarda a palavra com a frase do livro, e ela vira um flashcard.
- **Flashcards** no estilo do Anki, **vocabulário** para buscar, editar e excluir, e **Exportar para Anki (CSV)**.

## Celular (Android)

**Baixar:** <https://github.com/alessandrosangalli/bukvar/releases/latest/download/bukvar.apk>

Instale uma vez (permita "instalar apps desconhecidos" para o navegador). Quando sai uma versão nova, o app
mostra **Atualizar** no topo, baixa o APK e abre o instalador do Android, como no Riji.

| Função | No celular | No navegador do PC |
|---|---|---|
| Dicionário | dentro do APK (offline) | baixado aos poucos e guardado (offline depois) |
| Tradução de frases | Google ML Kit, no celular (baixa ~60 MB uma vez) | tradutor embutido do Chrome 138+ |
| Voz | voz russa do Android | voz russa do navegador |
| Gravação de falante nativo 🎙 | Wikimedia Commons (precisa de internet) | idem |

Sem voz russa no celular: Configurações → Sistema → Idiomas → Saída de conversão de texto em voz →
Mecanismo do Google → Instalar dados de voz → Russo.

## Google Drive

Entrando com o Google, o app cria a pasta **Bukvar** no seu Drive, com:

- `bukvar.json`: vocabulário, flashcards, histórico, suas traduções ✏️ e a página em que você parou;
- os PDFs dos livros (um livro adicionado no PC aparece no celular, e o PDF é baixado ao abrir).

O app só enxerga os arquivos que ele mesmo criou (escopo `drive.file`). Cada aparelho mescla as mudanças
registro a registro, então revisar no celular e salvar palavras no PC no mesmo dia não perde nada.
Formato completo em [docs/DADOS.md](docs/DADOS.md).

### Configurar o login do Google (uma vez)

1. No [Google Cloud Console](https://console.cloud.google.com/), no projeto do Riji ou num novo, com a **Google Drive API** ativada.
2. *Clients* → um cliente **Web application** com a origem `https://alessandrosangalli.github.io` (e `http://localhost:5173`).
   O do Riji serve, se você usar o mesmo projeto.
3. *Clients* → um cliente **Android** com o pacote `io.github.alessandrosangalli.bukvar` e o SHA-1
   `64:A6:7B:0F:E1:07:69:FE:9C:7D:83:63:BA:B6:8B:A2:D9:63:78:72` (da chave `android/bukvar-release.jks`).
4. No GitHub, *Settings → Secrets and variables → Actions*, o segredo `VITE_GOOGLE_CLIENT_ID` com o id do cliente **Web**.
   Localmente: copie `.env.example` para `.env.local`.

## Trazer os dados do leitor antigo

```bash
.venv/bin/python tools/exportar_legado.py leitor-legado.json
```

No app: **Ajustes → Cópia de segurança → Importar** e escolha `leitor-legado.json`. Os livros aparecem
com **Escolher PDF**: escolha o mesmo arquivo uma vez, e ele vai para o Drive.

## Desenvolvimento

```bash
npm install
scripts/fetch-dict.sh   # baixa o dicionário pronto (ou monte-o, abaixo)
npm run dev             # http://localhost:5173
npm run test:run
```

Mesma base do Riji: Vite · React · TypeScript · Zustand · Zod · PDF.js · vite-plugin-pwa · Vitest ·
Capacitor 8 (Android). A cada push em `main`:

- `.github/workflows/android.yml` gera o APK assinado e publica um Release `v1.0.N` (de onde vem a auto-atualização);
- `.github/workflows/deploy.yml` publica a versão web no GitHub Pages.

APK local: `npm run build && npx cap sync android && cd android && ./gradlew assembleRelease` (JDK 21, Android SDK 36).

### Montar o dicionário

O dicionário (Wiktionary via kaikki.org + pymorphy3, definições traduzidas pelo Argos) é gerado aqui no PC
e publicado no Release `dicionario-v2`, de onde o CI o baixa (`scripts/fetch-dict.sh`):

```bash
.venv/bin/python tools/translate_glosses.py      # ~75 mil definições inglês → português (Argos, ~40 min)
.venv/bin/python tools/build_dict_app.py         # dict-out/bukvar-dict.sqlite e dict-out/web/, já com a pronúncia
tar -czf dict-web.tar.gz -C dict-out web
gh release upload dicionario-v2 dict-web.tar.gz --clobber
```

A versão 2 acrescentou a pronúncia (IPA) de cada forma, gerada pela tônica (`tools/ru_ipa.py`; `python3 tools/ru_ipa.py`
compara com o IPA do Wiktionary). Para acrescentá-la a um dicionário já montado, sem refazer tudo:
`python3 tools/add_ipa.py dict-out/leitor-dict.sqlite dict-out/web dict-out/v2`.

`dict-out/bukvar-dict.sqlite` é a mesma coisa num SQLite simples, pensado para um futuro plugin do KOReader
(ver [docs/DADOS.md](docs/DADOS.md)).

## Leitor antigo (servidor Python)

Continua aqui (`server/`, `web/`, `iniciar.sh`) e ainda funciona com `./iniciar.sh` em http://localhost:5055,
mas não sincroniza com o app novo. `data/dict.sqlite` e os modelos do Argos em `.venv` são a matéria-prima
do dicionário do app.
