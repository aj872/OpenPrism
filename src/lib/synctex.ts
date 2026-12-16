/** SyncTeX parsing and PDF <-> source lookup. Pure, used by the server and in the browser. */
export interface SyncRecord { file: string; line: number; page: number; x: number; y: number; w: number; h: number; d: number; box: boolean }

const normPath = (p: string, root: string) => {
  let r = p.replace(/\\/g, '/')
  const base = root.replace(/\\/g, '/').replace(/\/+$/, '')
  if (base && r.startsWith(base + '/')) r = r.slice(base.length + 1)
  return r.replace(/^(\.\/)+/, '')
}

export function parseSynctex(text: string, root = ''): SyncRecord[] {
  const inputs = new Map<string, string>()
  let unit = 1, xoff = 0, yoff = 0, mag = 1000
  let page = 0
  const recs: SyncRecord[] = []
  const conv = (v: number) => ((v * unit) / 65536) * (mag / 1000) * (72 / 72.27)
  for (const line of text.split('\n')) {
    if (line.startsWith('Input:')) {
      const m = line.match(/^Input:(\d+):(.*)$/)
      if (m) inputs.set(m[1], normPath(m[2], root))
      continue
    }
    if (line.startsWith('Unit:')) { unit = Number(line.slice(5)); continue }
    if (line.startsWith('X Offset:')) { xoff = Number(line.slice(9)); continue }
    if (line.startsWith('Y Offset:')) { yoff = Number(line.slice(9)); continue }
    if (line.startsWith('Magnification:')) { mag = Number(line.slice(14)); continue }
    const c = line[0]
    if (c === '{') { page = Number(line.slice(1)); continue }
    const m = line.match(/^([\[\(hvxkg$])(\d+),(\d+)(?:,\d+)?:(-?\d+),(-?\d+)(?::(-?\d+)(?:,(-?\d+),(-?\d+))?)?/)
    if (!m) continue
    const file = inputs.get(m[2])
    if (!file) continue
    const isBox = c === '[' || c === '(' || c === 'h' || c === 'v'
    recs.push({
      file, line: Number(m[3]), page,
      x: conv(Number(m[4]) + xoff), y: conv(Number(m[5]) + yoff),
      w: m[6] ? conv(Number(m[6])) : 0, h: m[7] ? conv(Number(m[7])) : 0, d: m[8] ? conv(Number(m[8])) : 0,
      box: isBox,
    })
  }
  return recs
}
/** PDF point (page, x, y from top-left, in PDF points) → source location. */
export function syncInverse(all: SyncRecord[], page: number, x: number, y: number): { file: string; line: number } | null {
  const recs = all.filter((r) => r.page === page && r.line > 0)
  if (!recs.length) return null
  // Prefer the smallest hbox containing the point, else nearest record on the same text line.
  let best: SyncRecord | null = null
  let bestArea = Infinity
  for (const r of recs) {
    if (r.box && r.w > 0 && x >= r.x && x <= r.x + r.w && y >= r.y - r.h && y <= r.y + r.d) {
      const area = r.w * (r.h + r.d)
      if (area < bestArea) { best = r; bestArea = area }
    }
  }
  if (best && bestArea < 40000) {
    // Within the box, pick the closest point record (more precise line).
    const pts = recs.filter((r) => !r.box && Math.abs(r.y - y) < 8)
    let near: SyncRecord | null = null, nd = Infinity
    for (const r of pts) { const dd = Math.abs(r.x - x) + Math.abs(r.y - y) * 3; if (dd < nd) { nd = dd; near = r } }
    const pick = near && nd < 200 ? near : best
    return { file: pick.file, line: pick.line }
  }
  let near: SyncRecord | null = null, nd = Infinity
  for (const r of recs) { const dd = Math.abs(r.x - x) + Math.abs(r.y - y) * 3; if (dd < nd) { nd = dd; near = r } }
  return near ? { file: near.file, line: near.line } : null
}

/** Source location → PDF position (page, y from top in PDF points). */
export function syncForward(all: SyncRecord[], file: string, line: number): { page: number; x: number; y: number } | null {
  const recs = all.filter((r) => r.file === file)
  if (!recs.length) return null
  let bestLine = Infinity
  for (const r of recs) if (r.line >= line && r.line < bestLine) bestLine = r.line
  if (bestLine === Infinity) bestLine = Math.max(...recs.map((r) => r.line))
  const hits = recs.filter((r) => r.line === bestLine)
  const first = hits.sort((a, b) => a.page - b.page || a.y - b.y)[0]
  return { page: first.page, x: first.x, y: first.y - (first.h || 10) }
}
