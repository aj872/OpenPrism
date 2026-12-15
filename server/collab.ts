/**
 * Real-time collaboration: one Yjs document per project, synced over WebSocket with
 * the standard y-websocket protocol. Each text file lives in the doc as Y.Text `file:<path>`;
 * comments live in Y.Array `comments`; `meta` carries a tree version so clients refetch the file list.
 * The doc state is persisted to disk and every text file is flushed back to the project folder,
 * so the folder on disk is always a plain LaTeX project you can compile anywhere.
 */
import fs from 'node:fs'
import path from 'node:path'
import type { IncomingMessage } from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'
import * as Y from 'yjs'
import * as syncProtocol from 'y-protocols/sync'
import * as awarenessProtocol from 'y-protocols/awareness'
import * as encoding from 'lib0/encoding'
import * as decoding from 'lib0/decoding'
import { listFiles, projectDir, readMeta, safePath, META_DIR, touch } from './projects.js'

const MSG_SYNC = 0
const MSG_AWARENESS = 1

interface Room {
  id: string
  doc: Y.Doc
  awareness: awarenessProtocol.Awareness
  conns: Map<WebSocket, Set<number>>
  written: Map<string, string>
  flushTimer?: NodeJS.Timeout
}

const rooms = new Map<string, Room>()
const statePath = (id: string) => path.join(projectDir(id), META_DIR, 'ydoc.bin')

/** Apply the minimal edit turning `ytext` into `target` (common prefix/suffix). */
export function setText(ytext: Y.Text, target: string) {
  const cur = ytext.toString()
  if (cur === target) return
  let start = 0
  while (start < cur.length && start < target.length && cur[start] === target[start]) start++
  let endCur = cur.length
  let endT = target.length
  while (endCur > start && endT > start && cur[endCur - 1] === target[endT - 1]) { endCur--; endT-- }
  if (endCur > start) ytext.delete(start, endCur - start)
  if (endT > start) ytext.insert(start, target.slice(start, endT))
}

export function getRoom(id: string): Room {
  let room = rooms.get(id)
  if (room) return room
  readMeta(id) // throws if missing
  const doc = new Y.Doc()
  const sp = statePath(id)
  if (fs.existsSync(sp)) {
    try { Y.applyUpdate(doc, fs.readFileSync(sp)) } catch (e) { console.warn('[collab] bad state for', id, e) }
  }
  room = { id, doc, awareness: new awarenessProtocol.Awareness(doc), conns: new Map(), written: new Map() }
  room.awareness.setLocalState(null)
  rooms.set(id, room)
  // Reconcile with disk: disk is the source of truth when it changed outside OpenPrism.
  doc.transact(() => {
    for (const f of listFiles(id)) {
      if (!f.text) continue
      const disk = fs.readFileSync(safePath(id, f.path), 'utf8')
      setText(doc.getText('file:' + f.path), disk)
      room!.written.set(f.path, disk)
    }
  }, 'server')
  const r = room
  doc.on('update', (update: Uint8Array, origin: unknown) => {
    const enc = encoding.createEncoder()
    encoding.writeVarUint(enc, MSG_SYNC)
    syncProtocol.writeUpdate(enc, update)
    const msg = encoding.toUint8Array(enc)
    for (const c of r.conns.keys()) if (c !== origin) send(r, c, msg)
    scheduleFlush(r)
  })
  room.awareness.on('update', ({ added, updated, removed }: any, origin: unknown) => {
    const changed = added.concat(updated, removed)
    if (origin instanceof WebSocket) {
      const ids = r.conns.get(origin)
      if (ids) { added.forEach((x: number) => ids.add(x)); removed.forEach((x: number) => ids.delete(x)) }
    }
    const enc = encoding.createEncoder()
    encoding.writeVarUint(enc, MSG_AWARENESS)
    encoding.writeVarUint8Array(enc, awarenessProtocol.encodeAwarenessUpdate(r.awareness, changed))
    const msg = encoding.toUint8Array(enc)
    for (const c of r.conns.keys()) send(r, c, msg)
  })
  return room
}

function scheduleFlush(r: Room) {
  clearTimeout(r.flushTimer)
  r.flushTimer = setTimeout(() => flushRoom(r.id), 600)
}

/** Write every changed text file to disk and persist the Yjs state. */
export function flushRoom(id: string) {
  const r = rooms.get(id)
  if (!r) return
  clearTimeout(r.flushTimer)
  let changed = false
  for (const f of listFiles(id)) {
    if (!f.text) continue
    const text = r.doc.getText('file:' + f.path).toString()
    if (r.written.get(f.path) !== text) {
      fs.writeFileSync(safePath(id, f.path), text)
      r.written.set(f.path, text)
      changed = true
    }
  }
  fs.mkdirSync(path.dirname(statePath(id)), { recursive: true })
  fs.writeFileSync(statePath(id), Y.encodeStateAsUpdate(r.doc))
  if (changed) touch(id)
}

/** Called after a REST change to the file tree (create, delete, rename, upload). */
export function treeChanged(id: string, opts: { added?: Record<string, string>; removed?: string[] } = {}) {
  const r = getRoom(id)
  r.doc.transact(() => {
    for (const [p, content] of Object.entries(opts.added || {})) {
      setText(r.doc.getText('file:' + p), content)
      r.written.set(p, content)
    }
    for (const p of opts.removed || []) {
      setText(r.doc.getText('file:' + p), '')
      r.written.delete(p)
    }
    const meta = r.doc.getMap('meta')
    meta.set('tree', ((meta.get('tree') as number) || 0) + 1)
  }, 'server')
}

export function roomText(id: string, file: string): string | undefined {
  const r = rooms.get(id)
  return r ? r.doc.getText('file:' + file).toString() : undefined
}

export function setFileText(id: string, file: string, content: string) {
  const r = getRoom(id)
  r.doc.transact(() => setText(r.doc.getText('file:' + file), content), 'server')
}

function send(r: Room, conn: WebSocket, msg: Uint8Array) {
  if (conn.readyState !== WebSocket.OPEN) return close(r, conn)
  try { conn.send(msg) } catch { close(r, conn) }
}

function close(r: Room, conn: WebSocket) {
  const ids = r.conns.get(conn)
  if (!ids) return
  r.conns.delete(conn)
  awarenessProtocol.removeAwarenessStates(r.awareness, [...ids], null)
  if (r.conns.size === 0) flushRoom(r.id)
  try { conn.close() } catch { /* ignore */ }
}

export function attachCollab(wss: WebSocketServer) {
  wss.on('connection', (conn: WebSocket, req: IncomingMessage) => {
    const id = decodeURIComponent((req.url || '').split('?')[0].replace(/^\/yjs\//, ''))
    let r: Room
    try { r = getRoom(id) } catch { conn.close(4404, 'no such project'); return }
    conn.binaryType = 'arraybuffer'
    r.conns.set(conn, new Set())
    conn.on('message', (data: ArrayBuffer) => {
      try {
        const dec = decoding.createDecoder(new Uint8Array(data))
        const enc = encoding.createEncoder()
        const type = decoding.readVarUint(dec)
        if (type === MSG_SYNC) {
          encoding.writeVarUint(enc, MSG_SYNC)
          syncProtocol.readSyncMessage(dec, enc, r.doc, conn)
          if (encoding.length(enc) > 1) send(r, conn, encoding.toUint8Array(enc))
        } else if (type === MSG_AWARENESS) {
          awarenessProtocol.applyAwarenessUpdate(r.awareness, decoding.readVarUint8Array(dec), conn)
        }
      } catch (e) { console.warn('[collab] message error', e) }
    })
    conn.on('close', () => close(r, conn))
    // Ping to detect dead connections.
    let alive = true
    conn.on('pong', () => { alive = true })
    const iv = setInterval(() => {
      if (!alive) { clearInterval(iv); return close(r, conn) }
      alive = false
      try { conn.ping() } catch { clearInterval(iv); close(r, conn) }
    }, 30000)
    conn.on('close', () => clearInterval(iv))
    // Initial sync step 1 + current awareness.
    const enc = encoding.createEncoder()
    encoding.writeVarUint(enc, MSG_SYNC)
    syncProtocol.writeSyncStep1(enc, r.doc)
    send(r, conn, encoding.toUint8Array(enc))
    const states = r.awareness.getStates()
    if (states.size > 0) {
      const e2 = encoding.createEncoder()
      encoding.writeVarUint(e2, MSG_AWARENESS)
      encoding.writeVarUint8Array(e2, awarenessProtocol.encodeAwarenessUpdate(r.awareness, [...states.keys()]))
      send(r, conn, encoding.toUint8Array(e2))
    }
  })
}

export function flushAll() {
  for (const id of rooms.keys()) {
    try { flushRoom(id) } catch { /* project may be deleted */ }
  }
}

export function dropRoom(id: string) {
  const r = rooms.get(id)
  if (!r) return
  clearTimeout(r.flushTimer)
  for (const c of r.conns.keys()) try { c.close(4404, 'project deleted') } catch { /* ignore */ }
  rooms.delete(id)
}
