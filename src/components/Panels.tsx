import { useEffect, useState } from 'react'
import { diffLines } from 'diff'
import {
  Search, Quote, Copy, ExternalLink, Sparkles, Loader2, MessageSquare, Check, Trash2, CornerDownRight, History,
  Save, RotateCcw, Eye, Plus, BookPlus,
} from 'lucide-react'
import { api, type Paper, type VersionMeta } from '../lib/api'
import type { OutlineItem } from '../lib/latex'
import type { Comment } from '../lib/collab'
import { complete } from '../lib/ai'
import { RELATED_WORK_QUERIES } from '../lib/prompts'
import { Modal, toast, timeAgo, askConfirm, askText } from './ui'
import { getSettings } from '../lib/settings'

// ---------------- Outline ----------------
export function OutlinePanel({ items, onJump, words }: { items: OutlineItem[]; onJump: (f: string, l: number) => void; words: number }) {
  return (
    <div className="panel">
      <div className="panel-head"><span>Outline</span><div className="spacer" /><span className="muted">{words.toLocaleString()} words</span></div>
      <div className="panel-body">
        {items.length === 0 && <p className="muted pad">No sections yet.</p>}
        {items.map((it, i) => (
          <button key={i} className="outline-item" style={{ paddingLeft: 10 + Math.max(0, it.level - 1) * 12 }} onClick={() => onJump(it.file, it.line)}>
            <span className={`lvl lvl${it.level}`}>{it.title || '(untitled)'}</span>
            <span className="muted tiny">{it.file.split('/').pop()}:{it.line}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

// ---------------- Literature ----------------
export function LiteraturePanel({ onCite, onAddBib, getSnippet, existingKeys, aiReady }: {
  onCite: (p: Paper) => void
  onAddBib: (bibtex: string) => void
  getSnippet: () => string
  existingKeys: Set<string>
  aiReady: boolean
}) {
  const [q, setQ] = useState('')
  const [source, setSource] = useState<'arxiv' | 'crossref'>('arxiv')
  const [results, setResults] = useState<Paper[]>([])
  const [loading, setLoading] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [doi, setDoi] = useState('')

  const search = async (query = q) => {
    if (!query.trim()) return
    setLoading('Searching…')
    try { setResults(await (source === 'arxiv' ? api.arxiv(query, 15) : api.crossref(query, 15))) }
    catch (e: any) { toast(e.message, 'err') }
    finally { setLoading(null) }
  }

  const related = async () => {
    const snippet = getSnippet()
    if (!snippet.trim()) return toast('Write something first, or put the cursor in a section.', 'info')
    setLoading('Asking AI for search queries…')
    try {
      const out = await complete({ kind: 'fast', temperature: 0.2, messages: [{ role: 'user', content: `${RELATED_WORK_QUERIES}\n\n${snippet.slice(0, 6000)}` }] })
      const queries = out.split('\n').map((s) => s.replace(/^[\d\-.*)\s"]+|"$/g, '').trim()).filter(Boolean).slice(0, 3)
      setLoading(`Searching arXiv: ${queries.join(' · ')}`)
      const all: Paper[] = []
      for (const qq of queries) {
        try { for (const p of await api.arxiv(qq, 6)) if (!all.some((x) => x.id === p.id)) all.push(p) } catch { /* skip */ }
      }
      setResults(all)
      setSource('arxiv')
      setQ(queries[0] || '')
    } catch (e: any) { toast(e.message, 'err') } finally { setLoading(null) }
  }

  const importDoi = async () => {
    if (!doi.trim()) return
    setLoading('Looking up DOI…')
    try { onAddBib((await api.doi(doi)).bibtex); setDoi('') } catch (e: any) { toast(e.message, 'err') } finally { setLoading(null) }
  }

  const keyOf = (p: Paper) => p.bibtex.match(/@\w+\{([^,]+),/)?.[1] || ''

  return (
    <div className="panel">
      <div className="panel-head"><span>Literature</span></div>
      <div className="lit-search">
        <div className="seg">
          <button className={source === 'arxiv' ? 'on' : ''} onClick={() => setSource('arxiv')}>arXiv</button>
          <button className={source === 'crossref' ? 'on' : ''} onClick={() => setSource('crossref')}>Crossref</button>
        </div>
        <div className="search-box">
          <Search size={14} />
          <input placeholder={`Search ${source === 'arxiv' ? 'arXiv' : 'journals (Crossref)'}…`} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search()} />
        </div>
        <button className="btn sm ai" disabled={!aiReady || !!loading} onClick={related} title="Uses the section around your cursor"><Sparkles size={13} /> Find related work for this section</button>
        <div className="search-box">
          <BookPlus size={14} />
          <input placeholder="Add by DOI (10.xxxx/…)" value={doi} onChange={(e) => setDoi(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && importDoi()} />
        </div>
      </div>
      {loading && <div className="loading-row"><Loader2 size={14} className="spin" /> {loading}</div>}
      <div className="panel-body">
        {results.map((p) => {
          const k = keyOf(p)
          const inBib = existingKeys.has(k)
          return (
            <div key={p.source + p.id} className="paper">
              <button className="paper-title" onClick={() => setOpen(open === p.id ? null : p.id)}>{p.title}</button>
              <div className="paper-meta muted">{p.authors.slice(0, 3).join(', ')}{p.authors.length > 3 ? ' et al.' : ''} · {p.year} {p.venue ? `· ${p.venue}` : ''}</div>
              {open === p.id && p.abstract && <p className="paper-abs">{p.abstract}</p>}
              <div className="paper-actions">
                <button className="btn sm primary" onClick={() => onCite(p)} title="Add to .bib and insert \cite at the cursor"><Quote size={12} /> {inBib ? 'Cite' : 'Add & cite'}</button>
                <button className="btn sm" onClick={() => { navigator.clipboard.writeText(p.bibtex); toast('BibTeX copied', 'ok') }}><Copy size={12} /> BibTeX</button>
                {p.url && <a className="btn sm" href={p.url} target="_blank" rel="noreferrer"><ExternalLink size={12} /></a>}
              </div>
            </div>
          )
        })}
        {!loading && results.length === 0 && <p className="muted pad">Search arXiv or Crossref, or let the AI find related work for the section you're writing. Citations are added to your .bib automatically.</p>}
      </div>
    </div>
  )
}

// ---------------- Comments ----------------
export function CommentsPanel({ comments, draft, activeId, onSubmitDraft, onCancelDraft, onSelect, onReply, onResolve, onDelete, onAskAI }: {
  comments: Comment[]
  draft: { file: string; quote: string } | null
  activeId: string | null
  onSubmitDraft: (text: string) => void
  onCancelDraft: () => void
  onSelect: (c: Comment) => void
  onReply: (c: Comment, text: string) => void
  onResolve: (c: Comment, resolved: boolean) => void
  onDelete: (c: Comment) => void
  onAskAI: (c: Comment) => void
}) {
  const [text, setText] = useState('')
  const [showResolved, setShowResolved] = useState(false)
  const list = comments.filter((c) => showResolved || !c.resolved).sort((a, b) => b.createdAt - a.createdAt)
  return (
    <div className="panel">
      <div className="panel-head">
        <span>Comments</span><div className="spacer" />
        <label className="toggle tiny"><input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} /> resolved</label>
      </div>
      <div className="panel-body">
        {draft && (
          <div className="comment draft">
            <div className="quote">“{draft.quote.slice(0, 140)}{draft.quote.length > 140 ? '…' : ''}”</div>
            <textarea autoFocus className="input" rows={3} placeholder="Add a comment…" value={text} onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { onSubmitDraft(text); setText('') } }} />
            <div className="row-end">
              <button className="btn sm" onClick={() => { onCancelDraft(); setText('') }}>Cancel</button>
              <button className="btn sm primary" disabled={!text.trim()} onClick={() => { onSubmitDraft(text); setText('') }}>Comment</button>
            </div>
          </div>
        )}
        {!draft && list.length === 0 && (
          <p className="muted pad"><MessageSquare size={14} /> Select text in the editor and press <kbd>⌘</kbd><kbd>⌥</kbd><kbd>M</kbd> (or the comment button) to leave a comment. Comments sync live with collaborators.</p>
        )}
        {list.map((c) => <CommentCard key={c.id} c={c} active={c.id === activeId} onSelect={onSelect} onReply={onReply} onResolve={onResolve} onDelete={onDelete} onAskAI={onAskAI} />)}
      </div>
    </div>
  )
}

function CommentCard({ c, active, onSelect, onReply, onResolve, onDelete, onAskAI }: {
  c: Comment; active: boolean; onSelect: (c: Comment) => void; onReply: (c: Comment, t: string) => void
  onResolve: (c: Comment, r: boolean) => void; onDelete: (c: Comment) => void; onAskAI: (c: Comment) => void
}) {
  const [reply, setReply] = useState('')
  return (
    <div className={`comment ${active ? 'active' : ''} ${c.resolved ? 'resolved' : ''}`} onClick={() => onSelect(c)}>
      <div className="comment-head">
        <span className="avatar sm" style={{ background: c.color }}>{c.author[0]}</span>
        <strong>{c.author}</strong><span className="muted tiny">{timeAgo(c.createdAt)} · {c.file.split('/').pop()}</span>
      </div>
      <div className="quote">“{c.quote.slice(0, 120)}{c.quote.length > 120 ? '…' : ''}”</div>
      <div className="comment-text">{c.text}</div>
      {c.replies.map((r, i) => (
        <div key={i} className="reply"><CornerDownRight size={12} /><span className="avatar xs" style={{ background: r.color }}>{r.author[0]}</span><div><strong>{r.author}</strong> {r.text}</div></div>
      ))}
      {active && (
        <div className="comment-actions" onClick={(e) => e.stopPropagation()}>
          <input className="input sm" placeholder="Reply…" value={reply} onChange={(e) => setReply(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && reply.trim()) { onReply(c, reply.trim()); setReply('') } }} />
          <div className="row-end">
            <button className="btn sm ai" onClick={() => onAskAI(c)}><Sparkles size={12} /> Ask AI to address</button>
            <button className="btn sm" onClick={() => onResolve(c, !c.resolved)}><Check size={12} /> {c.resolved ? 'Reopen' : 'Resolve'}</button>
            <button className="icon-btn" onClick={() => onDelete(c)}><Trash2 size={13} /></button>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------------- History ----------------
export function HistoryPanel({ projectId, currentFiles, refreshKey }: { projectId: string; currentFiles: () => Record<string, string>; refreshKey: number }) {
  const [versions, setVersions] = useState<VersionMeta[]>([])
  const [viewing, setViewing] = useState<{ v: VersionMeta; files: Record<string, string> } | null>(null)
  const load = () => api.versions(projectId).then(setVersions).catch(() => {})
  useEffect(() => { load() }, [projectId, refreshKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    const label = await askText('Name this version', { value: 'Draft ' + new Date().toLocaleString(), ok: 'Save' })
    if (!label) return
    await api.createVersion(projectId, label, getSettings().userName)
    toast('Version saved', 'ok')
    load()
  }
  const restore = async (v: VersionMeta) => {
    if (!(await askConfirm(`Restore “${v.label}”?`, 'Your current state is saved as a version first, so this can be undone.', { ok: 'Restore' }))) return
    await api.restoreVersion(projectId, v.id, getSettings().userName)
    toast('Restored', 'ok')
    setViewing(null)
    load()
  }
  return (
    <div className="panel">
      <div className="panel-head"><span>History</span><div className="spacer" /><button className="btn sm" onClick={save}><Save size={13} /> Save version</button></div>
      <div className="panel-body">
        {versions.length === 0 && <p className="muted pad"><History size={14} /> Versions are saved automatically every 15 minutes of successful compiles, and whenever you click “Save version”.</p>}
        {versions.map((v) => (
          <div key={v.id} className="version">
            <div><strong>{v.label}</strong><div className="muted tiny">{new Date(v.createdAt).toLocaleString()} {v.author ? `· ${v.author}` : ''}</div></div>
            <div className="spacer" />
            <button className="icon-btn" title="Compare with current" onClick={async () => setViewing({ v, files: await api.versionFiles(projectId, v.id) })}><Eye size={14} /></button>
            <button className="icon-btn" title="Restore" onClick={() => restore(v)}><RotateCcw size={14} /></button>
          </div>
        ))}
      </div>
      {viewing && <VersionDiff v={viewing.v} old={viewing.files} cur={currentFiles()} onClose={() => setViewing(null)} onRestore={() => restore(viewing.v)} />}
    </div>
  )
}

function VersionDiff({ v, old, cur, onClose, onRestore }: { v: VersionMeta; old: Record<string, string>; cur: Record<string, string>; onClose: () => void; onRestore: () => void }) {
  const names = [...new Set([...Object.keys(old), ...Object.keys(cur)])].sort()
  const changed = names.filter((n) => old[n] !== cur[n])
  return (
    <Modal wide title={<>Changes since “{v.label}”</>} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Close</button><button className="btn primary" onClick={onRestore}><RotateCcw size={14} /> Restore this version</button></>}>
      {changed.length === 0 && <p className="muted">No differences in text files.</p>}
      {changed.map((n) => (
        <div key={n} className="vdiff">
          <div className="vdiff-file">{n} {!(n in old) ? <span className="badge ok"><Plus size={10} /> new since</span> : !(n in cur) ? <span className="badge err">deleted since</span> : null}</div>
          <pre className="diff lines">
            {diffLines(old[n] ?? '', cur[n] ?? '').map((p, i) => {
              if (!p.added && !p.removed) {
                const ls = p.value.split('\n')
                return ls.length > 7 ? <span key={i} className="ctx">{ls.slice(0, 3).join('\n')}{'\n   ⋯\n'}{ls.slice(-4).join('\n')}</span> : <span key={i} className="ctx">{p.value}</span>
              }
              return <span key={i} className={p.added ? 'add' : 'del'}>{p.value}</span>
            })}
          </pre>
        </div>
      ))}
      <p className="muted tiny">Green: added since this version · Red: removed since this version.</p>
    </Modal>
  )
}
