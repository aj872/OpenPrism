import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { X, CheckCircle2, AlertTriangle, Info } from 'lucide-react'

export function Modal({ title, onClose, children, wide, footer }: { title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean; footer?: ReactNode }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true">
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  )
}

// ---- Toasts ----
type Toast = { id: number; kind: 'ok' | 'err' | 'info'; text: string }
let toasts: Toast[] = []
const tl = new Set<() => void>()
let tid = 0
export function toast(text: string, kind: Toast['kind'] = 'info', ms = 3500) {
  const t = { id: ++tid, kind, text }
  toasts = [...toasts, t]
  tl.forEach((l) => l())
  setTimeout(() => { toasts = toasts.filter((x) => x.id !== t.id); tl.forEach((l) => l()) }, ms)
}
export function Toasts() {
  const list = useSyncExternalStore((cb) => { tl.add(cb); return () => tl.delete(cb) }, () => toasts)
  return (
    <div className="toasts">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          {t.kind === 'ok' ? <CheckCircle2 size={16} /> : t.kind === 'err' ? <AlertTriangle size={16} /> : <Info size={16} />}
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  )
}

// ---- Promise-based prompt / confirm dialogs ----
type DialogReq = { kind: 'prompt' | 'confirm'; title: string; message?: string; value?: string; placeholder?: string; danger?: boolean; ok?: string; resolve: (v: any) => void }
let dialog: DialogReq | null = null
const dl = new Set<() => void>()
const setDialog = (d: DialogReq | null) => { dialog = d; dl.forEach((l) => l()) }

export const askText = (title: string, opts: { value?: string; placeholder?: string; message?: string; ok?: string } = {}) =>
  new Promise<string | null>((resolve) => setDialog({ kind: 'prompt', title, ...opts, resolve }))
export const askConfirm = (title: string, message?: string, opts: { danger?: boolean; ok?: string } = {}) =>
  new Promise<boolean>((resolve) => setDialog({ kind: 'confirm', title, message, ...opts, resolve }))

export function Dialogs() {
  const d = useSyncExternalStore((cb) => { dl.add(cb); return () => dl.delete(cb) }, () => dialog)
  const [val, setVal] = useState('')
  const inp = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (d?.kind === 'prompt') {
      setVal(d.value || '')
      setTimeout(() => {
        inp.current?.focus()
        const v = d.value || ''
        const dot = v.lastIndexOf('.')
        inp.current?.setSelectionRange(0, dot > 0 ? dot : v.length)
      }, 0)
    }
  }, [d])
  if (!d) return null
  const close = (v: any) => { d.resolve(v); setDialog(null) }
  return (
    <Modal title={d.title} onClose={() => close(d.kind === 'prompt' ? null : false)}
      footer={<>
        <button className="btn" onClick={() => close(d.kind === 'prompt' ? null : false)}>Cancel</button>
        <button className={`btn ${d.danger ? 'danger' : 'primary'}`} onClick={() => close(d.kind === 'prompt' ? val.trim() || null : true)}>{d.ok || 'OK'}</button>
      </>}>
      {d.message && <p className="muted">{d.message}</p>}
      {d.kind === 'prompt' && (
        <input ref={inp} className="input" value={val} placeholder={d.placeholder} onChange={(e) => setVal(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') close(val.trim() || null) }} />
      )}
    </Modal>
  )
}

export function timeAgo(t: number) {
  const s = Math.round((Date.now() - t) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} d ago`
  return new Date(t).toLocaleDateString()
}
