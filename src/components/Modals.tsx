import { useEffect, useMemo, useRef, useState } from 'react'
import { diffWordsWithSpace } from 'diff'
import { KeyRound, Loader2, CheckCircle2, AlertTriangle, RefreshCw, ExternalLink, Upload, PenTool, Eraser, Trash2, Camera, Sparkles, Check, X, CornerDownLeft } from 'lucide-react'
import { Modal, toast } from './ui'
import { PRESETS, detectPreset, setSettings, useSettings } from '../lib/settings'
import { listModels, streamChat, unfence } from '../lib/ai'
import { VISION_MODES, INLINE_EDIT_SYSTEM, type VisionMode } from '../lib/prompts'
import { renderKatex } from '../lib/markdown'

// ---------------- Settings ----------------
export function SettingsModal({ onClose, serverKey }: { onClose: () => void; serverKey: boolean }) {
  const s = useSettings()
  const [models, setModels] = useState<{ id: string; vision?: boolean }[]>([])
  const [status, setStatus] = useState<{ kind: 'ok' | 'err' | 'busy'; text: string } | null>(null)
  const preset = PRESETS.find((p) => p.id === s.preset) || PRESETS[PRESETS.length - 1]

  const choosePreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id)!
    setSettings({ preset: id, baseUrl: p.baseUrl || s.baseUrl, chatModel: p.chat, fastModel: p.fast, visionModel: p.vision })
    setModels([])
    setStatus(null)
  }

  const onKey = (key: string) => {
    const detected = detectPreset(key)
    if (detected && detected !== s.preset) {
      const p = PRESETS.find((x) => x.id === detected)!
      setSettings({ apiKey: key.trim(), preset: detected, baseUrl: p.baseUrl, chatModel: p.chat, fastModel: p.fast, visionModel: p.vision })
      toast(`Detected a ${p.name} key`, 'info')
    } else setSettings({ apiKey: key.trim() })
  }

  const fetchModels = async () => {
    setStatus({ kind: 'busy', text: 'Fetching models…' })
    try {
      const list = await listModels(s.baseUrl, s.apiKey)
      setModels(list.sort((a, b) => a.id.localeCompare(b.id)))
      setStatus({ kind: 'ok', text: `${list.length} models available` })
    } catch (e: any) { setStatus({ kind: 'err', text: e.message }) }
  }

  const test = async () => {
    setStatus({ kind: 'busy', text: `Testing ${s.chatModel}…` })
    try {
      const t0 = performance.now()
      const out = await streamChat({ kind: 'chat', maxTokens: 400, messages: [{ role: 'user', content: 'Reply with exactly: OpenPrism ready' }] })
      setStatus({ kind: 'ok', text: `Works: “${out.trim().slice(0, 60)}” (${Math.round(performance.now() - t0)} ms)` })
    } catch (e: any) { setStatus({ kind: 'err', text: e.message }) }
  }

  const modelField = (label: string, field: 'chatModel' | 'fastModel' | 'visionModel', hint: string) => (
    <label className="field">
      <span>{label} <em className="muted">{hint}</em></span>
      <input className="input" list={`models-${field}`} value={s[field]} placeholder="model id" onChange={(e) => setSettings({ [field]: e.target.value })} />
      <datalist id={`models-${field}`}>
        {models.filter((m) => field !== 'visionModel' || m.vision !== false).map((m) => <option key={m.id} value={m.id} />)}
      </datalist>
    </label>
  )

  return (
    <Modal title="Settings" onClose={onClose} wide footer={<button className="btn primary" onClick={onClose}>Done</button>}>
      <section className="settings-section">
        <h3><KeyRound size={16} /> AI model: bring your own key</h3>
        <p className="muted">OpenPrism works with any OpenAI-compatible API: DeepSeek, Qwen, Kimi, GLM, MiniMax, OpenRouter, OpenAI, Anthropic, Gemini, Groq, or a local model through Ollama / LM Studio. Your key stays in this browser and is only sent with your own requests.</p>
        <label className="field">
          <span>API key {preset.keyUrl && <a href={preset.keyUrl} target="_blank" rel="noreferrer" className="link">get a key <ExternalLink size={11} /></a>}</span>
          <input className="input mono" type="password" autoComplete="off" spellCheck={false} placeholder={serverKey ? 'Optional: the server has a key configured' : preset.keyHint || 'Paste your API key'}
            value={s.apiKey} onChange={(e) => onKey(e.target.value)} />
        </label>
        <div className="grid2">
          <label className="field">
            <span>Provider</span>
            <select className="input" value={s.preset} onChange={(e) => choosePreset(e.target.value)}>
              {PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Base URL</span>
            <input className="input mono" value={s.baseUrl} placeholder="https://…/v1" onChange={(e) => setSettings({ baseUrl: e.target.value.trim(), preset: PRESETS.find((p) => p.baseUrl === e.target.value.trim())?.id || 'custom' })} />
          </label>
        </div>
        {preset.note && <p className="muted tiny">{preset.note}</p>}
        <div className="grid3">
          {modelField('Chat model', 'chatModel', 'assistant, edits')}
          {modelField('Fast model', 'fastModel', 'autocomplete')}
          {modelField('Vision model', 'visionModel', 'image → LaTeX')}
        </div>
        <div className="row">
          <button className="btn" onClick={fetchModels}><RefreshCw size={14} /> Fetch models</button>
          <button className="btn primary" onClick={test}><Sparkles size={14} /> Test connection</button>
          {status && (
            <span className={`status ${status.kind}`}>
              {status.kind === 'busy' ? <Loader2 size={14} className="spin" /> : status.kind === 'ok' ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
              {status.text}
            </span>
          )}
        </div>
      </section>

      <section className="settings-section">
        <h3>Editor</h3>
        <label className="check"><input type="checkbox" checked={s.ghostText} onChange={(e) => setSettings({ ghostText: e.target.checked })} /> AI autocomplete (ghost text, <kbd>Tab</kbd> to accept). Uses the fast model as you type.</label>
        <label className="check"><input type="checkbox" checked={s.autoApply} onChange={(e) => setSettings({ autoApply: e.target.checked })} /> Apply assistant edits directly (otherwise review each diff)</label>
        <label className="check"><input type="checkbox" checked={s.autoCompile} onChange={(e) => setSettings({ autoCompile: e.target.checked })} /> Recompile automatically after edits</label>
        <div className="grid3">
          <label className="field"><span>Your name (shown to collaborators)</span><input className="input" value={s.userName} onChange={(e) => setSettings({ userName: e.target.value })} /></label>
          <label className="field"><span>Cursor colour</span><input type="color" className="input color" value={s.userColor} onChange={(e) => setSettings({ userColor: e.target.value })} /></label>
          <label className="field"><span>Theme</span>
            <select className="input" value={s.theme} onChange={(e) => setSettings({ theme: e.target.value as any })}><option value="light">Light</option><option value="dark">Dark</option></select>
          </label>
        </div>
        <label className="field"><span>Temperature: {s.temperature.toFixed(1)}</span><input type="range" min={0} max={1.2} step={0.1} value={s.temperature} onChange={(e) => setSettings({ temperature: Number(e.target.value) })} /></label>
      </section>
    </Modal>
  )
}

// ---------------- Image / whiteboard → LaTeX ----------------
export function ImageToLatexModal({ onClose, onInsert, onSaveImage, visionModel }: {
  onClose: () => void
  onInsert: (latex: string, mode: VisionMode) => void
  onSaveImage: (dataUrl: string) => void
  visionModel: string
}) {
  const [tab, setTab] = useState<'upload' | 'draw'>('upload')
  const [mode, setMode] = useState<VisionMode>('equation')
  const [image, setImage] = useState<string | null>(null)
  const [out, setOut] = useState('')
  const [busy, setBusy] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)
  const [tool, setTool] = useState<'pen' | 'eraser'>('pen')
  const ctrl = useRef<AbortController | null>(null)

  useEffect(() => {
    const h = (e: ClipboardEvent) => {
      const f = Array.from(e.clipboardData?.files || []).find((x) => x.type.startsWith('image/'))
      if (f) { readFile(f); setTab('upload') }
    }
    window.addEventListener('paste', h)
    return () => window.removeEventListener('paste', h)
  }, [])

  useEffect(() => {
    if (tab !== 'draw' || !canvas.current) return
    const c = canvas.current
    const ctx = c.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, c.width, c.height)
  }, [tab])

  const readFile = (f: File) => {
    const r = new FileReader()
    r.onload = () => setImage(String(r.result))
    r.readAsDataURL(f)
  }

  const pos = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * canvas.current!.width, y: ((e.clientY - r.top) / r.height) * canvas.current!.height }
  }
  const down = (e: React.PointerEvent) => {
    drawing.current = true
    const ctx = canvas.current!.getContext('2d')!
    const p = pos(e)
    ctx.beginPath(); ctx.moveTo(p.x, p.y)
    canvas.current!.setPointerCapture(e.pointerId)
  }
  const move = (e: React.PointerEvent) => {
    if (!drawing.current) return
    const ctx = canvas.current!.getContext('2d')!
    const p = pos(e)
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'
    ctx.strokeStyle = tool === 'pen' ? '#111' : '#fff'
    ctx.lineWidth = tool === 'pen' ? 4 : 28
    ctx.lineTo(p.x, p.y); ctx.stroke()
  }
  const up = () => { drawing.current = false }
  const clear = () => { const c = canvas.current!; const ctx = c.getContext('2d')!; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height) }

  const convert = async () => {
    const img = tab === 'draw' ? canvas.current!.toDataURL('image/png') : image
    if (!img) return toast('Add an image first', 'info')
    setBusy(true); setOut('')
    ctrl.current = new AbortController()
    try {
      const text = await streamChat({
        kind: 'vision', signal: ctrl.current.signal, temperature: 0,
        messages: [{ role: 'user', content: [{ type: 'text', text: VISION_MODES[mode].prompt }, { type: 'image_url', image_url: { url: img } }] }],
        onDelta: (_d, full) => setOut(unfence(full)),
      })
      setOut(unfence(text))
    } catch (e: any) { if (e.name !== 'AbortError') toast(e.message, 'err') } finally { setBusy(false) }
  }

  const preview = useMemo(() => (mode === 'equation' && out ? renderKatex(out.includes('\\\\') ? `\\begin{aligned}${out}\\end{aligned}` : out) : ''), [out, mode])

  return (
    <Modal wide title="Image → LaTeX" onClose={() => { ctrl.current?.abort(); onClose() }}
      footer={<>
        <span className="muted tiny">Vision model: {visionModel || 'none set (Settings)'}</span>
        <div className="spacer" />
        {image && tab === 'upload' && <button className="btn" onClick={() => onSaveImage(image)}>Add image as figure</button>}
        <button className="btn primary" disabled={!out || busy} onClick={() => onInsert(out, mode)}><CornerDownLeft size={14} /> Insert at cursor</button>
      </>}>
      <div className="i2l">
        <div className="i2l-left">
          <div className="seg">
            <button className={tab === 'upload' ? 'on' : ''} onClick={() => setTab('upload')}><Upload size={13} /> Photo / screenshot</button>
            <button className={tab === 'draw' ? 'on' : ''} onClick={() => setTab('draw')}><PenTool size={13} /> Draw</button>
          </div>
          {tab === 'upload' ? (
            <label className="dropzone" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) readFile(f) }}>
              {image ? <img src={image} alt="" /> : <div className="muted center"><Camera size={28} /><p>Drop a whiteboard photo, handwritten notes, a screenshot of an equation, table or diagram.<br />Or paste (⌘V) or click to choose. On a phone you can take a photo.</p></div>}
              <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => e.target.files?.[0] && readFile(e.target.files[0])} />
            </label>
          ) : (
            <div className="draw">
              <canvas ref={canvas} width={900} height={420} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up} />
              <div className="row">
                <button className={`btn sm ${tool === 'pen' ? 'primary' : ''}`} onClick={() => setTool('pen')}><PenTool size={13} /> Pen</button>
                <button className={`btn sm ${tool === 'eraser' ? 'primary' : ''}`} onClick={() => setTool('eraser')}><Eraser size={13} /> Eraser</button>
                <button className="btn sm" onClick={clear}><Trash2 size={13} /> Clear</button>
              </div>
            </div>
          )}
          <div className="row">
            <div className="seg">
              {(Object.keys(VISION_MODES) as VisionMode[]).map((m) => <button key={m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>{VISION_MODES[m].label}</button>)}
            </div>
            <div className="spacer" />
            <button className="btn primary" disabled={busy} onClick={convert}>{busy ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />} Convert</button>
          </div>
        </div>
        <div className="i2l-right">
          <textarea className="input mono" rows={12} value={out} onChange={(e) => setOut(e.target.value)} placeholder="LaTeX appears here. You can edit it before inserting." />
          {preview && <div className="katex-preview" dangerouslySetInnerHTML={{ __html: preview }} />}
        </div>
      </div>
    </Modal>
  )
}

// ---------------- Inline edit (⌘K) ----------------
export function InlineEdit({ pos, selection, context, onAccept, onClose }: {
  pos: { left: number; top: number }
  selection: string
  context: { before: string; after: string; file: string }
  onAccept: (text: string) => void
  onClose: () => void
}) {
  const [instr, setInstr] = useState('')
  const [out, setOut] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const ctrl = useRef<AbortController | null>(null)
  const inp = useRef<HTMLInputElement>(null)
  useEffect(() => { inp.current?.focus() }, [])
  useEffect(() => () => ctrl.current?.abort(), [])

  const run = async (instruction = instr) => {
    if (!instruction.trim()) return
    setBusy(true); setOut('')
    ctrl.current = new AbortController()
    const empty = !selection.trim()
    try {
      const text = await streamChat({
        kind: 'chat', signal: ctrl.current.signal,
        messages: [
          { role: 'system', content: INLINE_EDIT_SYSTEM + (empty ? '\nThe selection is empty: output new text to insert at the cursor.' : '') },
          { role: 'user', content: `File: ${context.file}\n\n<before>\n${context.before}\n</before>\n<selection>\n${selection}\n</selection>\n<after>\n${context.after}\n</after>\n\nInstruction: ${instruction}` },
        ],
        onDelta: (_d, full) => setOut(unfence(full)),
      })
      setOut(unfence(text))
    } catch (e: any) { if (e.name !== 'AbortError') { toast(e.message, 'err'); setOut(null) } } finally { setBusy(false) }
  }

  const diff = useMemo(() => (out != null ? diffWordsWithSpace(selection, out) : []), [out, selection])
  const presets = selection.trim()
    ? ['Make it more concise', 'Improve clarity and flow', 'Fix grammar', 'Make more formal', 'Convert to a LaTeX table', 'Turn into an itemize list']
    : ['Write the next paragraph', 'Add a figure environment', 'Insert an align* with the derivation']

  return (
    <div className="inline-edit" style={{ left: pos.left, top: pos.top }} onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}>
      <div className="ie-row">
        <Sparkles size={15} className="accent" />
        <input ref={inp} className="ie-input" placeholder={selection.trim() ? 'Edit selection: describe the change…' : 'Generate at cursor…'} value={instr}
          onChange={(e) => setInstr(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && out && !busy && (e.metaKey || e.ctrlKey)) onAccept(out)
            else if (e.key === 'Enter') run()
          }} />
        {busy && <Loader2 size={15} className="spin" />}
        <button className="icon-btn" onClick={onClose}><X size={15} /></button>
      </div>
      {out == null && (
        <div className="ie-presets">{presets.map((p) => <button key={p} className="chip" onClick={() => { setInstr(p); run(p) }}>{p}</button>)}</div>
      )}
      {out != null && (
        <>
          <pre className="diff ie-diff">{diff.map((p, i) => <span key={i} className={p.added ? 'add' : p.removed ? 'del' : ''}>{p.value}</span>)}</pre>
          <div className="row-end">
            <button className="btn sm" onClick={() => run()}>Retry</button>
            <button className="btn sm" onClick={onClose}><X size={13} /> Reject</button>
            <button className="btn sm primary" disabled={busy} onClick={() => onAccept(out)}><Check size={13} /> Accept <kbd>⌘↵</kbd></button>
          </div>
        </>
      )}
    </div>
  )
}
