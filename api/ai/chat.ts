import { resolve, headers } from '../../server/ai.js'
import { json, assertPublicUrl } from '../_util.js'

export async function POST(req: Request) {
  const { provider, ...body } = await req.json().catch(() => ({}))
  let cfg
  try { cfg = resolve(provider); assertPublicUrl(cfg.baseUrl) } catch (e: any) { return json({ error: e.message }, 400) }
  if (!body.model) body.model = cfg.model
  if (!body.model) return json({ error: 'No model set. Open Settings and choose a model.' }, 400)
  let upstream: Response
  try {
    upstream = await fetch(cfg.baseUrl + '/chat/completions', { method: 'POST', headers: headers(cfg.apiKey), body: JSON.stringify(body), signal: req.signal })
  } catch (e: any) {
    return json({ error: `Could not reach ${cfg.baseUrl}: ${e.message}` }, 502)
  }
  if (!upstream.ok || !upstream.body) {
    const text = await upstream.text().catch(() => '')
    let msg: any = text
    try { const j = JSON.parse(text); msg = j.error?.message || j.message || j.error || text } catch { /* raw */ }
    return json({ error: `Provider error ${upstream.status}: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`.slice(0, 2000) }, upstream.status || 502)
  }
  return new Response(upstream.body, {
    status: 200,
    headers: { 'Content-Type': upstream.headers.get('content-type') || 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' },
  })
}
