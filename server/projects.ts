import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import AdmZip from 'adm-zip'
import { TEMPLATES } from './templates.js'

export const DATA_DIR = path.resolve(process.env.OPENPRISM_DATA || path.join(process.cwd(), 'data'))
export const PROJECTS_DIR = path.join(DATA_DIR, 'projects')
fs.mkdirSync(PROJECTS_DIR, { recursive: true })

/** Folder inside every project for OpenPrism's own state (build output, versions, collab state). */
export const META_DIR = '.openprism'

const TEXT_EXT = new Set([
  '.tex', '.bib', '.cls', '.sty', '.bst', '.bbx', '.cbx', '.txt', '.md', '.def', '.cfg', '.ltx',
  '.dtx', '.ins', '.tikz', '.pgf', '.csv', '.dat', '.json', '.yaml', '.yml', '.lua', '.py', '.m', '.r', '.svg',
])
export const isTextFile = (p: string) => TEXT_EXT.has(path.extname(p).toLowerCase()) || !path.extname(p)

export interface ProjectMeta {
  id: string
  name: string
  mainFile: string
  createdAt: number
  updatedAt: number
  template?: string
}

export interface FileEntry {
  path: string
  size: number
  text: boolean
}

export const projectDir = (id: string) => {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new HttpError(400, 'bad project id')
  return path.join(PROJECTS_DIR, id)
}

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

/** Resolve a user-supplied relative path inside a project, refusing escapes and the meta folder. */
export function safePath(id: string, rel: string, allowMeta = false): string {
  const root = projectDir(id)
  const clean = rel.replace(/\\/g, '/').replace(/^\/+/, '')
  if (!clean || clean.includes('\0')) throw new HttpError(400, 'bad path')
  const abs = path.resolve(root, clean)
  if (!abs.startsWith(root + path.sep)) throw new HttpError(400, 'path escapes project')
  if (!allowMeta && (clean === META_DIR || clean.startsWith(META_DIR + '/'))) throw new HttpError(400, 'reserved path')
  return abs
}

export function readMeta(id: string): ProjectMeta {
  const f = path.join(projectDir(id), META_DIR, 'project.json')
  if (!fs.existsSync(f)) throw new HttpError(404, 'project not found')
  return JSON.parse(fs.readFileSync(f, 'utf8'))
}

export function writeMeta(meta: ProjectMeta) {
  const dir = path.join(projectDir(meta.id), META_DIR)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(meta, null, 2))
}

export function touch(id: string) {
  try {
    const m = readMeta(id)
    m.updatedAt = Date.now()
    writeMeta(m)
  } catch { /* ignore */ }
}

export function listProjects(): ProjectMeta[] {
  return fs.readdirSync(PROJECTS_DIR)
    .filter((d) => fs.existsSync(path.join(PROJECTS_DIR, d, META_DIR, 'project.json')))
    .map((d) => readMeta(d))
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

export function newId() {
  return crypto.randomBytes(6).toString('base64url').replace(/[-_]/g, 'x')
}

export function createProject(name: string, template = 'article'): ProjectMeta {
  const t = TEMPLATES.find((x) => x.id === template) || TEMPLATES[0]
  const id = newId()
  const dir = projectDir(id)
  fs.mkdirSync(dir, { recursive: true })
  for (const [rel, content] of Object.entries(t.files)) {
    const abs = safePath(id, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, content.replace(/\{\{TITLE\}\}/g, name))
  }
  const meta: ProjectMeta = { id, name, mainFile: t.mainFile, createdAt: Date.now(), updatedAt: Date.now(), template: t.id }
  writeMeta(meta)
  return meta
}

export function deleteProject(id: string) {
  readMeta(id)
  fs.rmSync(projectDir(id), { recursive: true, force: true })
}

export function listFiles(id: string): FileEntry[] {
  const root = projectDir(id)
  const out: FileEntry[] = []
  const walk = (dir: string) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, ent.name)
      const rel = path.relative(root, abs).split(path.sep).join('/')
      if (rel === META_DIR || ent.name === '.DS_Store') continue
      if (ent.isDirectory()) walk(abs)
      else out.push({ path: rel, size: fs.statSync(abs).size, text: isTextFile(rel) })
    }
  }
  walk(root)
  return out.sort((a, b) => a.path.localeCompare(b.path))
}

/** Find the most likely root document in a set of files. */
export function guessMainFile(id: string): string {
  const files = listFiles(id).filter((f) => f.path.endsWith('.tex'))
  const withClass = files.filter((f) => /\\documentclass/.test(fs.readFileSync(safePath(id, f.path), 'utf8')))
  const pref = (list: FileEntry[]) =>
    list.find((f) => f.path === 'main.tex') || list.find((f) => /(^|\/)main\.tex$/.test(f.path)) ||
    list.sort((a, b) => a.path.split('/').length - b.path.split('/').length)[0]
  return (pref(withClass) || pref(files))?.path || 'main.tex'
}

/** Import a zip (an export from Prism, Overleaf, Crixet or any LaTeX folder). */
export function importZip(name: string, buf: Buffer): ProjectMeta {
  const zip = new AdmZip(buf)
  const id = newId()
  const dir = projectDir(id)
  fs.mkdirSync(dir, { recursive: true })
  const entries = zip.getEntries().filter((e) => !e.isDirectory && !e.entryName.startsWith('__MACOSX') && !e.entryName.endsWith('.DS_Store'))
  // If everything is inside one top folder, strip it.
  const tops = new Set(entries.map((e) => e.entryName.split('/')[0]))
  const strip = tops.size === 1 && entries.every((e) => e.entryName.includes('/')) ? [...tops][0] + '/' : ''
  for (const e of entries) {
    const rel = e.entryName.slice(strip.length)
    if (!rel || rel.startsWith(META_DIR)) continue
    const abs = safePath(id, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, e.getData())
  }
  const meta: ProjectMeta = { id, name, mainFile: 'main.tex', createdAt: Date.now(), updatedAt: Date.now() }
  writeMeta(meta)
  meta.mainFile = guessMainFile(id)
  writeMeta(meta)
  return meta
}

export function exportZip(id: string): Buffer {
  const zip = new AdmZip()
  for (const f of listFiles(id)) zip.addLocalFile(safePath(id, f.path), path.posix.dirname(f.path) === '.' ? '' : path.posix.dirname(f.path))
  return zip.toBuffer()
}

// ---------- Versions (snapshots) ----------

export interface VersionMeta { id: string; label: string; createdAt: number; author?: string; files: number }

const versionsDir = (id: string) => path.join(projectDir(id), META_DIR, 'versions')

export function createVersion(id: string, label: string, author?: string): VersionMeta {
  const vid = Date.now().toString(36)
  const dir = path.join(versionsDir(id), vid)
  const files = listFiles(id)
  for (const f of files) {
    const dst = path.join(dir, 'files', f.path)
    fs.mkdirSync(path.dirname(dst), { recursive: true })
    fs.copyFileSync(safePath(id, f.path), dst)
  }
  const meta: VersionMeta = { id: vid, label, createdAt: Date.now(), author, files: files.length }
  fs.writeFileSync(path.join(dir, 'version.json'), JSON.stringify(meta))
  return meta
}

export function listVersions(id: string): VersionMeta[] {
  const d = versionsDir(id)
  if (!fs.existsSync(d)) return []
  return fs.readdirSync(d)
    .filter((v) => fs.existsSync(path.join(d, v, 'version.json')))
    .map((v) => JSON.parse(fs.readFileSync(path.join(d, v, 'version.json'), 'utf8')) as VersionMeta)
    .sort((a, b) => b.createdAt - a.createdAt)
}

export function versionFiles(id: string, vid: string): Record<string, string> {
  if (!/^[a-z0-9]+$/.test(vid)) throw new HttpError(400, 'bad version')
  const root = path.join(versionsDir(id), vid, 'files')
  if (!fs.existsSync(root)) throw new HttpError(404, 'version not found')
  const out: Record<string, string> = {}
  const walk = (dir: string) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, ent.name)
      const rel = path.relative(root, abs).split(path.sep).join('/')
      if (ent.isDirectory()) walk(abs)
      else if (isTextFile(rel)) out[rel] = fs.readFileSync(abs, 'utf8')
    }
  }
  walk(root)
  return out
}

export function lastVersionTime(id: string): number {
  return listVersions(id)[0]?.createdAt || 0
}
