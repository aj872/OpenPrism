import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'
import { Awareness } from 'y-protocols/awareness'
import { getSettings } from './settings'
import { BROWSER_MODE } from './api'
import { localDoc } from './local'

export interface Comment {
  id: string
  file: string
  anchor: { start: any; end: any }
  quote: string
  text: string
  author: string
  color: string
  createdAt: number
  resolved?: boolean
  replies: { author: string; color: string; text: string; createdAt: number }[]
}

export interface Peer { clientId: number; name: string; color: string; file?: string }

/** A live connection to one project: shared Yjs doc + presence. */
export class ProjectSession {
  doc: Y.Doc
  /** Null in browser mode: the doc lives in IndexedDB and there is no server to sync with. */
  provider: WebsocketProvider | null
  awareness: Awareness
  synced: Promise<void>
  constructor(public projectId: string) {
    if (BROWSER_MODE) {
      const l = localDoc(projectId)
      this.doc = l.doc
      this.provider = null
      this.awareness = new Awareness(this.doc)
      this.synced = l.ready
    } else {
      this.doc = new Y.Doc()
      const proto = location.protocol === 'https:' ? 'wss' : 'ws'
      const provider = new WebsocketProvider(`${proto}://${location.host}/yjs`, projectId, this.doc, { disableBc: true })
      this.provider = provider
      this.awareness = provider.awareness
      this.synced = new Promise((res) => {
        if (provider.synced) return res()
        const h = (isSynced: boolean) => { if (isSynced) { provider.off('sync', h); res() } }
        provider.on('sync', h)
      })
    }
    const s = getSettings()
    this.setUser(s.userName, s.userColor)
  }
  setUser(name: string, color: string) {
    this.awareness.setLocalStateField('user', { name, color, colorLight: color + '33' })
  }
  setFile(file: string) { this.awareness.setLocalStateField('file', file) }
  text(path: string) { return this.doc.getText('file:' + path) }
  read(path: string) { return this.text(path).toString() }
  get comments() { return this.doc.getArray<Comment>('comments') }
  get meta() { return this.doc.getMap('meta') }
  peers(): Peer[] {
    const out: Peer[] = []
    this.awareness.getStates().forEach((st: any, clientId) => {
      if (clientId === this.doc.clientID || !st.user) return
      out.push({ clientId, name: st.user.name, color: st.user.color, file: st.file })
    })
    return out
  }
  updateComment(id: string, patch: Partial<Comment>) {
    const arr = this.comments
    const i = arr.toArray().findIndex((c) => c.id === id)
    if (i < 0) return
    const next = { ...arr.get(i), ...patch }
    this.doc.transact(() => { arr.delete(i, 1); arr.insert(i, [next]) })
  }
  deleteComment(id: string) {
    const i = this.comments.toArray().findIndex((c) => c.id === id)
    if (i >= 0) this.comments.delete(i, 1)
  }
  destroy() {
    if (this.provider) {
      this.provider.destroy()
      this.doc.destroy()
    } else {
      this.awareness.destroy() // the local doc is shared and stays open
    }
  }
}

/** Replace a range of a Y.Text (used by AI edits so every collaborator sees them live). */
export function applyToYText(t: Y.Text, from: number, to: number, insert: string) {
  t.doc!.transact(() => {
    if (to > from) t.delete(from, to - from)
    if (insert) t.insert(from, insert)
  }, 'ai')
}
