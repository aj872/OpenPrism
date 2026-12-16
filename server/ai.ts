/**
 * Thin proxy to any OpenAI-compatible Chat Completions API (OpenRouter, DeepSeek, Moonshot/Kimi,
 * Qwen/DashScope, Zhipu GLM, SiliconFlow, OpenAI, Groq, Together, Ollama, LM Studio, vLLM ...).
 * The browser sends the user's key with each request; the server never stores or logs it.
 * The proxy exists only because many providers do not allow browser (CORS) requests.
 * Operators can instead set OPENPRISM_BASE_URL / OPENPRISM_API_KEY / OPENPRISM_MODEL on the server.
 */
import type { Request, Response } from 'express'

interface ProviderCfg { baseUrl?: string; apiKey?: string; model?: string }

export function resolve(p: ProviderCfg = {}) {
  const baseUrl = (p.baseUrl || process.env.OPENPRISM_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/+$/, '')
  const apiKey = p.apiKey || process.env.OPENPRISM_API_KEY || ''
  const model = p.model || process.env.OPENPRISM_MODEL || ''
  if (!/^https?:\/\//.test(baseUrl)) throw new Error('Base URL must start with http:// or https://')
  return { baseUrl, apiKey, model }
}

export function headers(apiKey: string) {
  const h: Record<string, string> = { 'Content-Type': 'application/json', 'HTTP-Referer': 'https://github.com/aj872/OpenPrism', 'X-Title': 'OpenPrism' }
  if (apiKey) h.Authorization = `Bearer ${apiKey}`
  return h
}

export async function chatProxy(req: Request, res: Response) {
  const { provider, ...body } = req.body || {}
  let cfg
  try { cfg = resolve(provider) } catch (e: any) { return res.status(400).json({ error: e.message }) }
  if (!body.model) body.model = cfg.model
  if (!body.model) return res.status(400).json({ error: 'No model set. Open Settings and choose a model.' })
  const ac = new AbortController()
  res.on('close', () => { if (!res.writableEnded) ac.abort() })
  let upstream: globalThis.Response
  try {
    upstream = await fetch(cfg.baseUrl + '/chat/completions', {
      method: 'POST', headers: headers(cfg.apiKey), body: JSON.stringify(body), signal: ac.signal,
    })
  } catch (e: any) {
    return res.status(502).json({ error: `Could not reach ${cfg.baseUrl}: ${e.message}` })
  }
  if (!upstream.ok || !upstream.body) {
    const text = await upstream.text().catch(() => '')
    let msg = text
    try { const j = JSON.parse(text); msg = j.error?.message || j.message || j.error || text } catch { /* raw */ }
    return res.status(upstream.status || 502).json({ error: `Provider error ${upstream.status}: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`.slice(0, 2000) })
  }
  res.status(200)
  res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('X-Accel-Buffering', 'no')
  res.flushHeaders()
  const reader = upstream.body.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      res.write(Buffer.from(value))
    }
  } catch { /* client aborted */ }
  res.end()
}

export async function modelsProxy(req: Request, res: Response) {
  let cfg
  try { cfg = resolve(req.body?.provider) } catch (e: any) { return res.status(400).json({ error: e.message }) }
  try {
    const r = await fetch(cfg.baseUrl + '/models', { headers: headers(cfg.apiKey) })
    const j: any = await r.json().catch(() => ({}))
    if (!r.ok) return res.status(r.status).json({ error: j.error?.message || `HTTP ${r.status}` })
    const list = (j.data || j.models || []).map((m: any) => ({
      id: m.id || m.name,
      name: m.name || m.id,
      vision: Array.isArray(m.architecture?.input_modalities) ? m.architecture.input_modalities.includes('image') : undefined,
      context: m.context_length,
    }))
    res.json({ models: list })
  } catch (e: any) {
    res.status(502).json({ error: e.message })
  }
}

export function serverDefaults() {
  return {
    hasServerKey: !!process.env.OPENPRISM_API_KEY,
    baseUrl: process.env.OPENPRISM_BASE_URL || '',
    model: process.env.OPENPRISM_MODEL || '',
  }
}
