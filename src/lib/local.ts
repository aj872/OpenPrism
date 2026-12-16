/**
 * Browser mode (used for the hosted Vercel deployment): every project lives in this browser.
 * Text files are Y.Text in a Yjs doc persisted to IndexedDB; binary files (images, PDFs) are blobs in IndexedDB.
 * Compiling sends the project to the stateless /api/compile function and stores the returned PDF locally.
 */
import * as Y from 'yjs'
import { IndexeddbPersistence } from 'y-indexeddb'
import { get, set, del, keys, createStore } from 'idb-keyval'
import { unzipSync, zipSync, gunzipSync, strFromU8, strToU8 } from 'fflate'
import { TEMPLATES } from '../../server/templates'
import { parseSynctex, syncInverse, syncForward, type SyncRecord } from './synctex'
import type { CompileResult, FileEntry, ProjectMeta, VersionMeta } from './api'

const store = createStore('openprism', 'kv')
const TEXT_EXT = /\.(tex|bib|cls|sty|bst|bbx|cbx|txt|md|def|cfg|ltx|dtx|ins|tikz|pgf|csv|dat|json|ya?ml|lua|py|m|r|svg)$/i
export const isText = (p: string) => TEXT_EXT.test(p) || !/\.[^/]+$/.test(p)
const MAX_PAYLOAD = 4_200_000 // Vercel request bodies are capped at 4.5 MB

interface LocalDoc { doc: Y.Doc; persistence: IndexeddbPersistence; ready: Promise<void> }
const docs = new Map<string, LocalDoc>()

export function localDoc(id: string): LocalDoc {
  let d = docs.get(id)
  if (d) return d
  const doc = new Y.Doc()
  const persistence = new IndexeddbPersistence(`openprism-doc-${id}`, doc)
  d = { doc, persistence, ready: persistence.whenSynced.then(() => undefined) }
  docs.set(id, d)
  return d
}

const tree = (doc: Y.Doc) => doc.getMap<{ text: boolean; size: number }>('files')
const bumpTree = (doc: Y.Doc) => { const m = doc.getMap('meta'); m.set('tree', ((m.get('tree') as number) || 0) + 1) }
const setText = (t: Y.Text, v: string) => { t.delete(0, t.length); if (v) t.insert(0, v) }
const blobKey = (id: string, path: string) => `blob:${id}:${path}`

async function listMeta(): Promise<ProjectMeta[]> { return (await get('projects', store)) || [] }
async function saveMeta(list: ProjectMeta[]) { await set('projects', list, store) }
async function meta(id: string): Promise<ProjectMeta> {
  const m = (await listMeta()).find((p) => p.id === id)
  if (!m) throw new Error('Project not found in this browser')
  return m
}
async function patchMeta(id: string, patch: Partial<ProjectMeta>) {
  const list = await listMeta()
  const i = list.findIndex((p) => p.id === id)
  if (i < 0) throw new Error('Project not found')
  list[i] = { ...list[i], ...patch, updatedAt: Date.now() }
  await saveMeta(list)
  return list[i]
}

const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('')

function cleanPath(p: string) {
  const c = p.replace(/\\/g, '/').replace(/^\/+/, '').split('/').filter((s) => s && s !== '.').join('/')
  if (!c || c.split('/').includes('..')) throw new Error('Invalid file name')
  return c
}

async function filesOf(id: string): Promise<FileEntry[]> {
  const { doc, ready } = localDoc(id)
  await ready
  const out: FileEntry[] = []
  tree(doc).forEach((v, path) => out.push({ path, text: v.text, size: v.text ? doc.getText('file:' + path).length : v.size }))
  return out.sort((a, b) => a.path.localeCompare(b.path))
}

async function writeFile(id: string, path: string, data: string | Blob) {
  const { doc, ready } = localDoc(id)
  await ready
  if (typeof data === 'string' || isText(path)) {
    const text = typeof data === 'string' ? data : await data.text()
    doc.transact(() => { setText(doc.getText('file:' + path), text); tree(doc).set(path, { text: true, size: text.length }); bumpTree(doc) })
  } else {
    await set(blobKey(id, path), data, store)
    doc.transact(() => { tree(doc).set(path, { text: false, size: data.size }); bumpTree(doc) })
  }
}

function guessMain(files: Record<string, string>): string {
  const tex = Object.keys(files).filter((f) => f.endsWith('.tex'))
  const withClass = tex.filter((f) => /\\documentclass/.test(files[f]))
  const pick = (l: string[]) => l.find((f) => f === 'main.tex') || l.find((f) => f.endsWith('/main.tex')) || l.sort((a, b) => a.split('/').length - b.split('/').length)[0]
  return pick(withClass) || pick(tex) || 'main.tex'
}

const urlCache = new Map<string, string>()
const syncCache = new Map<string, SyncRecord[]>()

async function toB64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer())
  let s = ''
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000))
  return btoa(s)
}
const fromB64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))

async function loadSync(id: string) {
  if (syncCache.has(id)) return syncCache.get(id)!
  const text: string | undefined = await get(`sync:${id}`, store)
  const recs = text ? parseSynctex(text) : []
  syncCache.set(id, recs)
  return recs
}

async function textSnapshot(id: string) {
  const { doc } = localDoc(id)
  const out: Record<string, string> = {}
  for (const f of await filesOf(id)) if (f.text) out[f.path] = doc.getText('file:' + f.path).toString()
  return out
}

export const localApi = {
  async projects() { return (await listMeta()).sort((a, b) => b.updatedAt - a.updatedAt) },

  async createProject(name: string, template: string) {
    const t = TEMPLATES.find((x) => x.id === template) || TEMPLATES[0]
    const id = newId()
    const m: ProjectMeta = { id, name, mainFile: t.mainFile, createdAt: Date.now(), updatedAt: Date.now(), template: t.id }
    await saveMeta([...(await listMeta()), m])
    for (const [p, content] of Object.entries(t.files)) await writeFile(id, p, content.replace(/\{\{TITLE\}\}/g, name))
    return m
  },

  async importZip(name: string, file: Blob) {
    const entries = unzipSync(new Uint8Array(await file.arrayBuffer()))
    const names = Object.keys(entries).filter((n) => !n.endsWith('/') && !n.startsWith('__MACOSX') && !n.endsWith('.DS_Store') && !n.startsWith('.openprism'))
    const tops = new Set(names.map((n) => n.split('/')[0]))
    const strip = tops.size === 1 && names.every((n) => n.includes('/')) ? [...tops][0] + '/' : ''
    const id = newId()
    const texts: Record<string, string> = {}
    const m: ProjectMeta = { id, name: name.replace(/\.zip$/i, ''), mainFile: 'main.tex', createdAt: Date.now(), updatedAt: Date.now() }
    await saveMeta([...(await listMeta()), m])
    for (const n of names) {
      let p: string
      try { p = cleanPath(n.slice(strip.length)) } catch { continue }
      if (isText(p)) { texts[p] = strFromU8(entries[n]); await writeFile(id, p, texts[p]) }
      else await writeFile(id, p, new Blob([entries[n]]))
    }
    return patchMeta(id, { mainFile: guessMain(texts) })
  },

  async project(id: string) { return { ...(await meta(id)), files: await filesOf(id) } },
  updateProject: (id: string, patch: Partial<ProjectMeta>) => patchMeta(id, patch),

  async deleteProject(id: string) {
    const { persistence } = localDoc(id)
    await persistence.clearData()
    docs.delete(id)
    for (const k of await keys(store)) if (typeof k === 'string' && (k.includes(`:${id}:`) || k.endsWith(`:${id}`))) await del(k, store)
    await saveMeta((await listMeta()).filter((p) => p.id !== id))
    return {}
  },

  files: (id: string) => filesOf(id),

  async createFile(id: string, path: string, content = '') {
    const p = cleanPath(path)
    if ((await filesOf(id)).some((f) => f.path === p)) throw new Error('A file with that name already exists')
    await writeFile(id, p, content)
    return {}
  },

  async upload(id: string, path: string, data: Blob) { await writeFile(id, cleanPath(path), data); return {} },

  async deleteFile(id: string, path: string) {
    const { doc } = localDoc(id)
    const gone = (await filesOf(id)).filter((f) => f.path === path || f.path.startsWith(path + '/'))
    for (const f of gone) if (!f.text) await del(blobKey(id, f.path), store)
    doc.transact(() => {
      for (const f of gone) { if (f.text) setText(doc.getText('file:' + f.path), ''); tree(doc).delete(f.path) }
      bumpTree(doc)
    })
    return {}
  },

  async rename(id: string, from: string, to: string) {
    to = cleanPath(to)
    const { doc } = localDoc(id)
    const all = await filesOf(id)
    if (all.some((f) => f.path === to)) throw new Error('Target already exists')
    const moving = all.filter((f) => f.path === from || f.path.startsWith(from + '/'))
    for (const f of moving) {
      const np = to + f.path.slice(from.length)
      if (f.text) {
        const content = doc.getText('file:' + f.path).toString()
        doc.transact(() => { setText(doc.getText('file:' + np), content); setText(doc.getText('file:' + f.path), ''); tree(doc).set(np, { text: true, size: content.length }); tree(doc).delete(f.path) })
      } else {
        const b = await get(blobKey(id, f.path), store)
        await set(blobKey(id, np), b, store)
        await del(blobKey(id, f.path), store)
        doc.transact(() => { tree(doc).set(np, { text: false, size: f.size }); tree(doc).delete(f.path) })
      }
    }
    bumpTree(doc)
    const m = await meta(id)
    if (m.mainFile === from || m.mainFile.startsWith(from + '/')) await patchMeta(id, { mainFile: to + m.mainFile.slice(from.length) })
    return {}
  },

  async rawBlobUrl(id: string, path: string) {
    const k = blobKey(id, path)
    if (urlCache.has(k)) return urlCache.get(k)!
    const b: Blob | undefined = await get(k, store)
    if (!b) return ''
    const u = URL.createObjectURL(b.type ? b : new Blob([b], { type: /\.pdf$/i.test(path) ? 'application/pdf' : /\.svg$/i.test(path) ? 'image/svg+xml' : '' }))
    urlCache.set(k, u)
    return u
  },

  async compile(id: string): Promise<CompileResult> {
    const m = await meta(id)
    const files: Record<string, { t?: string; b?: string }> = {}
    let size = 0
    const { doc } = localDoc(id)
    for (const f of await filesOf(id)) {
      if (f.text) { const t = doc.getText('file:' + f.path).toString(); files[f.path] = { t }; size += t.length }
      else { const b: Blob | undefined = await get(blobKey(id, f.path), store); if (b) { const b64 = await toB64(b); files[f.path] = { b: b64 }; size += b64.length } }
    }
    if (size > MAX_PAYLOAD) throw new Error('This project is over the hosted compiler’s 4.5 MB limit. Shrink large images, or self-host OpenPrism for big projects.')
    const r = await fetch('/api/compile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ main: m.mainFile, files }) })
    const j = await r.json().catch(() => ({ error: `Compile service error (${r.status})` }))
    if (!r.ok) throw new Error(j.error || `Compile failed (${r.status})`)
    if (j.pdf) {
      await set(`pdf:${id}`, new Blob([fromB64(j.pdf)], { type: 'application/pdf' }), store)
      const old = urlCache.get(`pdf:${id}`)
      if (old) { URL.revokeObjectURL(old); urlCache.delete(`pdf:${id}`) }
    }
    if (j.synctex) {
      const text = strFromU8(gunzipSync(fromB64(j.synctex)))
      await set(`sync:${id}`, text, store)
      syncCache.set(id, parseSynctex(text))
    }
    if (j.pdf) {
      const last = (await localApi.versions(id))[0]?.createdAt || 0
      if (Date.now() - last > 15 * 60 * 1000) await localApi.createVersion(id, 'Auto-save', 'OpenPrism')
      await patchMeta(id, {})
    }
    return { ok: j.ok, pdf: !!j.pdf, log: j.log || '', diagnostics: j.diagnostics || [], durationMs: j.durationMs || 0, engine: j.engine || 'tectonic' }
  },

  async pdfUrl(id: string): Promise<string | null> {
    const k = `pdf:${id}`
    if (urlCache.has(k)) return urlCache.get(k)!
    const b: Blob | undefined = await get(k, store)
    if (!b) return null
    const u = URL.createObjectURL(b)
    urlCache.set(k, u)
    return u
  },

  async downloadZip(id: string, name: string) {
    const out: Record<string, Uint8Array> = {}
    const { doc } = localDoc(id)
    for (const f of await filesOf(id)) {
      if (f.text) out[f.path] = strToU8(doc.getText('file:' + f.path).toString())
      else { const b: Blob | undefined = await get(blobKey(id, f.path), store); if (b) out[f.path] = new Uint8Array(await b.arrayBuffer()) }
    }
    const blob = new Blob([zipSync(out)], { type: 'application/zip' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${name.replace(/[^\w.-]+/g, '_') || 'project'}.zip`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  },

  syncInverse: async (id: string, page: number, x: number, y: number) => syncInverse(await loadSync(id), page, x, y),
  syncForward: async (id: string, file: string, line: number) => syncForward(await loadSync(id), file, line),

  async versions(id: string): Promise<VersionMeta[]> { return ((await get(`versions:${id}`, store)) || []).sort((a: VersionMeta, b: VersionMeta) => b.createdAt - a.createdAt) },
  async createVersion(id: string, label: string, author?: string) {
    const files = await textSnapshot(id)
    const v: VersionMeta = { id: Date.now().toString(36), label, createdAt: Date.now(), author, files: Object.keys(files).length }
    await set(`version:${id}:${v.id}`, files, store)
    await set(`versions:${id}`, [...(await localApi.versions(id)), v], store)
    return v
  },
  async versionFiles(id: string, vid: string): Promise<Record<string, string>> { return (await get(`version:${id}:${vid}`, store)) || {} },
  async restoreVersion(id: string, vid: string, author?: string) {
    await localApi.createVersion(id, 'Before restore', author)
    const files = await localApi.versionFiles(id, vid)
    const { doc } = localDoc(id)
    doc.transact(() => {
      for (const [p, content] of Object.entries(files)) {
        const t = doc.getText('file:' + p)
        if (t.toString() !== content) setText(t, content)
        tree(doc).set(p, { text: true, size: content.length })
      }
      bumpTree(doc)
    })
    return {}
  },
}
