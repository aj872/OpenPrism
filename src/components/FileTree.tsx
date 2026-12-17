import { useMemo, useState } from 'react'
import {
  ChevronDown, ChevronRight, FileText, Folder, FolderOpen, Image as ImageIcon, BookMarked, FilePlus, FolderPlus, Upload,
  Pencil, Trash2, Star, File,
} from 'lucide-react'
import type { FileEntry } from '../lib/api'

interface Node { name: string; path: string; dir: boolean; children: Node[]; file?: FileEntry }

function build(files: FileEntry[]): Node {
  const root: Node = { name: '', path: '', dir: true, children: [] }
  for (const f of files) {
    const parts = f.path.split('/')
    let cur = root
    parts.forEach((p, i) => {
      const path = parts.slice(0, i + 1).join('/')
      let child = cur.children.find((c) => c.name === p)
      if (!child) {
        child = { name: p, path, dir: i < parts.length - 1, children: [], file: i === parts.length - 1 ? f : undefined }
        cur.children.push(child)
      }
      cur = child
    })
  }
  const sort = (n: Node) => {
    n.children.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1))
    n.children.forEach(sort)
  }
  sort(root)
  return root
}

const iconFor = (name: string) => {
  if (/\.tex$/.test(name)) return <FileText size={14} className="ic-tex" />
  if (/\.bib$/.test(name)) return <BookMarked size={14} className="ic-bib" />
  if (/\.(png|jpe?g|gif|svg|pdf|eps|webp)$/i.test(name)) return <ImageIcon size={14} className="ic-img" />
  return <File size={14} className="muted" />
}

interface Props {
  files: FileEntry[]
  active: string
  mainFile: string
  peersByFile: Record<string, { name: string; color: string }[]>
  onOpen: (path: string) => void
  onNewFile: (dir: string) => void
  onNewFolder: (dir: string) => void
  onUpload: (dir: string, files: FileList) => void
  onRename: (path: string) => void
  onMove: (path: string, to: string) => void
  onDelete: (path: string) => void
  onSetMain: (path: string) => void
}

export default function FileTree(p: Props) {
  const tree = useMemo(() => build(p.files), [p.files])
  const [closed, setClosed] = useState<Set<string>>(new Set())
  const [menu, setMenu] = useState<{ path: string; dir: boolean; x: number; y: number } | null>(null)
  const [dropDir, setDropDir] = useState<string | null>(null)

  const MIME = 'application/x-openprism-path'
  const isMove = (e: React.DragEvent) => e.dataTransfer.types.includes(MIME)
  /** Move a dragged file/folder into `dir` ('' = project root). */
  const moveInto = (e: React.DragEvent, dir: string) => {
    const from = e.dataTransfer.getData(MIME)
    if (!from) return
    const name = from.split('/').pop()!
    const to = dir ? `${dir}/${name}` : name
    if (to === from || dir === from || dir.startsWith(from + '/')) return
    p.onMove(from, to)
  }
  const parentOf = (path: string) => path.split('/').slice(0, -1).join('/')

  const toggle = (path: string) => setClosed((s) => { const n = new Set(s); n.has(path) ? n.delete(path) : n.add(path); return n })

  const render = (n: Node, depth: number): React.ReactNode => n.children.map((c) => (
    <div key={c.path}>
      <div
        className={`tree-row ${c.path === p.active ? 'active' : ''} ${dropDir === c.path ? 'drop' : ''}`}
        style={{ paddingLeft: 8 + depth * 14 }}
        onClick={() => (c.dir ? toggle(c.path) : p.onOpen(c.path))}
        onContextMenu={(e) => { e.preventDefault(); setMenu({ path: c.path, dir: c.dir, x: e.clientX, y: e.clientY }) }}
        draggable
        onDragStart={(e) => { e.dataTransfer.setData(MIME, c.path); e.dataTransfer.effectAllowed = 'move' }}
        onDragEnd={() => setDropDir(null)}
        onDragOver={(e) => {
          const target = c.dir ? c.path : parentOf(c.path)
          e.preventDefault(); e.stopPropagation()
          if (isMove(e)) e.dataTransfer.dropEffect = 'move'
          if (dropDir !== target) setDropDir(target)
        }}
        onDrop={(e) => {
          const target = c.dir ? c.path : parentOf(c.path)
          e.preventDefault(); e.stopPropagation(); setDropDir(null)
          if (isMove(e)) moveInto(e, target)
          else if (e.dataTransfer.files.length) p.onUpload(target, e.dataTransfer.files)
        }}
        title={c.path}
      >
        {c.dir ? (closed.has(c.path) ? <ChevronRight size={13} /> : <ChevronDown size={13} />) : <span style={{ width: 13 }} />}
        {c.dir ? (closed.has(c.path) ? <Folder size={14} className="ic-dir" /> : <FolderOpen size={14} className="ic-dir" />) : iconFor(c.name)}
        <span className="tree-name">{c.name}</span>
        {c.path === p.mainFile && <Star size={11} className="main-star" />}
        <span className="peer-dots">{(p.peersByFile[c.path] || []).map((u, i) => <i key={i} style={{ background: u.color }} title={u.name} />)}</span>
      </div>
      {c.dir && !closed.has(c.path) && render(c, depth + 1)}
    </div>
  ))

  return (
    <div className="file-tree"
      onDragOver={(e) => { e.preventDefault(); if (dropDir !== '') setDropDir('') }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) setDropDir(null) }}
      onDrop={(e) => {
        e.preventDefault(); setDropDir(null)
        if (isMove(e)) moveInto(e, '')
        else if (e.dataTransfer.files.length) p.onUpload('', e.dataTransfer.files)
      }}
      onClick={() => setMenu(null)}>
      <div className="panel-head">
        <span>Files</span>
        <div className="spacer" />
        <button className="icon-btn" title="New file" onClick={() => p.onNewFile('')}><FilePlus size={15} /></button>
        <button className="icon-btn" title="New folder" onClick={() => p.onNewFolder('')}><FolderPlus size={15} /></button>
        <label className="icon-btn" title="Upload files (images, .bib, .tex, .sty …)">
          <Upload size={15} />
          <input type="file" multiple hidden onChange={(e) => { if (e.target.files) p.onUpload('', e.target.files); e.target.value = '' }} />
        </label>
      </div>
      <div className={`tree-body ${dropDir === '' ? 'drop' : ''}`}>{render(tree, 0)}</div>
      <div className="tree-hint muted">Drag files onto a folder to move them, or drop files from your computer to upload</div>
      {menu && (
        <div className="ctx-menu" style={{ left: menu.x, top: menu.y }} onMouseLeave={() => setMenu(null)}>
          {menu.dir && <button onClick={() => { p.onNewFile(menu.path); setMenu(null) }}><FilePlus size={14} /> New file here</button>}
          {!menu.dir && menu.path.endsWith('.tex') && <button onClick={() => { p.onSetMain(menu.path); setMenu(null) }}><Star size={14} /> Set as main document</button>}
          <button onClick={() => { p.onRename(menu.path); setMenu(null) }}><Pencil size={14} /> Rename / move</button>
          <button className="danger" onClick={() => { p.onDelete(menu.path); setMenu(null) }}><Trash2 size={14} /> Delete</button>
        </div>
      )}
    </div>
  )
}
