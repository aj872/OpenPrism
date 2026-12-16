export interface ProjectMeta { id: string; name: string; mainFile: string; createdAt: number; updatedAt: number; template?: string }
export interface FileEntry { path: string; size: number; text: boolean }
export interface Diagnostic { severity: 'error' | 'warning'; file?: string; line?: number; message: string }
export interface CompileResult { ok: boolean; pdf: boolean; log: string; diagnostics: Diagnostic[]; durationMs: number; engine: string }
export interface VersionMeta { id: string; label: string; createdAt: number; author?: string; files: number }
export interface Paper {
  source: 'arxiv' | 'crossref'; id: string; title: string; authors: string[]; year?: number; venue?: string
  abstract?: string; url?: string; pdf?: string; doi?: string; bibtex: string
}
export interface TemplateInfo { id: string; name: string; description: string }
export interface ServerConfig { hasServerKey: boolean; baseUrl: string; model: string; templates: TemplateInfo[]; engine: string }

async function j<T>(r: Response): Promise<T> {
  const body = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(body.error || `Request failed (${r.status})`)
  return body as T
}
const json = (method: string, body?: unknown): RequestInit => ({
  method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
})
const P = (id: string) => `/api/projects/${encodeURIComponent(id)}`

const serverApi = {
  config: () => fetch('/api/config').then((r) => j<ServerConfig>(r)),
  projects: () => fetch('/api/projects').then((r) => j<ProjectMeta[]>(r)),
  createProject: (name: string, template: string) => fetch('/api/projects', json('POST', { name, template })).then((r) => j<ProjectMeta>(r)),
  importZip: (name: string, file: Blob) => fetch(`/api/projects/import?name=${encodeURIComponent(name)}`, { method: 'POST', body: file }).then((r) => j<ProjectMeta>(r)),
  project: (id: string) => fetch(P(id)).then((r) => j<ProjectMeta & { files: FileEntry[] }>(r)),
  updateProject: (id: string, patch: Partial<ProjectMeta>) => fetch(P(id), json('PATCH', patch)).then((r) => j<ProjectMeta>(r)),
  deleteProject: (id: string) => fetch(P(id), { method: 'DELETE' }).then((r) => j(r)),
  files: (id: string) => fetch(`${P(id)}/files`).then((r) => j<FileEntry[]>(r)),
  createFile: (id: string, path: string, content = '') => fetch(`${P(id)}/files`, json('POST', { path, content })).then((r) => j(r)),
  upload: (id: string, path: string, data: Blob) => fetch(`${P(id)}/upload?path=${encodeURIComponent(path)}`, { method: 'POST', body: data }).then((r) => j(r)),
  deleteFile: (id: string, path: string) => fetch(`${P(id)}/files?path=${encodeURIComponent(path)}`, { method: 'DELETE' }).then((r) => j(r)),
  rename: (id: string, from: string, to: string) => fetch(`${P(id)}/rename`, json('POST', { from, to })).then((r) => j(r)),
  compile: (id: string) => fetch(`${P(id)}/compile`, json('POST', {})).then((r) => j<CompileResult>(r)),
  pdfUrl: async (id: string): Promise<string | null> => {
    const u = `${P(id)}/output.pdf`
    const r = await fetch(u, { method: 'HEAD' }).catch(() => null)
    return r?.ok ? `${u}?v=${Date.now()}` : null
  },
  downloadZip: async (id: string, _name: string) => { location.href = `${P(id)}/export.zip` },
  rawBlobUrl: async (id: string, path: string) => `${P(id)}/raw/${path.split('/').map(encodeURIComponent).join('/')}`,
  syncInverse: (id: string, page: number, x: number, y: number) =>
    fetch(`${P(id)}/synctex/inverse?page=${page}&x=${x}&y=${y}`).then((r) => j<{ file: string; line: number } | null>(r)),
  syncForward: (id: string, file: string, line: number) =>
    fetch(`${P(id)}/synctex/forward?file=${encodeURIComponent(file)}&line=${line}`).then((r) => j<{ page: number; x: number; y: number } | null>(r)),
  versions: (id: string) => fetch(`${P(id)}/versions`).then((r) => j<VersionMeta[]>(r)),
  createVersion: (id: string, label: string, author?: string) => fetch(`${P(id)}/versions`, json('POST', { label, author })).then((r) => j<VersionMeta>(r)),
  versionFiles: (id: string, vid: string) => fetch(`${P(id)}/versions/${vid}`).then((r) => j<Record<string, string>>(r)),
  restoreVersion: (id: string, vid: string, author?: string) => fetch(`${P(id)}/versions/${vid}/restore`, json('POST', { author })).then((r) => j(r)),
  arxiv: (q: string, max = 10) => fetch(`/api/lit/arxiv?q=${encodeURIComponent(q)}&max=${max}`).then((r) => j<Paper[]>(r)),
  crossref: (q: string, max = 10) => fetch(`/api/lit/crossref?q=${encodeURIComponent(q)}&max=${max}`).then((r) => j<Paper[]>(r)),
  doi: (doi: string) => fetch(`/api/lit/doi?doi=${encodeURIComponent(doi)}`).then((r) => j<{ bibtex: string }>(r)),
}

/** Hosted (Vercel) builds keep projects in the browser; self-hosted builds use the Node server. */
export const BROWSER_MODE = import.meta.env.VITE_OPENPRISM_MODE === 'browser'

import { localApi } from './local'
export const api: typeof serverApi = BROWSER_MODE ? { ...serverApi, ...localApi } as typeof serverApi : serverApi
