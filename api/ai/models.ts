import { resolve, headers } from '../../server/ai.js'
import { json, assertPublicUrl } from '../_util.js'

export async function POST(req: Request) {
  const { provider } = await req.json().catch(() => ({}))
  let cfg
  try { cfg = resolve(provider); assertPublicUrl(cfg.baseUrl) } catch (e: any) { return json({ error: e.message }, 400) }
  try {
    const r = await fetch(cfg.baseUrl + '/models', { headers: headers(cfg.apiKey) })
    const j: any = await r.json().catch(() => ({}))
    if (!r.ok) return json({ error: j.error?.message || `HTTP ${r.status}` }, r.status)
    const models = (j.data || j.models || []).map((m: any) => ({
      id: m.id || m.name, name: m.name || m.id,
      vision: Array.isArray(m.architecture?.input_modalities) ? m.architecture.input_modalities.includes('image') : undefined,
      context: m.context_length,
    }))
    return json({ models })
  } catch (e: any) { return json({ error: e.message }, 502) }
}
