/** Só no Android: atualização do APK e botão Voltar. */
import { App } from '@capacitor/app'
import { checkForUpdate } from './updater'

export const startNative = () => {
  void checkForUpdate(true)
  void App.addListener('resume', () => void checkForUpdate())

  // Voltar fecha o que estiver aberto (painel, tela) antes de sair do app.
  void App.addListener('backButton', () => {
    const ev = new CustomEvent('leitor:back', { cancelable: true })
    window.dispatchEvent(ev)
    if (ev.defaultPrevented) return
    if (location.hash && location.hash !== '#/' && location.hash !== '#') history.back()
    else void App.minimizeApp()
  })
}
