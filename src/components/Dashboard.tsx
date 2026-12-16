import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { api, BROWSER_MODE, type ProjectMeta, type ServerConfig } from '../lib/api'
import { Modal, toast, timeAgo, askConfirm } from './ui'
import { SettingsModal } from './Modals'
import PrismMark from './PrismMark'
import { useSettings, setSettings, aiConfigured } from '../lib/settings'

const today = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })

export default function Dashboard({ config, onOpen }: { config: ServerConfig | null; onOpen: (id: string) => void }) {
  const [projects, setProjects] = useState<ProjectMeta[] | null>(null)
  const [showNew, setShowNew] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [importing, setImporting] = useState(false)
  const settings = useSettings()
  const load = () => api.projects().then(setProjects).catch((e) => toast(e.message, 'err'))
  useEffect(() => { load(); document.title = 'OpenPrism: an AI-native LaTeX editor' }, [])

  const importZip = async (file: File) => {
    setImporting(true)
    try { const p = await api.importZip(file.name, file); toast('Imported', 'ok'); onOpen(p.id) } catch (e: any) { toast(e.message, 'err') } finally { setImporting(false) }
  }
  const aiReady = aiConfigured(settings, config?.hasServerKey)

  return (
    <div className="paper-home" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f?.name.endsWith('.zip')) importZip(f) }}>
      <nav className="paper-nav">
        <span className="paper-brand"><span className="logo-mark sm" /> OpenPrism</span>
        <div className="spacer" />
        <button className="text-link" onClick={() => setShowSettings(true)}>{aiReady ? `model: ${settings.chatModel}` : 'add an API key'}</button>
        <button className="text-link" onClick={() => setSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}>{settings.theme === 'dark' ? 'light' : 'dark'}</button>
        <a className="text-link" href="https://github.com/aj872/OpenPrism" target="_blank" rel="noreferrer">source</a>
      </nav>

      <article className="sheet">
        <header className="maketitle">
          <div className="title-row"><PrismMark size={78} /><h1>OpenPrism</h1></div>
          <p className="subtitle">An AI-native LaTeX editor</p>
          <p className="date">{today}</p>
        </header>

        <section className="abstract">
          <h4>Abstract</h4>
          <p>
            A LaTeX editor where the AI reads your entire project (every section, equation, figure and citation)
            and edits it in place. Bring your own model: DeepSeek, Qwen, Kimi, GLM, GPT, Claude, or one running on your
            own machine. Paste a key and start writing. Free and open source.
          </p>
        </section>

        <div className="actions">
          <button className="pbtn" onClick={() => setShowNew(true)}>New project</button>
          <label className="pbtn ghost">
            {importing && <Loader2 size={14} className="spin" />} Import .zip
            <input type="file" accept=".zip" hidden onChange={(e) => e.target.files?.[0] && importZip(e.target.files[0])} />
          </label>
          {!aiReady && <button className="pbtn ghost" onClick={() => setShowSettings(true)}>Add an API key</button>}
        </div>

        <section>
          <h2><span className="secnum">1</span>Projects</h2>
          {projects === null && <p className="muted"><Loader2 size={14} className="spin" /></p>}
          {projects?.length === 0 && <p className="muted">Nothing here yet. Start a new project, or drop a .zip anywhere on this page.</p>}
          {BROWSER_MODE && <p className="note">Projects are saved privately in this browser; nothing is uploaded except when compiling. Download a project as .zip to back it up or move it to another computer.</p>}
          <ol className="toc">
            {projects?.map((p) => (
              <li key={p.id} onClick={() => onOpen(p.id)}>
                <span className="toc-title">{p.name}</span>
                <span className="toc-dots" />
                <span className="toc-meta">{timeAgo(p.updatedAt)}</span>
                <button className="text-link danger" title="Delete" onClick={async (e) => {
                  e.stopPropagation()
                  if (await askConfirm(`Delete “${p.name}”?`, 'This permanently deletes the project and its history.', { danger: true, ok: 'Delete' })) { await api.deleteProject(p.id); load() }
                }}>delete</button>
              </li>
            ))}
          </ol>
        </section>

        <section>
          <h2><span className="secnum">2</span>What it does</h2>
          <dl className="desc">
            <dt>The assistant</dt><dd>Chat with a model that has your whole paper in context. Its changes show up as diffs you accept or reject. Select text and press <kbd>⌘K</kbd> to rewrite just that part.</dd>
            <dt>Literature</dt><dd>Search arXiv and Crossref, or let the assistant search for you; it adds the BibTeX and the <code>\cite</code>.</dd>
            <dt>Pictures to LaTeX</dt><dd>Photograph a whiteboard, paste a screenshot or sketch an equation, and get LaTeX, TikZ or a table back.</dd>
            <dt>Voice</dt><dd>Say the edit instead of typing it.</dd>
            {BROWSER_MODE
              ? <><dt>Together</dt><dd>Comments and version history work here. For real-time co-editing, <a href="https://github.com/aj872/OpenPrism#quick-start" target="_blank" rel="noreferrer">run your own OpenPrism server</a>; it's one command.</dd></>
              : <><dt>Together</dt><dd>Share the link to edit together in real time, with comments and version history.</dd></>}
            <dt>Typesetting</dt><dd>Compiles as you type. Double-click the PDF to jump to the source.</dd>
          </dl>
        </section>

        <section>
          <h2><span className="secnum">3</span>Coming from Prism</h2>
          <p>OpenAI's Prism shuts down on January 1, 2027. Export each project as a .zip and import it here. Overleaf exports work too.</p>
        </section>

        <footer className="sheet-foot">MIT licensed · not affiliated with OpenAI · <a href="https://github.com/aj872/OpenPrism" target="_blank" rel="noreferrer">github.com/aj872/OpenPrism</a></footer>
      </article>

      {showNew && <NewProject config={config} onClose={() => setShowNew(false)} onCreated={(id) => onOpen(id)} />}
      {showSettings && <SettingsModal serverKey={!!config?.hasServerKey} onClose={() => setShowSettings(false)} />}
    </div>
  )
}

function NewProject({ config, onClose, onCreated }: { config: ServerConfig | null; onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState('Untitled paper')
  const [tpl, setTpl] = useState('article')
  const [busy, setBusy] = useState(false)
  const create = async () => {
    setBusy(true)
    try { onCreated((await api.createProject(name.trim() || 'Untitled paper', tpl)).id) } catch (e: any) { toast(e.message, 'err'); setBusy(false) }
  }
  return (
    <Modal title="New project" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={create}>{busy && <Loader2 size={14} className="spin" />} Create</button></>}>
      <label className="field"><span>Title</span><input autoFocus className="input" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && create()} /></label>
      <div className="templates">
        {(config?.templates || []).map((t) => (
          <button key={t.id} className={`tpl ${tpl === t.id ? 'on' : ''}`} onClick={() => setTpl(t.id)}>
            <strong>{t.name}</strong><span className="muted tiny">{t.description}</span>
          </button>
        ))}
      </div>
    </Modal>
  )
}
