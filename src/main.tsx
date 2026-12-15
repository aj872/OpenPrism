import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import 'katex/dist/katex.min.css'
import './styles.css'
import Dashboard from './components/Dashboard'
import Workspace from './components/Workspace'
import { Toasts, Dialogs } from './components/ui'
import { api, type ServerConfig } from './lib/api'
import { useSettings } from './lib/settings'

const route = () => location.hash.match(/^#\/p\/([\w-]+)/)?.[1] || null

function App() {
  const [projectId, setProjectId] = useState<string | null>(route())
  const [config, setConfig] = useState<ServerConfig | null>(null)
  const { theme } = useSettings()
  useEffect(() => { api.config().then(setConfig).catch(() => {}) }, [])
  useEffect(() => {
    const h = () => setProjectId(route())
    window.addEventListener('hashchange', h)
    return () => window.removeEventListener('hashchange', h)
  }, [])
  useEffect(() => { document.documentElement.dataset.theme = theme }, [theme])
  return (
    <>
      {projectId
        ? <Workspace key={projectId} projectId={projectId} config={config} onBack={() => { location.hash = '' }} />
        : <Dashboard config={config} onOpen={(id) => { location.hash = `#/p/${id}` }} />}
      <Toasts />
      <Dialogs />
    </>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
