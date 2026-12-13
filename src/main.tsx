import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'pdfjs-dist/web/pdf_viewer.css'
import { App } from './App'
import { isNative } from './platform'
import { startSync } from './sync'
import './index.css'

void startSync()

if (isNative) {
  void import('./native').then(({ startNative }) => startNative())
} else {
  // offline no navegador; o app Android já leva os arquivos dentro do APK
  void import('virtual:pwa-register').then(({ registerSW }) => registerSW({ immediate: true }))
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
