import { getSettings } from './settings'
import { BROWSER_MODE } from './api'

/** In the hosted build, local models (Ollama, LM Studio) are called straight from the browser. */
const isLocal = (u: string) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\b/.test(u)
const direct = () => BROWSER_MODE && isLocal(getSettings().baseUrl)
function directInit(body: unknown): RequestInit {
  const s = getSettings()
  return { method: 'POST', headers: { 'Content-Type': 'application/json', ...(s.apiKey ? { Authorization: `Bearer ${s.apiKey}` } : {}) }, body: JSON.stringify(body) }
}

export type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string | ContentPart[] }

export interface StreamOpts {
  messages: ChatMessage[]
  model?: string
  kind?: 'chat' | 'fast' | 'vision'
  temperature?: number
  maxTokens?: number
  signal?: AbortSignal
  onDelta?: (text: string, full: string) => void
  onReasoning?: (text: string) => void
}

export class AIError extends Error {}

function provider() {
  const s = getSettings()
  return { baseUrl: s.baseUrl, apiKey: s.apiKey }
}

export function modelFor(kind: 'chat' | 'fast' | 'vision' = 'chat') {
  const s = getSettings()
  if (kind === 'fast') return s.fastModel || s.chatModel
  if (kind === 'vision') return s.visionModel || s.chatModel
  return s.chatModel
}

/** Stream a chat completion from any OpenAI-compatible provider (through the OpenPrism server). */
export async function streamChat(o: StreamOpts): Promise<string> {
  const s = getSettings()
  const body: any = {
    provider: provider(),
    model: o.model || modelFor(o.kind),
    messages: o.messages,
    stream: true,
    temperature: o.temperature ?? s.temperature,
  }
  if (o.maxTokens) body.max_tokens = o.maxTokens
  const res = direct()
    ? await fetch(s.baseUrl.replace(/\/+$/, '') + '/chat/completions', { ...directInit({ ...body, provider: undefined }), signal: o.signal })
    : await fetch('/api/ai/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: o.signal })
  if (!res.ok) {
    const j = await res.json().catch(() => ({}))
    throw new AIError((typeof j.error === 'string' ? j.error : j.error?.message) || `AI request failed (${res.status})`)
  }
  const ctype = res.headers.get('content-type') || ''
  if (ctype.includes('application/json')) {
    // Provider ignored stream: true.
    const j = await res.json()
    const text = j.choices?.[0]?.message?.content || ''
    o.onDelta?.(text, text)
    return text
  }
  const reader = res.body!.getReader()
  const dec = new TextDecoder()
  let buf = ''
  let full = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    let idx: number
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim()
      buf = buf.slice(idx + 1)
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (data === '[DONE]') return full
      try {
        const j = JSON.parse(data)
        if (j.error) throw new AIError(j.error.message || JSON.stringify(j.error))
        const d = j.choices?.[0]?.delta || {}
        const reasoning = d.reasoning_content || d.reasoning
        if (reasoning) o.onReasoning?.(reasoning)
        if (d.content) { full += d.content; o.onDelta?.(d.content, full) }
      } catch (e) {
        if (e instanceof AIError) throw e
      }
    }
  }
  return full
}

/** Non-streaming convenience wrapper. */
export const complete = (o: Omit<StreamOpts, 'onDelta'>) => streamChat(o)

/** Strip a wrapping ```lang fence if the model added one. */
export function unfence(s: string): string {
  const t = s.trim()
  const m = t.match(/^```[\w-]*\n([\s\S]*?)\n?```$/)
  return m ? m[1] : t
}

export async function listModels(baseUrl: string, apiKey: string) {
  if (BROWSER_MODE && isLocal(baseUrl)) {
    const r = await fetch(baseUrl.replace(/\/+$/, '') + '/models', { headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {} })
    const j = await r.json()
    return (j.data || []).map((m: any) => ({ id: m.id, name: m.id })) as { id: string; name: string; vision?: boolean; context?: number }[]
  }
  const r = await fetch('/api/ai/models', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: { baseUrl, apiKey } }) })
  const j = await r.json()
  if (!r.ok) throw new AIError(j.error || 'Could not list models')
  return j.models as { id: string; name: string; vision?: boolean; context?: number }[]
}
