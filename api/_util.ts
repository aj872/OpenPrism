export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

/** The hosted proxy only talks to public HTTPS endpoints (local models are called straight from the browser). */
export function assertPublicUrl(raw: string) {
  const u = new URL(raw)
  if (u.protocol !== 'https:') throw new Error('The hosted version only proxies https:// providers. For a local model (Ollama, LM Studio) the browser talks to it directly.')
  const h = u.hostname.toLowerCase()
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.)/.test(h) || h.includes(':') && !h.includes('.')) {
    throw new Error('Private network addresses are not allowed through the hosted proxy.')
  }
}
