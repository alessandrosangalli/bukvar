/** Rotas pelo hash (funciona no GitHub Pages e dentro do APK): #/, #/ler/<id>?p=3, #/revisar, #/vocabulario, #/ajustes */
import { useEffect, useState } from 'react'

export type Route =
  | { name: 'library' }
  | { name: 'reader'; id: string; page: number | null }
  | { name: 'review' }
  | { name: 'words' }
  | { name: 'settings' }

export const parseRoute = (hash: string): Route => {
  const [path = '', query = ''] = hash.replace(/^#/, '').split('?')
  const parts = path.split('/').filter(Boolean)
  const q = new URLSearchParams(query)
  if (parts[0] === 'ler' && parts[1]) return { name: 'reader', id: parts[1], page: Number(q.get('p')) || null }
  if (parts[0] === 'revisar') return { name: 'review' }
  if (parts[0] === 'vocabulario') return { name: 'words' }
  if (parts[0] === 'ajustes') return { name: 'settings' }
  return { name: 'library' }
}

export const go = (path: string) => {
  location.hash = path
}

export const useRoute = () => {
  const [route, setRoute] = useState(() => parseRoute(location.hash))
  useEffect(() => {
    const on = () => setRoute(parseRoute(location.hash))
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return route
}

/** Volta para a tela anterior do app, ou para a biblioteca. */
export const back = () => {
  if (history.length > 1) history.back()
  else go('/')
}
