import { driveConfigured } from '../env'
import { toast } from '../store'
import { chooseMode } from '../sync'

/** Primeira abertura: com o Google (Drive) ou só neste aparelho. */
export const Welcome = () => (
  <main className="welcome">
    <h1>Leitor de russo</h1>
    <p>
      Leia PDFs em russo com o layout original. Toque numa palavra para ver a tônica, a gramática e o significado em português; salve palavras e
      revise com flashcards.
    </p>
    <div className="choices">
      {driveConfigured && (
        <button className="primary" onClick={() => void chooseMode('google').catch((e: Error) => toast(e.message))}>
          Entrar com o Google
          <small>Vocabulário, progresso e PDFs no seu Google Drive, iguais no celular e no PC.</small>
        </button>
      )}
      <button onClick={() => void chooseMode('local')}>
        Usar sem conta
        <small>Tudo fica só neste aparelho. Dá para entrar com o Google depois, em Ajustes.</small>
      </button>
    </div>
  </main>
)
