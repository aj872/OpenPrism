import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as Y from 'yjs'
import type { EditorView } from '@codemirror/view'
import {
  ArrowLeft, Play, Loader2, Share2, Download, Settings as SettingsIcon, Sparkles, Files, ListTree, BookOpen, MessageSquare,
  History, ImagePlus, AlertTriangle, CheckCircle2, Moon, Sun, MessageSquarePlus, Crosshair, PanelRightClose, Wand2, Wifi, WifiOff, FileArchive,
  ChevronUp, ChevronDown, Send,
} from 'lucide-react'
import { api, BROWSER_MODE, type CompileResult, type FileEntry, type Paper, type ProjectMeta, type ServerConfig } from '../lib/api'
import { ProjectSession, applyToYText, type Comment, type Peer } from '../lib/collab'
import { useSettings, setSettings, aiConfigured, getSettings } from '../lib/settings'
import { planEdit, type EditBlock } from '../lib/edits'
import { outline, documentOrder, labels as findLabels, bibEntries, bibFile, wordCount, makeUniqueKey } from '../lib/latex'
import type { ProjectContext, VisionMode } from '../lib/prompts'
import CodeEditor, { gotoLine } from './CodeEditor'
import PdfViewer, { type PdfViewerHandle } from './PdfViewer'
import ChatPanel, { type ChatHandle } from './ChatPanel'
import FileTree from './FileTree'
import { OutlinePanel, LiteraturePanel, CommentsPanel, HistoryPanel } from './Panels'
import { SettingsModal, ImageToLatexModal, InlineEdit } from './Modals'
import { askText, askConfirm, toast } from './ui'

type LeftTab = 'files' | 'outline' | 'lit' | 'comments' | 'history'

export default function Workspace({ projectId, config, onBack }: { projectId: string; config: ServerConfig | null; onBack: () => void }) {
  const settings = useSettings()
  const [meta, setMeta] = useState<ProjectMeta | null>(null)
  const [files, setFiles] = useState<FileEntry[]>([])
  const [session, setSession] = useState<ProjectSession | null>(null)
  const [ready, setReady] = useState(false)
  const [connected, setConnected] = useState(true)
  const [active, setActive] = useState<string>('')
  const [left, setLeft] = useState<LeftTab | null>('files')
  const [chatOpen, setChatOpen] = useState(true)
  const [showSettings, setShowSettings] = useState(false)
  const [showImage, setShowImage] = useState(false)
  const [compiling, setCompiling] = useState(false)
  const [result, setResult] = useState<CompileResult | null>(null)
  const [pdfSrc, setPdfSrc] = useState<string | null>(null)
  const [logOpen, setLogOpen] = useState(false)
  const [rev, setRev] = useState(0) // bumps when any text changes (throttled)
  const [peers, setPeers] = useState<Peer[]>([])
  const [comments, setComments] = useState<Comment[]>([])
  const [draft, setDraft] = useState<{ file: string; from: number; to: number; quote: string } | null>(null)
  const [activeComment, setActiveComment] = useState<string | null>(null)
  const [inline, setInline] = useState<{ pos: { left: number; top: number }; from: number; to: number; text: string; before: string; after: string } | null>(null)
  const [split, setSplit] = useState(() => Number(localStorage.getItem('openprism.split') || 0.5))
  const [historyKey, setHistoryKey] = useState(0)
  const [floatPrompt, setFloatPrompt] = useState('')
  const viewRef = useRef<EditorView | null>(null)
  const [, setViewTick] = useState(0)
  const pdfRef = useRef<PdfViewerHandle>(null)
  const chatRef = useRef<ChatHandle>(null)
  const editorCol = useRef<HTMLDivElement>(null)
  const pendingJump = useRef<{ file: string; line?: number; pos?: number } | null>(null)
  const compileTimer = useRef<any>(null)
  const lastSel = useRef<{ from: number; to: number; line: number }>({ from: 0, to: 0, line: 1 })
  const serverKey = !!config?.hasServerKey
  const aiReady = aiConfigured(settings, serverKey)

  // ---- load project + connect ----
  useEffect(() => {
    let s: ProjectSession | null = null
    let cancelled = false
    api.project(projectId).then(async (p) => {
      if (cancelled) return
      setMeta(p)
      setFiles(p.files)
      document.title = `${p.name} · OpenPrism`
      s = new ProjectSession(projectId)
      setSession(s)
      const lastFile = localStorage.getItem(`openprism.active.${projectId}`)
      setActive(lastFile && p.files.some((f) => f.path === lastFile) ? lastFile : p.mainFile)
      await s.synced
      if (cancelled) return
      setReady(true)
      api.pdfUrl(projectId).then((u) => { if (u) setPdfSrc(u) })
      compile()
    }).catch((e) => { toast(e.message, 'err'); onBack() })
    return () => { cancelled = true; s?.destroy() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId])

  // ---- live updates from the shared doc ----
  useEffect(() => {
    if (!session) return
    const doc = session.doc
    let t: any
    const onUpdate = (_u: Uint8Array, origin: any) => {
      clearTimeout(t)
      t = setTimeout(() => setRev((r) => r + 1), 250)
      // Auto-compile on any edit (local, remote or AI).
      if (getSettings().autoCompile && origin !== 'server-tree') {
        clearTimeout(compileTimer.current)
        compileTimer.current = setTimeout(() => compile(true), 2200)
      }
    }
    doc.on('update', onUpdate)
    const onTree = () => api.files(projectId).then(setFiles).catch(() => {})
    session.meta.observe(onTree)
    const onComments = () => setComments(session.comments.toArray())
    session.comments.observe(onComments)
    onComments()
    const onAw = () => setPeers(session.peers())
    session.awareness.on('change', onAw)
    const onStatus = (e: { status: string }) => setConnected(e.status === 'connected')
    session.provider?.on('status', onStatus)
    return () => {
      doc.off('update', onUpdate); session.meta.unobserve(onTree); session.comments.unobserve(onComments)
      session.awareness.off('change', onAw); session.provider?.off('status', onStatus); clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, projectId])

  useEffect(() => { session?.setUser(settings.userName, settings.userColor) }, [session, settings.userName, settings.userColor])
  useEffect(() => {
    if (!active) return
    session?.setFile(active)
    localStorage.setItem(`openprism.active.${projectId}`, active)
  }, [session, active, projectId])

  // ---- derived project data ----
  const textFiles = useMemo(() => files.filter((f) => f.text).map((f) => f.path), [files])
  const allText = useCallback((): Record<string, string> => {
    const out: Record<string, string> = {}
    if (!session) return out
    for (const p of textFiles) out[p] = session.read(p)
    return out
  }, [session, textFiles])
  const derived = useMemo(() => {
    if (!ready || !meta) return { outline: [], words: 0, labels: [], bib: [], order: [] as string[] }
    const t = allText()
    const order = documentOrder(t, meta.mainFile)
    return {
      order,
      outline: outline(t, order),
      words: order.reduce((n, f) => n + wordCount(t[f] || ''), 0),
      labels: findLabels(t).map((l) => l.key),
      bib: bibEntries(t),
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev, ready, meta, allText])
  const derivedRef = useRef(derived)
  derivedRef.current = derived

  const activeIsText = files.find((f) => f.path === active)?.text ?? active.endsWith('.tex')
  const ytext: Y.Text | null = useMemo(() => (session && active && activeIsText ? session.text(active) : null), [session, active, activeIsText])

  // ---- compile ----
  const compiling_ = useRef(false)
  const compile = useCallback(async (auto = false) => {
    if (compiling_.current) { if (!auto) toast('Already compiling…'); return }
    clearTimeout(compileTimer.current)
    compiling_.current = true
    setCompiling(true)
    try {
      const r = await api.compile(projectId)
      setResult(r)
      if (r.pdf) { setPdfSrc(await api.pdfUrl(projectId)); setHistoryKey((k) => k + 1) }
      if (!r.ok && !auto) setLogOpen(true)
    } catch (e: any) {
      toast(`Compile failed: ${e.message}`, 'err')
    } finally {
      compiling_.current = false
      setCompiling(false)
    }
  }, [projectId])

  // ---- navigation ----
  const openFile = useCallback((file: string, line?: number) => {
    const f = files.find((x) => x.path === file) || files.find((x) => x.path.endsWith('/' + file) || x.path === file + '.tex')
    if (!f) return toast(`File not found: ${file}`, 'err')
    if (line) pendingJump.current = { file: f.path, line }
    setActive(f.path)
    if (f.path === active && line && viewRef.current) { gotoLine(viewRef.current, line); pendingJump.current = null }
  }, [files, active])

  const onView = useCallback((v: EditorView | null) => {
    viewRef.current = v
    setViewTick((x) => x + 1)
    if (v) {
      const j = pendingJump.current
      if (j && j.file === active) {
        requestAnimationFrame(() => {
          if (j.line) gotoLine(v, j.line)
          else if (j.pos != null) { v.dispatch({ selection: { anchor: Math.min(j.pos, v.state.doc.length) }, scrollIntoView: true }); v.focus() }
        })
        pendingJump.current = null
      }
    }
  }, [active])

  const inverseSync = async (page: number, x: number, y: number) => {
    const r = await api.syncInverse(projectId, page, x, y).catch(() => null)
    if (r) openFile(r.file, r.line)
    else toast('No source location for that spot (recompile and try again)')
  }
  const forwardSync = async () => {
    const r = await api.syncForward(projectId, active, lastSel.current.line).catch(() => null)
    if (r) pdfRef.current?.scrollTo(r.page, r.y)
    else toast('Compile first to sync with the PDF')
  }

  // ---- AI edit application ----
  const resolveFile = (name: string) => {
    const n = name.replace(/^\.?\//, '')
    if (files.some((f) => f.path === n)) return n
    const m = files.filter((f) => f.path.endsWith('/' + n) || f.path.split('/').pop() === n)
    return m.length === 1 ? m[0].path : n
  }

  const applyEdit = useCallback(async (e: EditBlock) => {
    if (!session) return { ok: false, error: 'Not connected' }
    const file = resolveFile(e.file)
    const exists = files.some((f) => f.path === file)
    if (!exists) {
      if (e.search.trim()) return { ok: false, error: `File ${file} does not exist` }
      try { await api.createFile(projectId, file, e.replace); toast(`Created ${file}`, 'ok'); return { ok: true } } catch (err: any) { return { ok: false, error: err.message } }
    }
    const t = session.text(file)
    const plan = planEdit(t.toString(), { ...e, file })
    if (!plan.ok) return plan
    applyToYText(t, plan.from, plan.to, plan.insert)
    const line = t.toString().slice(0, plan.from).split('\n').length
    if (file !== active) { pendingJump.current = { file, line }; setActive(file) }
    else if (viewRef.current) gotoLine(viewRef.current, line)
    return { ok: true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, files, active, projectId])

  const getContext = useCallback((): ProjectContext => {
    const v = viewRef.current
    const sel = v ? v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to) : ''
    return {
      name: meta?.name || '',
      mainFile: meta?.mainFile || 'main.tex',
      files: allText(),
      binaryFiles: files.filter((f) => !f.text).map((f) => f.path),
      activeFile: active,
      cursorLine: lastSel.current.line,
      selection: sel,
      diagnostics: result?.diagnostics,
    }
  }, [meta, allText, files, active, result])

  const ask = (prompt: string) => {
    setChatOpen(true)
    setTimeout(() => chatRef.current?.send(prompt), 50)
  }

  // ---- helpers to insert text / packages ----
  const insertAtCursor = (text: string) => {
    const v = viewRef.current
    if (!v) { navigator.clipboard.writeText(text); toast('Copied to clipboard (open a .tex file to insert)'); return }
    const { from, to } = v.state.selection.main
    v.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, scrollIntoView: true })
    v.focus()
  }

  const ensurePackage = (pkg: string) => {
    if (!session || !meta) return
    const t = session.text(meta.mainFile)
    const s = t.toString()
    if (new RegExp(`\\\\usepackage(\\[[^\\]]*\\])?\\{[^}]*\\b${pkg}\\b`).test(s) || (pkg === 'graphicx' && /documentclass[^\n]*\{beamer\}/.test(s))) return
    const m = s.match(/\\documentclass(\[[^\]]*\])?\{[^}]*\}[^\n]*\n/)
    const at = m ? m.index! + m[0].length : 0
    applyToYText(t, at, at, `\\usepackage{${pkg}}\n`)
    toast(`Added \\usepackage{${pkg}}`, 'info')
  }

  // ---- citations ----
  const addBib = (bibtex: string): string | null => {
    if (!session || !meta) return null
    const t = allText()
    let key = bibtex.match(/@\w+\s*\{\s*([^,\s]+)/)?.[1] || null
    if (!key) { toast('Could not read the BibTeX key', 'err'); return null }
    const existing = new Set(derivedRef.current.bib.map((b) => b.key))
    // Same paper already present (same key + same title) → reuse.
    const title = bibtex.match(/title\s*=\s*[{"](.+?)[}"]\s*,?\n/i)?.[1]?.toLowerCase()
    const dup = derivedRef.current.bib.find((b) => b.key === key || (title && b.title?.toLowerCase() === title.replace(/[{}]/g, '')))
    if (dup) return dup.key
    const unique = makeUniqueKey(key, existing)
    if (unique !== key) { bibtex = bibtex.replace(key, unique); key = unique }
    const bf = bibFile(t, meta.mainFile)
    if (bf in t) {
      const bt = session.text(bf)
      const cur = bt.toString()
      applyToYText(bt, cur.length, cur.length, (cur.endsWith('\n') || !cur ? '' : '\n') + '\n' + bibtex.trim() + '\n')
    } else {
      api.createFile(projectId, bf, bibtex.trim() + '\n')
    }
    // Make sure the document prints a bibliography.
    const main = session.text(meta.mainFile)
    const ms = main.toString()
    if (!/\\bibliography\{|\\addbibresource|\\printbibliography/.test(ms) && ms.includes('\\end{document}')) {
      const at = ms.lastIndexOf('\\end{document}')
      applyToYText(main, at, at, `\\bibliographystyle{plain}\n\\bibliography{${bf.replace(/\.bib$/, '')}}\n\n`)
    }
    toast(`Added ${key} to ${bf}`, 'ok')
    return key
  }

  const cite = (p: Paper) => {
    const key = addBib(p.bibtex)
    if (!key) return
    if (viewRef.current && active.endsWith('.tex')) insertAtCursor(`~\\cite{${key}}`)
  }

  // ---- comments ----
  const commentRanges = useMemo(() => {
    if (!session || !ytext) return []
    const out: { from: number; to: number; id: string; active: boolean }[] = []
    for (const c of comments) {
      if (c.file !== active || c.resolved) continue
      const a = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(c.anchor.start), session.doc)
      const b = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(c.anchor.end), session.doc)
      if (a && b && b.index > a.index) out.push({ from: a.index, to: b.index, id: c.id, active: c.id === activeComment })
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comments, active, activeComment, rev, ytext, session])

  const startComment = (v: EditorView) => {
    const { from, to } = v.state.selection.main
    if (from === to) return toast('Select some text to comment on')
    setDraft({ file: active, from, to, quote: v.state.sliceDoc(from, to) })
    setLeft('comments')
  }
  const submitComment = (text: string) => {
    if (!draft || !session || !text.trim()) return
    const t = session.text(draft.file)
    const c: Comment = {
      id: Math.random().toString(36).slice(2, 10), file: draft.file, quote: draft.quote, text: text.trim(),
      anchor: { start: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(t, draft.from)), end: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(t, draft.to, -1)) },
      author: settings.userName, color: settings.userColor, createdAt: Date.now(), replies: [],
    }
    session.comments.push([c])
    setDraft(null)
    setActiveComment(c.id)
  }
  const selectComment = (c: Comment) => {
    setActiveComment(c.id)
    if (!session) return
    const a = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(c.anchor.start), session.doc)
    if (!a) return
    if (c.file !== active) { pendingJump.current = { file: c.file, pos: a.index }; setActive(c.file) }
    else if (viewRef.current) { viewRef.current.dispatch({ selection: { anchor: a.index }, scrollIntoView: true }) }
  }

  // ---- inline edit (⌘K) ----
  const openInline = (v: EditorView) => {
    if (!aiReady) { setShowSettings(true); return }
    const { from, to } = v.state.selection.main
    const coords = v.coordsAtPos(to) || v.coordsAtPos(from)
    const host = editorCol.current!.getBoundingClientRect()
    const top = coords ? Math.min(coords.bottom - host.top + 6, host.height - 260) : 60
    setInline({
      pos: { left: Math.max(12, Math.min((coords?.left ?? host.left) - host.left - 20, host.width - 520)), top: Math.max(10, top) },
      from, to, text: v.state.sliceDoc(from, to),
      before: v.state.sliceDoc(Math.max(0, from - 2500), from), after: v.state.sliceDoc(to, Math.min(v.state.doc.length, to + 1200)),
    })
  }
  const acceptInline = (text: string) => {
    const v = viewRef.current
    if (!v || !inline) return setInline(null)
    let { from, to } = inline
    if (v.state.sliceDoc(from, to) !== inline.text) {
      const idx = v.state.doc.toString().indexOf(inline.text)
      if (idx < 0) { toast('The selected text changed; edit not applied', 'err'); return setInline(null) }
      from = idx; to = idx + inline.text.length
    }
    v.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from, head: from + text.length } })
    v.focus()
    setInline(null)
  }

  // ---- file operations ----
  const newFile = async (dir: string) => {
    const name = await askText('New file', { placeholder: 'section.tex, refs.bib, figures/plot.tikz…', value: dir ? dir + '/' : '', ok: 'Create' })
    if (!name) return
    const content = name.endsWith('.tex') ? `% ${name}\n` : ''
    try { await api.createFile(projectId, name, content); setFiles(await api.files(projectId)); pendingJump.current = null; setActive(name) } catch (e: any) { toast(e.message, 'err') }
  }
  const newFolder = async (dir: string) => {
    const name = await askText('New folder', { placeholder: 'sections', value: dir ? dir + '/' : '', ok: 'Create' })
    if (!name) return
    try { await api.createFile(projectId, `${name.replace(/\/$/, '')}/new.tex`, '% new file\n'); setFiles(await api.files(projectId)) } catch (e: any) { toast(e.message, 'err') }
  }
  const upload = async (dir: string, list: FileList) => {
    for (const f of Array.from(list)) {
      const path = (dir ? dir + '/' : '') + f.name
      try { await api.upload(projectId, path, f) } catch (e: any) { toast(`${f.name}: ${e.message}`, 'err') }
    }
    setFiles(await api.files(projectId))
    toast(`Uploaded ${list.length} file${list.length > 1 ? 's' : ''}`, 'ok')
  }
  const rename = async (path: string, dest?: string) => {
    const to = dest ?? await askText('Rename / move', { value: path, ok: 'Rename' })
    if (!to || to === path) return
    try {
      await api.rename(projectId, path, to)
      if (dest) toast(`Moved to ${to}. Update any \\input or \\includegraphics paths that point to it.`, 'ok')
      setFiles(await api.files(projectId))
      if (active === path || active.startsWith(path + '/')) setActive(to + active.slice(path.length))
      setMeta(await api.project(projectId))
    } catch (e: any) { toast(e.message, 'err') }
  }
  const del = async (path: string) => {
    if (!(await askConfirm(`Delete ${path}?`, 'Restore it later from History if needed.', { danger: true, ok: 'Delete' }))) return
    try {
      await api.deleteFile(projectId, path)
      const next = await api.files(projectId)
      setFiles(next)
      if (active === path || active.startsWith(path + '/')) setActive(meta?.mainFile || next[0]?.path || '')
    } catch (e: any) { toast(e.message, 'err') }
  }
  const setMain = async (path: string) => { setMeta(await api.updateProject(projectId, { mainFile: path })); toast(`${path} is now the main document`, 'ok'); compile() }
  const renameProject = async () => {
    const name = await askText('Rename project', { value: meta?.name, ok: 'Rename' })
    if (name) { setMeta(await api.updateProject(projectId, { name })); document.title = `${name} · OpenPrism` }
  }

  // ---- image → LaTeX ----
  const insertVision = (latex: string, mode: VisionMode) => {
    let text = latex.trim()
    if (mode === 'equation') text = text.includes('\\\\') ? `\\begin{align}\n${text}\n\\end{align}\n` : `\\begin{equation}\n  ${text}\n\\end{equation}\n`
    if (mode === 'equation' || /\\begin\{align/.test(text)) ensurePackage('amsmath')
    if (/tikzpicture/.test(text)) {
      ensurePackage('tikz')
      const libs = text.match(/usetikzlibrary\{([^}]+)\}/)?.[1]
      if (libs && session && meta) {
        const t = session.text(meta.mainFile); const s = t.toString()
        if (!s.includes(`\\usetikzlibrary{${libs}}`)) { const i = s.indexOf('\\begin{document}'); if (i > 0) applyToYText(t, i, i, `\\usetikzlibrary{${libs}}\n`) }
      }
      if (!/\\begin\{figure/.test(text)) text = `\\begin{figure}[t]\n  \\centering\n${text}\n  \\caption{TODO}\n  \\label{fig:todo}\n\\end{figure}\n`
    }
    if (/\\toprule|\\midrule/.test(text)) ensurePackage('booktabs')
    insertAtCursor(text)
    setShowImage(false)
    toast('Inserted', 'ok')
  }
  const saveImageAsFigure = async (dataUrl: string) => {
    const blob = await (await fetch(dataUrl)).blob()
    const ext = blob.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png'
    const name = `figures/image-${Date.now().toString(36)}.${ext}`
    await api.upload(projectId, name, blob)
    setFiles(await api.files(projectId))
    ensurePackage('graphicx')
    insertAtCursor(`\\begin{figure}[t]\n  \\centering\n  \\includegraphics[width=0.8\\linewidth]{${name}}\n  \\caption{TODO}\n  \\label{fig:${name.split('/').pop()!.split('.')[0]}}\n\\end{figure}\n`)
    setShowImage(false)
  }

  // ---- global shortcuts ----
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 'j') { e.preventDefault(); setChatOpen((o) => { if (!o) setTimeout(() => chatRef.current?.focus(), 50); return !o }) }
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); compile() }
      if (mod && e.shiftKey && e.key.toLowerCase() === 'e') { e.preventDefault(); setShowImage(true) }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [compile])

  // ---- split resize ----
  const dragSplit = (e: React.PointerEvent) => {
    const container = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect()
    const move = (ev: PointerEvent) => {
      const r = Math.min(0.8, Math.max(0.2, (ev.clientX - container.left) / container.width))
      setSplit(r)
      localStorage.setItem('openprism.split', String(r))
    }
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); document.body.classList.remove('resizing') }
    document.body.classList.add('resizing')
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const errors = result?.diagnostics.filter((d) => d.severity === 'error') || []
  const warnings = result?.diagnostics.filter((d) => d.severity === 'warning') || []
  const peersByFile = useMemo(() => {
    const m: Record<string, { name: string; color: string }[]> = {}
    for (const p of peers) if (p.file) (m[p.file] ||= []).push(p)
    return m
  }, [peers])

  const handlers = {
    onCompile: () => compile(),
    onInlineEdit: openInline,
    onComment: startComment,
    onSelection: (v: EditorView) => {
      const { from, to, head } = v.state.selection.main
      lastSel.current = { from, to, line: v.state.doc.lineAt(head).number }
    },
    getCompletionData: () => ({
      labels: derivedRef.current.labels,
      cites: derivedRef.current.bib.map((b) => ({ key: b.key, detail: [b.author?.split(' and ')[0]?.split(',')[0], b.year].filter(Boolean).join(' ') })),
      files: files.map((f) => f.path),
    }),
  }

  if (!meta) return <div className="center-screen"><Loader2 className="spin" /></div>

  const selectionText = viewRef.current ? viewRef.current.state.sliceDoc(viewRef.current.state.selection.main.from, viewRef.current.state.selection.main.to) : ''

  return (
    <div className={`workspace ${chatOpen ? 'with-chat' : ''}`}>
      {/* ---------- Top bar ---------- */}
      <header className="topbar">
        <button className="icon-btn" title="All projects" onClick={onBack}><ArrowLeft size={18} /></button>
        <div className="logo-mark sm" />
        <button className="project-name" onClick={renameProject} title="Rename">{meta.name}</button>
        <span className="muted tiny main-file" title="Main document">{meta.mainFile}</span>
        <div className="spacer" />
        <div className="peers">
          {peers.slice(0, 6).map((p) => <span key={p.clientId} className="avatar" style={{ background: p.color }} title={`${p.name}${p.file ? ' · ' + p.file : ''}`}>{p.name.replace('Anonymous ', '')[0]}</span>)}
          <span className="avatar me" style={{ background: settings.userColor }} title={`You (${settings.userName})`}>{settings.userName.replace('Anonymous ', '')[0]}</span>
        </div>
        <button className="btn ghost" title="Convert a photo, whiteboard, handwriting or drawing to LaTeX (⌘⇧E)" onClick={() => (aiReady ? setShowImage(true) : setShowSettings(true))}><ImagePlus size={16} /> Image → LaTeX</button>
        {!BROWSER_MODE && <button className="btn ghost" title="Copy link: anyone who can reach this server can edit with you in real time"
          onClick={() => { navigator.clipboard.writeText(location.href); toast('Link copied: share it with co-authors on this server', 'ok') }}><Share2 size={16} /> Share</button>}
        <button className="icon-btn" title="Download source (.zip)" onClick={() => api.downloadZip(projectId, meta.name)}><FileArchive size={17} /></button>
        <button className="icon-btn" title="Toggle theme" onClick={() => setSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}>{settings.theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}</button>
        <button className="icon-btn" title="Settings & API key" onClick={() => setShowSettings(true)}><SettingsIcon size={17} /></button>
        <button className={`btn compile ${compiling ? 'busy' : ''}`} onClick={() => compile()} title="Compile (⌘S / ⌘↵)">
          {compiling ? <Loader2 size={15} className="spin" /> : <Play size={15} />} {compiling ? 'Compiling' : 'Compile'}
        </button>
        <button className={`btn ${chatOpen ? 'ai-on' : 'ai'}`} onClick={() => setChatOpen(!chatOpen)} title="AI assistant (⌘J)"><Sparkles size={16} /> AI</button>
      </header>

      <div className="main">
        {/* ---------- Rail ---------- */}
        <nav className="rail">
          {([
            ['files', Files, 'Files'], ['outline', ListTree, 'Outline'], ['lit', BookOpen, 'Literature & citations'],
            ['comments', MessageSquare, 'Comments'], ['history', History, 'History'],
          ] as const).map(([id, Icon, label]) => (
            <button key={id} className={`rail-btn ${left === id ? 'on' : ''}`} title={label} onClick={() => setLeft(left === id ? null : id)}>
              <Icon size={19} />
              {id === 'comments' && comments.filter((c) => !c.resolved).length > 0 && <span className="dot-count">{comments.filter((c) => !c.resolved).length}</span>}
            </button>
          ))}
        </nav>

        {/* ---------- Sidebar ---------- */}
        {left && (
          <aside className="sidebar">
            {left === 'files' && <FileTree files={files} active={active} mainFile={meta.mainFile} peersByFile={peersByFile} onOpen={(p) => setActive(p)}
              onNewFile={newFile} onNewFolder={newFolder} onUpload={upload} onRename={(p) => rename(p)} onMove={(p, to) => rename(p, to)} onDelete={del} onSetMain={setMain} />}
            {left === 'outline' && <OutlinePanel items={derived.outline} words={derived.words} onJump={openFile} />}
            {left === 'lit' && <LiteraturePanel aiReady={aiReady} existingKeys={new Set(derived.bib.map((b) => b.key))} onCite={cite} onAddBib={(b) => addBib(b)}
              getSnippet={() => {
                const v = viewRef.current
                if (!v) return ''
                const pos = v.state.selection.main.head
                const doc = v.state.doc.toString()
                const start = Math.max(doc.lastIndexOf('\\section', pos), 0)
                const next = doc.indexOf('\\section', pos)
                return doc.slice(start, next > 0 ? next : start + 6000)
              }} />}
            {left === 'comments' && <CommentsPanel comments={comments} draft={draft} activeId={activeComment} onSubmitDraft={submitComment} onCancelDraft={() => setDraft(null)}
              onSelect={selectComment}
              onReply={(c, text) => session?.updateComment(c.id, { replies: [...c.replies, { author: settings.userName, color: settings.userColor, text, createdAt: Date.now() }] })}
              onResolve={(c, r) => session?.updateComment(c.id, { resolved: r })}
              onDelete={(c) => session?.deleteComment(c.id)}
              onAskAI={(c) => ask(`A collaborator left this comment on ${c.file} about the text “${c.quote}”:\n\n${c.text}${c.replies.map((r) => `\n${r.author}: ${r.text}`).join('')}\n\nAddress it with edits.`)} />}
            {left === 'history' && <HistoryPanel projectId={projectId} currentFiles={allText} refreshKey={historyKey} />}
          </aside>
        )}

        {/* ---------- Editor + PDF ---------- */}
        <div className="panes">
          <section className="editor-col" ref={editorCol} style={{ flexBasis: `${split * 100}%` }}
            onClick={(e) => { const id = (e.target as HTMLElement).closest('[data-comment]')?.getAttribute('data-comment'); if (id) { setActiveComment(id); setLeft('comments') } }}>
            <div className="editor-tabs">
              <span className="file-pill">{active}</span>
              <div className="spacer" />
              {activeIsText && <>
                <button className="icon-btn" title="Comment on selection (⌘⌥M)" onClick={() => viewRef.current && startComment(viewRef.current)}><MessageSquarePlus size={15} /></button>
                <button className="icon-btn" title="AI edit selection (⌘K)" onClick={() => viewRef.current && openInline(viewRef.current)}><Wand2 size={15} /></button>
                <button className="icon-btn" title="Show this line in the PDF" onClick={forwardSync}><Crosshair size={15} /></button>
              </>}
            </div>
            <div className="editor-wrap">
              {!ready && <div className="center-screen"><Loader2 className="spin" /></div>}
              {ready && ytext && session && (
                <CodeEditor key={active} ytext={ytext} awareness={session.awareness} path={active} dark={settings.theme === 'dark'}
                  diagnostics={result?.diagnostics || []} commentRanges={commentRanges} handlers={handlers} onView={onView} />
              )}
              {ready && !activeIsText && active && (
                <div className="binary-view">
                  <RawPreview projectId={projectId} path={active} />
                </div>
              )}
              {inline && (
                <InlineEdit pos={inline.pos} selection={inline.text} context={{ before: inline.before, after: inline.after, file: active }}
                  onAccept={acceptInline} onClose={() => { setInline(null); viewRef.current?.focus() }} />
              )}
              {!chatOpen && (
                <div className="float-prompt">
                  <Sparkles size={15} className="accent" />
                  <input placeholder={selectionText ? 'Ask about or edit the selection…' : 'Ask AI anything about your paper…  ⌘J'} value={floatPrompt}
                    onChange={(e) => setFloatPrompt(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && floatPrompt.trim()) { ask(floatPrompt); setFloatPrompt('') } }} />
                  <button className="icon-btn" disabled={!floatPrompt.trim()} onClick={() => { ask(floatPrompt); setFloatPrompt('') }}><Send size={14} /></button>
                </div>
              )}
            </div>
            {/* Problems drawer */}
            <div className={`problems ${logOpen ? 'open' : ''}`}>
              <button className="problems-head" onClick={() => setLogOpen(!logOpen)}>
                {result ? (result.ok ? <CheckCircle2 size={14} className="ok" /> : <AlertTriangle size={14} className="err" />) : null}
                <span>{errors.length} error{errors.length === 1 ? '' : 's'}, {warnings.length} warning{warnings.length === 1 ? '' : 's'}</span>
                {result && <span className="muted tiny">· {(result.durationMs / 1000).toFixed(1)}s</span>}
                <div className="spacer" />
                {errors.length > 0 && <span className="btn sm ai" onClick={(e) => { e.stopPropagation(); ask('Fix the latest compile errors. Explain each cause briefly, then give the edits.') }}><Sparkles size={12} /> Fix with AI</span>}
                {logOpen ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
              </button>
              {logOpen && (
                <div className="problems-body">
                  {[...errors, ...warnings].map((d, i) => (
                    <button key={i} className={`problem ${d.severity}`} onClick={() => d.file && d.line && openFile(d.file, d.line)}>
                      <span className="loc">{d.file ? `${d.file}${d.line ? ':' + d.line : ''}` : ''}</span> {d.message}
                    </button>
                  ))}
                  <details><summary className="muted">Raw log</summary><pre className="raw-log">{result?.log}</pre></details>
                </div>
              )}
            </div>
          </section>
          <div className="splitter" onPointerDown={dragSplit} />
          <section className="pdf-col" style={{ flexBasis: `${(1 - split) * 100}%` }}>
            <PdfViewer ref={pdfRef} url={pdfSrc} onInverseSync={inverseSync}
              empty={compiling ? <><Loader2 className="spin" /><p>Compiling… the first build downloads the LaTeX packages it needs.</p></> : <><Play /><p>Press Compile (⌘S) to build the PDF.</p></>} />
          </section>
        </div>

        {/* ---------- AI chat ---------- */}
        {chatOpen && (
          <aside className="chat-col">
            <button className="icon-btn chat-close" title="Close (⌘J)" onClick={() => setChatOpen(false)}><PanelRightClose size={16} /></button>
            <ChatPanel ref={chatRef} projectId={projectId} getContext={getContext} applyEdit={applyEdit} openFile={openFile} onOpenSettings={() => setShowSettings(true)} serverKey={serverKey} />
          </aside>
        )}
      </div>

      <footer className="statusbar">
        {BROWSER_MODE
          ? <span title="This project is stored in this browser. Download the .zip to back it up or move it.">Saved in this browser</span>
          : <span className={connected ? 'ok' : 'err'}>{connected ? <Wifi size={12} /> : <WifiOff size={12} />} {connected ? 'Live' : 'Reconnecting…'}</span>}
        <span>{derived.words.toLocaleString()} words</span>
        <span>{peers.length + 1} editing</span>
        <div className="spacer" />
        <label className="toggle tiny"><input type="checkbox" checked={settings.autoCompile} onChange={(e) => setSettings({ autoCompile: e.target.checked })} /> Auto-compile</label>
        <label className="toggle tiny" title="AI ghost-text autocomplete (Tab to accept)"><input type="checkbox" checked={settings.ghostText} onChange={(e) => setSettings({ ghostText: e.target.checked })} /> AI autocomplete</label>
        <button className="link tiny" onClick={() => setShowSettings(true)}>{aiReady ? `AI: ${settings.chatModel}` : 'AI: add an API key'}</button>
        <span className="muted">Engine: {result?.engine || config?.engine || 'tectonic'}</span>
      </footer>

      {showSettings && <SettingsModal serverKey={serverKey} onClose={() => setShowSettings(false)} />}
      {showImage && <ImageToLatexModal visionModel={settings.visionModel || settings.chatModel} onClose={() => setShowImage(false)} onInsert={insertVision} onSaveImage={saveImageAsFigure} />}
    </div>
  )
}

function RawPreview({ projectId, path }: { projectId: string; path: string }) {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => { let on = true; api.rawBlobUrl(projectId, path).then((u) => { if (on) setSrc(u) }); return () => { on = false } }, [projectId, path])
  if (!src) return <Loader2 className="spin" />
  if (/\.(png|jpe?g|gif|svg|webp)$/i.test(path)) return <img src={src} alt={path} />
  if (/\.pdf$/i.test(path)) return <iframe title={path} src={src} />
  return <p className="muted">Binary file: {path}</p>
}
