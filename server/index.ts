import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import express, { type NextFunction, type Request, type Response } from 'express'
import { WebSocketServer } from 'ws'
import {
  createProject, deleteProject, exportZip, importZip, listFiles, listProjects, readMeta, writeMeta, safePath,
  isTextFile, HttpError, createVersion, listVersions, versionFiles, lastVersionTime, projectDir,
} from './projects.js'
import { TEMPLATES } from './templates.js'
import { attachCollab, flushRoom, flushAll, treeChanged, getRoom, setFileText, dropRoom } from './collab.js'
import { compile, outDir, syncForward, syncInverse, getTectonic } from './compile.js'
import { chatProxy, modelsProxy, serverDefaults } from './ai.js'
import { searchArxiv, searchCrossref, doiToBibtex } from './literature.js'

const PORT = Number(process.env.PORT || 3210)
const HOST = process.env.HOST || '127.0.0.1'
const app = express()
app.disable('x-powered-by')

type H = (req: Request, res: Response) => unknown
const wrap = (fn: H) => async (req: Request, res: Response, next: NextFunction) => {
  try { await fn(req, res) } catch (e) { next(e) }
}
const pid = (req: Request) => {
  const id = String(req.params.id)
  readMeta(id)
  return id
}

app.get('/api/config', (_req, res) => {
  res.json({ ...serverDefaults(), templates: TEMPLATES.map(({ id, name, description }) => ({ id, name, description })), engine: process.env.OPENPRISM_ENGINE || 'tectonic' })
})

// ---- projects ----
app.get('/api/projects', wrap((_req, res) => res.json(listProjects())))
app.post('/api/projects', express.json(), wrap((req, res) => {
  const name = String(req.body?.name || 'Untitled paper').slice(0, 200)
  res.json(createProject(name, req.body?.template))
}))
app.post('/api/projects/import', express.raw({ type: '*/*', limit: '200mb' }), wrap((req, res) => {
  const name = String(req.query.name || 'Imported project').replace(/\.zip$/i, '').slice(0, 200)
  res.json(importZip(name, req.body as Buffer))
}))
app.get('/api/projects/:id', wrap((req, res) => {
  const id = pid(req)
  res.json({ ...readMeta(id), files: listFiles(id) })
}))
app.patch('/api/projects/:id', express.json(), wrap((req, res) => {
  const m = readMeta(pid(req))
  if (typeof req.body?.name === 'string') m.name = req.body.name.slice(0, 200)
  if (typeof req.body?.mainFile === 'string') { safePath(m.id, req.body.mainFile); m.mainFile = req.body.mainFile }
  m.updatedAt = Date.now()
  writeMeta(m)
  res.json(m)
}))
app.delete('/api/projects/:id', wrap((req, res) => {
  const id = pid(req)
  dropRoom(id)
  deleteProject(id)
  res.json({ ok: true })
}))
app.get('/api/projects/:id/export.zip', wrap((req, res) => {
  const id = pid(req)
  flushRoom(id)
  const m = readMeta(id)
  res.setHeader('Content-Type', 'application/zip')
  res.setHeader('Content-Disposition', `attachment; filename="${m.name.replace(/[^\w.-]+/g, '_') || 'project'}.zip"`)
  res.send(exportZip(id))
}))

// ---- files ----
app.get('/api/projects/:id/files', wrap((req, res) => res.json(listFiles(pid(req)))))
app.post('/api/projects/:id/files', express.json({ limit: '20mb' }), wrap((req, res) => {
  const id = pid(req)
  const rel = String(req.body?.path || '')
  const abs = safePath(id, rel)
  if (fs.existsSync(abs)) throw new HttpError(409, 'A file with that name already exists')
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  const content = String(req.body?.content ?? '')
  fs.writeFileSync(abs, content)
  treeChanged(id, isTextFile(rel) ? { added: { [rel]: content } } : {})
  res.json({ ok: true })
}))
app.post('/api/projects/:id/upload', express.raw({ type: '*/*', limit: '100mb' }), wrap((req, res) => {
  const id = pid(req)
  const rel = String(req.query.path || '')
  const abs = safePath(id, rel)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, req.body as Buffer)
  treeChanged(id, isTextFile(rel) ? { added: { [rel]: (req.body as Buffer).toString('utf8') } } : {})
  res.json({ ok: true })
}))
app.get('/api/projects/:id/raw/*path', wrap((req, res) => {
  const id = pid(req)
  const rel = ([] as string[]).concat((req.params as any).path).join('/')
  const abs = safePath(id, rel)
  if (!fs.existsSync(abs)) throw new HttpError(404, 'not found')
  res.sendFile(abs, { dotfiles: "allow" })
}))
app.delete('/api/projects/:id/files', wrap((req, res) => {
  const id = pid(req)
  const rel = String(req.query.path || '')
  const abs = safePath(id, rel)
  flushRoom(id)
  const removed = listFiles(id).filter((f) => f.path === rel || f.path.startsWith(rel + '/')).map((f) => f.path)
  fs.rmSync(abs, { recursive: true, force: true })
  treeChanged(id, { removed })
  res.json({ ok: true })
}))
app.post('/api/projects/:id/rename', express.json(), wrap((req, res) => {
  const id = pid(req)
  const from = String(req.body?.from || ''), to = String(req.body?.to || '')
  const a = safePath(id, from), b = safePath(id, to)
  if (fs.existsSync(b)) throw new HttpError(409, 'Target already exists')
  flushRoom(id)
  const moved = listFiles(id).filter((f) => f.path === from || f.path.startsWith(from + '/'))
  fs.mkdirSync(path.dirname(b), { recursive: true })
  fs.renameSync(a, b)
  const added: Record<string, string> = {}
  for (const f of moved) {
    if (!f.text) continue
    const np = to + f.path.slice(from.length)
    added[np] = fs.readFileSync(safePath(id, np), 'utf8')
  }
  treeChanged(id, { added, removed: moved.map((f) => f.path) })
  const m = readMeta(id)
  if (moved.some((f) => f.path === m.mainFile)) { m.mainFile = to + m.mainFile.slice(from.length); writeMeta(m) }
  res.json({ ok: true })
}))

// ---- compile & preview ----
app.post('/api/projects/:id/compile', express.json(), wrap(async (req, res) => {
  const id = pid(req)
  flushRoom(id)
  const result = await compile(id, req.body?.main)
  if (result.pdf && Date.now() - lastVersionTime(id) > 15 * 60 * 1000) {
    try { createVersion(id, 'Auto-save', 'OpenPrism') } catch { /* non-fatal */ }
  }
  res.json(result)
}))
app.get('/api/projects/:id/output.pdf', wrap((req, res) => {
  const f = path.join(outDir(pid(req)), 'output.pdf')
  if (!fs.existsSync(f)) throw new HttpError(404, 'Not compiled yet')
  res.setHeader('Cache-Control', 'no-store')
  res.sendFile(f, { dotfiles: "allow" })
}))
app.get('/api/projects/:id/synctex/inverse', wrap((req, res) => {
  res.json(syncInverse(pid(req), Number(req.query.page), Number(req.query.x), Number(req.query.y)))
}))
app.get('/api/projects/:id/synctex/forward', wrap((req, res) => {
  res.json(syncForward(pid(req), String(req.query.file), Number(req.query.line)))
}))

// ---- versions ----
app.get('/api/projects/:id/versions', wrap((req, res) => res.json(listVersions(pid(req)))))
app.post('/api/projects/:id/versions', express.json(), wrap((req, res) => {
  const id = pid(req)
  flushRoom(id)
  res.json(createVersion(id, String(req.body?.label || 'Snapshot').slice(0, 200), req.body?.author))
}))
app.get('/api/projects/:id/versions/:vid', wrap((req, res) => res.json(versionFiles(pid(req), String(req.params.vid)))))
app.post('/api/projects/:id/versions/:vid/restore', express.json(), wrap((req, res) => {
  const id = pid(req)
  flushRoom(id)
  createVersion(id, 'Before restore', req.body?.author)
  const files = versionFiles(id, String(req.params.vid))
  const current = new Set(listFiles(id).filter((f) => f.text).map((f) => f.path))
  const added: Record<string, string> = {}
  for (const [p, content] of Object.entries(files)) {
    if (current.has(p)) setFileText(id, p, content)
    else {
      const abs = safePath(id, p)
      fs.mkdirSync(path.dirname(abs), { recursive: true })
      fs.writeFileSync(abs, content)
      added[p] = content
    }
  }
  treeChanged(id, { added })
  res.json({ ok: true })
}))

// ---- AI (OpenAI-compatible proxy) ----
app.post('/api/ai/chat', express.json({ limit: '50mb' }), wrap(chatProxy))
app.post('/api/ai/models', express.json(), wrap(modelsProxy))

// ---- literature ----
app.get('/api/lit/arxiv', wrap(async (req, res) => res.json(await searchArxiv(String(req.query.q || ''), Math.min(Number(req.query.max) || 10, 30)))))
app.get('/api/lit/crossref', wrap(async (req, res) => res.json(await searchCrossref(String(req.query.q || ''), Math.min(Number(req.query.max) || 10, 30)))))
app.get('/api/lit/doi', wrap(async (req, res) => res.json({ bibtex: await doiToBibtex(String(req.query.doi || '')) })))

// ---- static client (production) ----
const dist = path.resolve(process.cwd(), 'dist')
if (fs.existsSync(dist)) {
  app.use(express.static(dist))
  app.get(/^\/(?!api\/|yjs\/).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html'), { dotfiles: 'allow' }))
}

app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  const status = err instanceof HttpError ? err.status : 500
  if (status === 500) console.error(err)
  res.status(status).json({ error: err?.message || 'Server error' })
})

const server = http.createServer(app)
const wss = new WebSocketServer({ noServer: true })
attachCollab(wss)
server.on('upgrade', (req, socket, head) => {
  if (!req.url?.startsWith('/yjs/')) return socket.destroy()
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req))
})

server.listen(PORT, HOST, () => {
  console.log(`\n  OpenPrism server on http://${HOST}:${PORT}\n`)
  // Warm up: make sure a TeX engine is available (downloads Tectonic once if needed).
  if ((process.env.OPENPRISM_ENGINE || 'tectonic') === 'tectonic') getTectonic().catch((e) => console.warn('[compile]', e.message))
})

const shutdown = () => { try { flushAll() } finally { process.exit(0) } }
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
void getRoom; void projectDir
