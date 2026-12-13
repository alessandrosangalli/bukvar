import { useEffect, useState } from 'react'
import { useStore } from '../store'

export const Toast = () => {
  const t = useStore((s) => s.toast)
  const [show, setShow] = useState(false)
  useEffect(() => {
    if (!t) return
    setShow(true)
    const h = setTimeout(() => setShow(false), 2400)
    return () => clearTimeout(h)
  }, [t])
  return <div className={`toast ${show ? 'show' : ''}`}>{t?.text}</div>
}
