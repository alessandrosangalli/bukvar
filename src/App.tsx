import { Library } from './components/Library'
import { Reader } from './components/Reader'
import { Review } from './components/Review'
import { Settings } from './components/Settings'
import { Toast } from './components/Toast'
import { UpdateBar } from './components/UpdateBar'
import { Vocabulary } from './components/Vocabulary'
import { Welcome } from './components/Welcome'
import { useRoute } from './router'
import { useStore } from './store'

export const App = () => {
  const ready = useStore((s) => s.ready)
  const mode = useStore((s) => s.mode)
  const route = useRoute()
  if (!ready) return null
  return (
    <>
      <UpdateBar />
      {mode === null ? (
        <Welcome />
      ) : route.name === 'reader' ? (
        <Reader key={route.id} id={route.id} page={route.page} />
      ) : route.name === 'review' ? (
        <Review />
      ) : route.name === 'words' ? (
        <Vocabulary />
      ) : route.name === 'settings' ? (
        <Settings />
      ) : (
        <Library />
      )}
      <Toast />
    </>
  )
}
