import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { diffWordsWithSpace } from 'diff'
import {
  Send, Square, Mic, MicOff, ImagePlus, Sparkles, Check, X, Trash2, ChevronDown, ChevronRight, Search, Wand2,
  AlertTriangle, BookOpen, SpellCheck, PenLine, Shapes, Settings as SettingsIcon, FileText,
} from 'lucide-react'
import { streamChat, modelFor, type ChatMessage, type ContentPart } from '../lib/ai'
import { AGENT_SYSTEM, projectContextBlock, type ProjectContext } from '../lib/prompts'
import { parseSegments, type EditBlock } from '../lib/edits'
import { renderMarkdown } from '../lib/markdown'
import { api, type Paper } from '../lib/api'
import { useSettings, aiConfigured, setSettings } from '../lib/settings'
import { useSpeech } from '../lib/speech'

type EditState = { status: 'pending' | 'applied' | 'rejected' | 'failed'; error?: string }

interface Msg {
  id: string
  role: 'user' | 'assistant' | 'tool'
  content: string
  images?: string[]
  reasoning?: string
  streaming?: boolean
  edits?: Record<number, EditState>
  error?: string
}

export interface ChatHandle { send: (text: string, opts?: { images?: string[] }) => void; focus: () => void }

interface Props {
  projectId: string
  getContext: () => ProjectContext
  applyEdit: (e: EditBlock) => Promise<{ ok: boolean; error?: string }>
  openFile: (file: string, line?: number) => void
  onOpenSettings: () => void
  serverKey: boolean
}

const uid = () => Math.random().toString(36).slice(2, 10)
const ARXIV_TAG = /<arxiv>([\s\S]*?)<\/arxiv>/g

function formatPapers(q: string, papers: Paper[]) {
  if (!papers.length) return `arXiv search "${q}": no results.`
  return `arXiv search "${q}":\n\n` + papers.map((p, i) =>
    `[${i + 1}] ${p.title} (${p.year ?? 'n.d.'}). ${p.authors.slice(0, 6).join(', ')}${p.authors.length > 6 ? ' et al.' : ''}. arXiv:${p.id}
Abstract: ${(p.abstract || '').slice(0, 500)}
BibTeX:
${p.bibtex}`).join('\n\n')
}

const QUICK = [
  { icon: SpellCheck, label: 'Proofread this file', prompt: 'Proofread the open file. Fix grammar, typos, awkward phrasing and LaTeX issues with minimal SEARCH/REPLACE edits. Do not change meaning.' },
  { icon: AlertTriangle, label: 'Fix compile errors', prompt: 'Fix the latest compile errors. Explain each cause in one line, then give the edits.' },
  { icon: BookOpen, label: 'Find related work', prompt: 'Search arXiv for the most relevant related work for this paper, then propose a short related-work paragraph with real citations (add the BibTeX entries too).' },
  { icon: PenLine, label: 'Improve the abstract', prompt: 'Rewrite the abstract to be clearer and more compelling (≤ 200 words), keeping all claims accurate to the paper.' },
  { icon: Shapes, label: 'Draw a TikZ figure', prompt: 'Propose a TikZ figure that illustrates the main method of this paper and add it as a figure environment in the most appropriate place.' },
  { icon: Wand2, label: 'Explain this selection', prompt: 'Explain the selected text (or the equation near my cursor) step by step.' },
]

const storeKey = (id: string) => `openprism.chat.${id}`

const ChatPanel = forwardRef<ChatHandle, Props>(function ChatPanel({ projectId, getContext, applyEdit, openFile, onOpenSettings, serverKey }, ref) {
  const settings = useSettings()
  const [msgs, setMsgs] = useState<Msg[]>(() => {
    try { return JSON.parse(localStorage.getItem(storeKey(projectId)) || '[]').map((m: Msg) => ({ ...m, streaming: false })) } catch { return [] }
  })
  const [input, setInput] = useState('')
  const [images, setImages] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const abort = useRef<AbortController | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const msgsRef = useRef(msgs)
  msgsRef.current = msgs
  const configured = aiConfigured(settings, serverKey)

  useEffect(() => {
    const t = setTimeout(() => localStorage.setItem(storeKey(projectId), JSON.stringify(msgs.slice(-60).map((m) => ({ ...m, images: undefined })))), 400)
    return () => clearTimeout(t)
  }, [msgs, projectId])

  useEffect(() => {
    const el = scroller.current
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 200) el.scrollTop = el.scrollHeight
  }, [msgs])

  const update = (id: string, f: (m: Msg) => Msg) => setMsgs((ms) => ms.map((m) => (m.id === id ? f(m) : m)))

  const speech = useSpeech((text, final) => {
    setInput(text)
    if (final && text.trim()) send(text.trim())
  })

  async function applyOne(msgId: string, index: number, edit: EditBlock) {
    const r = await applyEdit(edit)
    update(msgId, (m) => ({ ...m, edits: { ...m.edits, [index]: r.ok ? { status: 'applied' } : { status: 'failed', error: r.error } } }))
  }

  async function send(text: string, opts: { images?: string[] } = {}) {
    if (busy || (!text.trim() && !(opts.images || images).length)) return
    if (!configured) { onOpenSettings(); return }
    const imgs = opts.images || images
    const userMsg: Msg = { id: uid(), role: 'user', content: text, images: imgs.length ? imgs : undefined }
    setInput('')
    setImages([])
    setBusy(true)
    const ctrl = new AbortController()
    abort.current = ctrl
    let history: Msg[] = [...msgsRef.current, userMsg]
    setMsgs(history)
    try {
      for (let iter = 0; iter < 4; iter++) {
        const ctx = getContext()
        const apiMsgs: ChatMessage[] = [
          { role: 'system', content: `${AGENT_SYSTEM}\n\n# Current project\n${projectContextBlock(ctx)}` },
          ...history.slice(-24).map((m): ChatMessage => {
            if (m.role === 'tool') return { role: 'user', content: `[Tool results]\n${m.content}` }
            if (m.role === 'user' && m.images?.length) {
              return { role: 'user', content: [{ type: 'text', text: m.content || 'See image.' }, ...m.images.map((u): ContentPart => ({ type: 'image_url', image_url: { url: u } }))] }
            }
            return { role: m.role as 'user' | 'assistant', content: m.content || (m.error ? `(error: ${m.error})` : '') }
          }).filter((m) => m.content),
        ]
        const hasImages = history.some((m) => m.images?.length)
        const asst: Msg = { id: uid(), role: 'assistant', content: '', streaming: true, edits: {} }
        history = [...history, asst]
        setMsgs(history)
        let reasoning = ''
        const full = await streamChat({
          messages: apiMsgs, kind: hasImages ? 'vision' : 'chat', signal: ctrl.signal,
          onDelta: (_d, all) => update(asst.id, (m) => ({ ...m, content: all })),
          onReasoning: (r) => { reasoning += r; update(asst.id, (m) => ({ ...m, reasoning })) },
        })
        const done: Msg = { ...asst, content: full, reasoning, streaming: false, edits: {} }
        // Auto-apply edits (Prism-style direct changes) when enabled.
        const segs = parseSegments(full, ctx.activeFile)
        const edits = segs.filter((s) => s.kind === 'edit' && !s.partial) as Extract<typeof segs[number], { kind: 'edit' }>[]
        for (const s of edits) done.edits![s.index] = { status: 'pending' }
        history = history.map((m) => (m.id === asst.id ? done : m))
        setMsgs(history)
        if (settings.autoApply) for (const s of edits) await applyOne(asst.id, s.index, s.edit)
        // Tool use: arXiv searches.
        const queries = [...full.matchAll(ARXIV_TAG)].map((m) => m[1].trim()).filter(Boolean).slice(0, 3)
        if (!queries.length) break
        const results: string[] = []
        for (const q of queries) {
          try { results.push(formatPapers(q, await api.arxiv(q, 6))) } catch (e: any) { results.push(`arXiv search "${q}" failed: ${e.message}`) }
        }
        const tool: Msg = { id: uid(), role: 'tool', content: results.join('\n\n---\n\n') }
        history = [...history, tool]
        setMsgs(history)
      }
    } catch (e: any) {
      if (e.name !== 'AbortError') setMsgs((ms) => [...ms.filter((m) => !(m.streaming && !m.content)), { id: uid(), role: 'assistant', content: '', error: e.message }])
    } finally {
      setMsgs((ms) => ms.map((m) => (m.streaming ? { ...m, streaming: false } : m)))
      setBusy(false)
      abort.current = null
    }
  }

  useImperativeHandle(ref, () => ({ send: (t, o) => send(t, o), focus: () => inputRef.current?.focus() }))

  const addImageFiles = (files: FileList | File[]) => {
    for (const f of Array.from(files)) {
      if (!f.type.startsWith('image/')) continue
      const r = new FileReader()
      r.onload = () => setImages((xs) => [...xs, String(r.result)])
      r.readAsDataURL(f)
    }
  }

  return (
    <div className="chat">
      <div className="chat-head">
        <Sparkles size={16} className="accent" />
        <strong>Assistant</strong>
        <button className="model-chip" onClick={onOpenSettings} title="Change model / API key">{modelFor('chat') || 'no model'}</button>
        <div className="spacer" />
        <label className="toggle" title="Apply the AI's edits to the document immediately (you can still undo)">
          <input type="checkbox" checked={settings.autoApply} onChange={(e) => setSettings({ autoApply: e.target.checked })} />
          <span>Auto-apply</span>
        </label>
        <button className="icon-btn" title="Clear conversation" onClick={() => { abort.current?.abort(); setMsgs([]) }}><Trash2 size={15} /></button>
      </div>

      <div className="chat-scroll" ref={scroller}>
        {!configured && (
          <div className="chat-setup">
            <Sparkles size={28} className="accent" />
            <h3>Connect a model</h3>
            <p>Paste an API key from OpenRouter, DeepSeek, Qwen, Kimi, GLM, OpenAI, or any OpenAI-compatible provider, or point to a local Ollama.</p>
            <button className="btn primary" onClick={onOpenSettings}><SettingsIcon size={15} /> Open settings</button>
          </div>
        )}
        {configured && msgs.length === 0 && (
          <div className="chat-empty">
            <p className="muted">The assistant sees your whole project: every section, equation, figure and citation. Ask it to draft, revise, fix, cite or explain.</p>
            <div className="quick-grid">
              {QUICK.map((q) => (
                <button key={q.label} className="quick" onClick={() => send(q.prompt)}><q.icon size={15} /> {q.label}</button>
              ))}
            </div>
          </div>
        )}
        {msgs.map((m) => (
          <MessageView key={m.id} m={m} onApply={(i, e) => applyOne(m.id, i, e)}
            onReject={(i) => update(m.id, (x) => ({ ...x, edits: { ...x.edits, [i]: { status: 'rejected' } } }))}
            openFile={openFile} defaultFile={getContext().activeFile} />
        ))}
      </div>

      <div className="chat-input"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); addImageFiles(e.dataTransfer.files) }}>
        {images.length > 0 && (
          <div className="thumbs">
            {images.map((src, i) => (
              <div key={i} className="thumb"><img src={src} alt="" /><button onClick={() => setImages((xs) => xs.filter((_, j) => j !== i))}><X size={12} /></button></div>
            ))}
          </div>
        )}
        <textarea ref={inputRef} rows={3} value={input} placeholder={speech.listening ? 'Listening…' : 'Ask anything, or describe an edit… (Enter to send)'}
          onChange={(e) => setInput(e.target.value)}
          onPaste={(e) => { if (e.clipboardData.files.length) { addImageFiles(e.clipboardData.files); e.preventDefault() } }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(input) } }} />
        <div className="chat-actions">
          <label className="icon-btn" title="Attach an image (whiteboard, handwriting, figure)">
            <ImagePlus size={16} />
            <input type="file" accept="image/*" hidden multiple onChange={(e) => e.target.files && addImageFiles(e.target.files)} />
          </label>
          {speech.supported && (
            <button className={`icon-btn ${speech.listening ? 'rec' : ''}`} title="Voice editing: speak an instruction" onClick={() => (speech.listening ? speech.stop() : speech.start())}>
              {speech.listening ? <MicOff size={16} /> : <Mic size={16} />}
            </button>
          )}
          <div className="spacer" />
          {busy
            ? <button className="btn" onClick={() => abort.current?.abort()}><Square size={13} /> Stop</button>
            : <button className="btn primary" disabled={!input.trim() && !images.length} onClick={() => send(input)}><Send size={14} /> Send</button>}
        </div>
      </div>
    </div>
  )
})

export default ChatPanel

function MessageView({ m, onApply, onReject, openFile, defaultFile }: {
  m: Msg; onApply: (i: number, e: EditBlock) => void; onReject: (i: number) => void
  openFile: (f: string, line?: number) => void; defaultFile: string
}) {
  const [showReasoning, setShowReasoning] = useState(false)
  const [showTool, setShowTool] = useState(false)
  const segs = useMemo(() => (m.role === 'assistant' ? parseSegments(m.content, defaultFile) : []), [m.content, m.role, defaultFile])
  if (m.role === 'user') {
    return (
      <div className="msg user">
        {m.images?.map((src, i) => <img key={i} className="msg-img" src={src} alt="" />)}
        {m.content && <div className="bubble">{m.content}</div>}
      </div>
    )
  }
  if (m.role === 'tool') {
    const n = (m.content.match(/^\[\d+\]/gm) || []).length
    return (
      <div className="msg tool">
        <button className="tool-chip" onClick={() => setShowTool(!showTool)}>
          <Search size={13} /> Searched arXiv · {n} papers {showTool ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>
        {showTool && <pre className="tool-body">{m.content}</pre>}
      </div>
    )
  }
  const pending = Object.entries(m.edits || {}).filter(([, s]) => s.status === 'pending').map(([i]) => Number(i))
  return (
    <div className="msg assistant">
      {m.reasoning && (
        <button className="reasoning-toggle" onClick={() => setShowReasoning(!showReasoning)}>
          {showReasoning ? <ChevronDown size={13} /> : <ChevronRight size={13} />} {m.streaming && !m.content ? 'Thinking…' : 'Thought process'}
        </button>
      )}
      {showReasoning && m.reasoning && <div className="reasoning">{m.reasoning}</div>}
      {m.streaming && !m.content && !m.reasoning && <div className="typing"><span /><span /><span /></div>}
      {segs.map((s, i) => s.kind === 'text'
        ? <div key={i} className="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(s.text.replace(ARXIV_TAG, (_x, q) => `🔎 *Searching arXiv for “${q.trim()}”…*`)) }} />
        : <EditCard key={i} edit={s.edit} partial={!!s.partial} state={m.edits?.[s.index]}
            onApply={() => onApply(s.index, s.edit)} onReject={() => onReject(s.index)} openFile={openFile} />)}
      {pending.length > 1 && !m.streaming && (
        <div className="accept-all">
          <button className="btn primary sm" onClick={() => pending.forEach((i) => { const s = segs.find((x) => x.kind === 'edit' && x.index === i); if (s && s.kind === 'edit') onApply(i, s.edit) })}>
            <Check size={13} /> Accept all {pending.length}
          </button>
          <button className="btn sm" onClick={() => pending.forEach(onReject)}><X size={13} /> Reject all</button>
        </div>
      )}
      {m.error && <div className="msg-error"><AlertTriangle size={14} /> {m.error}</div>}
    </div>
  )
}

function EditCard({ edit, partial, state, onApply, onReject, openFile }: {
  edit: EditBlock; partial: boolean; state?: EditState; onApply: () => void; onReject: () => void; openFile: (f: string) => void
}) {
  const parts = useMemo(() => diffWordsWithSpace(edit.search, edit.replace), [edit.search, edit.replace])
  const isNew = edit.search.trim() === ''
  return (
    <div className={`edit-card ${state?.status || ''}`}>
      <div className="edit-head">
        <button className="link" onClick={() => openFile(edit.file)}><FileText size={13} /> {edit.file}</button>
        <span className="muted">{isNew ? 'append / new' : 'edit'}</span>
        <div className="spacer" />
        {partial && <span className="muted">writing…</span>}
        {!partial && state?.status === 'pending' && (<>
          <button className="btn sm primary" onClick={onApply}><Check size={13} /> Accept</button>
          <button className="btn sm" onClick={onReject}><X size={13} /></button>
        </>)}
        {state?.status === 'applied' && <span className="badge ok"><Check size={12} /> Applied</span>}
        {state?.status === 'rejected' && <span className="badge">Rejected</span>}
        {state?.status === 'failed' && <span className="badge err" title={state.error}><AlertTriangle size={12} /> Failed</span>}
      </div>
      <pre className="diff">{parts.map((p, i) => <span key={i} className={p.added ? 'add' : p.removed ? 'del' : ''}>{p.value}</span>)}</pre>
      {state?.status === 'failed' && (
        <div className="edit-error">{state.error} <button className="link" onClick={onApply}>Retry</button></div>
      )}
    </div>
  )
}
