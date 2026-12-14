import { useEffect, useRef, useState } from 'react'
import { driveConfigured } from '../env'
import { parseData } from '../lib/schema'
import { isNative } from '../platform'
import { back } from '../router'
import { saveFile } from '../services/files'
import { getSlow, getVoice, listVoices, say, setSlow, setVoice, type Voice } from '../services/speech'
import { engine, engineName, translate } from '../services/translate'
import { accountName } from '../storage/drive'
import { importData, setNewLimit, setRetention, toast, useStore } from '../store'
import { connectGoogle, disconnectGoogle, syncNow } from '../sync'
import { SyncBadge } from './SyncBadge'

export const Settings = () => {
  const mode = useStore((s) => s.mode)
  const newLimit = useStore((s) => s.data.settings.newLimit)
  const retention = useStore((s) => s.data.settings.retention)
  const [voices, setVoices] = useState<Voice[]>([])
  const [voice, setV] = useState(getVoice())
  const [slow, setS] = useState(getSlow())
  const [trTest, setTrTest] = useState<string | null>(null)
  const [version, setVersion] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    void listVoices().then(setVoices).catch(() => {})
    if (isNative)
      void import('@capacitor/app').then(({ App }) => App.getInfo()).then((i) => setVersion(`${i.version} (${i.build})`))
  }, [])

  const testTranslator = async () => {
    setTrTest('Preparando o tradutor…')
    try {
      const t = await translate('Я читаю интересную книгу.')
      setTrTest(`Funcionando: “${t}”`)
    } catch (e) {
      setTrTest((e as Error).message)
    }
  }

  const importFile = async (file: File | undefined) => {
    if (!file) return
    try {
      const data = parseData(JSON.parse(await file.text()))
      const n = Object.values(data.words).filter((w) => !w.deleted).length
      const b = Object.values(data.books).filter((w) => !w.deleted).length
      if (!confirm(`Juntar ${n} palavras e ${b} livros deste arquivo aos seus dados?`)) return
      importData(data)
      toast('Importado')
    } catch (e) {
      toast(`Não deu para importar: ${(e as Error).message}`)
    }
  }

  return (
    <main className="lib settings">
      <h1>
        <button className="icon" title="Voltar" onClick={back}>←</button> Ajustes
      </h1>

      <section>
        <h2>Google Drive</h2>
        {!driveConfigured ? (
          <p className="muted">Esta versão foi gerada sem o login do Google (falta VITE_GOOGLE_CLIENT_ID). Os dados ficam só neste aparelho.</p>
        ) : mode === 'google' ? (
          <>
            <p>
              Conectado{accountName() ? ` como ${accountName()}` : ''}. Vocabulário, flashcards, progresso e PDFs ficam na pasta
              <b> Bukvar</b> do seu Drive. <SyncBadge />
            </p>
            <div className="row">
              <button onClick={() => void syncNow()}>Sincronizar agora</button>
              <button
                onClick={() => {
                  if (confirm('Sair da conta do Google? Os dados continuam neste aparelho, mas param de sincronizar.')) disconnectGoogle()
                }}
              >
                Sair da conta
              </button>
            </div>
          </>
        ) : (
          <>
            <p>Os dados estão só neste aparelho. Entre com o Google para guardar tudo no seu Drive e usar no celular e no PC.</p>
            <button className="primary" onClick={() => void connectGoogle().catch((e: Error) => toast(e.message))}>Entrar com o Google</button>
          </>
        )}
      </section>

      <section>
        <h2>Voz</h2>
        <div className="row">
          {voices.length > 0 ? (
            <label>
              Voz{' '}
              <select
                value={voice}
                onChange={(e) => {
                  setVoice(e.target.value)
                  setV(e.target.value)
                }}
              >
                <option value="">Padrão</option>
                {voices.map((v) => (
                  <option key={v.id} value={v.id}>{v.name}</option>
                ))}
              </select>
            </label>
          ) : (
            <span className="muted">Nenhuma voz russa encontrada.</span>
          )}
          <label>
            <input type="checkbox" checked={slow} onChange={(e) => (setSlow(e.target.checked), setS(e.target.checked))} /> falar devagar
          </label>
          <button onClick={() => void say('Привет! Я читаю книгу по-русски.').catch((e: Error) => toast(e.message))}>🔊 Testar</button>
        </div>
        {isNative && (
          <p className="note">
            Sem voz russa? No Android: Configurações → Sistema → Idiomas → Saída de conversão de texto em voz → Mecanismo do Google → Instalar dados de voz → Russo.
          </p>
        )}
      </section>

      <section>
        <h2>Tradução de frases</h2>
        <p>
          Motor: <b>{engineName(engine())}</b>.{' '}
          {isNative
            ? 'Na primeira vez baixa os modelos de russo e português (uns 60 MB, precisa de internet); depois funciona offline.'
            : 'Usa o tradutor embutido do Chrome, que roda no computador.'}
        </p>
        <button onClick={() => void testTranslator()}>{isNative ? 'Baixar e testar' : 'Testar'}</button>
        {trTest && <p className="note">{trTest}</p>}
        <p className="note">Os significados do dicionário já vêm em português, sem precisar do tradutor.</p>
      </section>

      <section>
        <h2>Flashcards</h2>
        <label>
          Palavras novas por dia{' '}
          <input type="number" min={0} max={999} style={{ width: 70 }} value={newLimit} onChange={(e) => setNewLimit(Number(e.target.value))} />
        </label>
        <label>
          Retenção desejada{' '}
          <select value={retention} onChange={(e) => setRetention(Number(e.target.value))}>
            {[0.8, 0.85, 0.9, 0.93, 0.95, 0.97].map((r) => (
              <option key={r} value={r}>
                {Math.round(r * 100)}%{r === 0.9 ? ' (recomendado)' : ''}
              </option>
            ))}
          </select>
        </label>
        <p className="note">
          O agendador (FSRS, o mesmo do Anki) traz cada palavra de volta quando a chance de você lembrar dela cai para essa porcentagem.
          Subir de 90% para 95% quase dobra as revisões; descer economiza tempo, mas você esquece mais.
        </p>
      </section>

      <section>
        <h2>Cópia de segurança</h2>
        <p className="muted">
          Um arquivo JSON com vocabulário, flashcards, suas traduções e o progresso dos livros (sem os PDFs). Importar junta o arquivo aos dados
          atuais, sem apagar nada. Serve também para trazer os dados do leitor antigo (tools/exportar_legado.py).
        </p>
        <div className="row">
          <button onClick={() => void saveFile('bukvar-backup.json', JSON.stringify(useStore.getState().data, null, 1), 'application/json')}>
            Exportar
          </button>
          <button onClick={() => fileInput.current?.click()}>Importar…</button>
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              void importFile(e.target.files?.[0])
              e.target.value = ''
            }}
          />
        </div>
      </section>

      <section>
        <h2>Sobre</h2>
        <p className="muted">
          {version ? `Versão ${version}. ` : ''}Dicionário: Wiktionary (CC BY-SA) via kaikki.org e pymorphy3, com definições traduzidas offline pelo
          Argos. Gravações: Wikimedia Commons.
        </p>
        {isNative && (
          <button onClick={() => void import('../native/updater').then((m) => m.checkForUpdate(true)).then(() => !useStore.getState().update && toast('Você está na versão mais nova'))}>
            Procurar atualização
          </button>
        )}
      </section>
    </main>
  )
}
