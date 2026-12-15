import { useEffect, useState } from 'react'
import { Plus, Upload, Trash2, FileText, Sparkles, Settings as SettingsIcon, Code2, Users, Infinity as InfinityIcon, Image as ImageIcon, BookOpen, Mic, Loader2, Moon, Sun } from 'lucide-react'
import { api, type ProjectMeta, type ServerConfig } from '../lib/api'
import { Modal, toast, timeAgo, askConfirm } from './ui'
import { SettingsModal } from './Modals'
import { useSettings, setSettings, aiConfigured } from '../lib/settings'

export default function Dashboard({ config, onOpen }: { config: ServerConfig | null; onOpen: (id: string) => void }) {
  const [projects, setProjects] = useState<ProjectMeta[] | null>(null)
  const [showNew, setShowNew] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [importing, setImporting] = useState(false)
  const settings = useSettings()
  const load = () => api.projects().then(setProjects).catch((e) => toast(e.message, 'err'))
  useEffect(() => { load(); document.title = 'OpenPrism' }, [])

  const importZip = async (file: File) => {
    setImporting(true)
    try { const p = await api.importZip(file.name, file); toast('Imported', 'ok'); onOpen(p.id) } catch (e: any) { toast(e.message, 'err') } finally { setImporting(false) }
  }

  return (
    <div className="dashboard" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f?.name.endsWith('.zip')) importZip(f) }}>
      <header className="dash-top">
        <div className="brand"><div className="logo-mark" /> <span>OpenPrism</span></div>
        <div className="spacer" />
        <a className="icon-btn" href="https://github.com/aj872/OpenPrism" target="_blank" rel="noreferrer" title="GitHub"><Code2 size={18} /></a>
        <button className="icon-btn" title="Toggle theme" onClick={() => setSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}>{settings.theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}</button>
        <button className="btn" onClick={() => setShowSettings(true)}><SettingsIcon size={15} /> {aiConfigured(settings, config?.hasServerKey) ? settings.chatModel : 'Add API key'}</button>
      </header>

      <section className="hero">
        <h1>Write science with AI,<br /><span className="grad">in LaTeX, together.</span></h1>
        <p>OpenPrism is a free, open-source, AI-native LaTeX workspace. Bring any model (DeepSeek, Qwen, Kimi, GLM, GPT, Claude, Llama or a local one): paste a key and go.</p>
        <div className="hero-actions">
          <button className="btn primary lg" onClick={() => setShowNew(true)}><Plus size={18} /> New project</button>
          <label className="btn lg">
            {importing ? <Loader2 size={18} className="spin" /> : <Upload size={18} />} Import .zip (Prism, Overleaf…)
            <input type="file" accept=".zip" hidden onChange={(e) => e.target.files?.[0] && importZip(e.target.files[0])} />
          </label>
        </div>
        <div className="features">
          <span><Sparkles size={14} /> AI with your whole paper as context</span>
          <span><Users size={14} /> Real-time collaboration</span>
          <span><BookOpen size={14} /> arXiv search &amp; citations</span>
          <span><ImageIcon size={14} /> Whiteboard → LaTeX</span>
          <span><Mic size={14} /> Voice editing</span>
          <span><InfinityIcon size={14} /> Unlimited projects &amp; compiles</span>
        </div>
      </section>

      <div className="migrate-banner">
        <strong>Coming from OpenAI Prism?</strong> Prism shuts down on January 1, 2027. Export each project from prism.openai.com as a .zip and drop it here. Everything (sources, figures, bibliography) comes across.
      </div>

      <section className="project-list">
        <h2>Projects</h2>
        {projects === null && <Loader2 className="spin" />}
        {projects?.length === 0 && <p className="muted">No projects yet. Create one from a template or import a .zip.</p>}
        <div className="cards">
          {projects?.map((p) => (
            <div key={p.id} className="card" onClick={() => onOpen(p.id)}>
              <div className="card-icon"><FileText size={22} /></div>
              <div className="card-body">
                <strong>{p.name}</strong>
                <span className="muted tiny">Edited {timeAgo(p.updatedAt)} · {p.mainFile}</span>
              </div>
              <button className="icon-btn" title="Delete" onClick={async (e) => {
                e.stopPropagation()
                if (await askConfirm(`Delete “${p.name}”?`, 'This permanently deletes the project and its history from this server.', { danger: true, ok: 'Delete' })) {
                  await api.deleteProject(p.id); load()
                }
              }}><Trash2 size={15} /></button>
            </div>
          ))}
        </div>
      </section>

      <footer className="dash-foot muted">OpenPrism is MIT-licensed and not affiliated with OpenAI. Your projects are plain LaTeX folders on this server.</footer>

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
    <Modal title="New project" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={create}>{busy ? <Loader2 size={14} className="spin" /> : <Plus size={14} />} Create</button></>}>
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
