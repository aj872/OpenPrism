/**
 * Compilation. Default engine is Tectonic: a single self-contained binary that fetches only
 * the TeX packages a document needs, so there is no TeX Live install. If it is not on PATH,
 * OpenPrism downloads it once into ~/.openprism/bin. Set OPENPRISM_ENGINE=latexmk to use a
 * local TeX Live / MiKTeX instead.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { spawn, execFileSync } from 'node:child_process'
import { projectDir, safePath, META_DIR, readMeta } from './projects.js'

export interface Diagnostic {
  severity: 'error' | 'warning'
  file?: string
  line?: number
  message: string
}

export interface CompileResult {
  ok: boolean
  pdf: boolean
  log: string
  diagnostics: Diagnostic[]
  durationMs: number
  engine: string
}

const BIN_DIR = path.join(os.homedir(), '.openprism', 'bin')
let tectonicPath: string | null = null
let downloading: Promise<string> | null = null

function which(cmd: string): string | null {
  try {
    const out = execFileSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { stdio: ['ignore', 'pipe', 'ignore'] })
    return out.toString().split(/\r?\n/)[0].trim() || null
  } catch { return null }
}

async function downloadTectonic(): Promise<string> {
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64'
  const target =
    process.platform === 'darwin' ? `${arch}-apple-darwin` :
    process.platform === 'win32' ? 'x86_64-pc-windows-msvc' :
    `${arch}-unknown-linux-musl`
  console.log(`[compile] Tectonic not found; downloading it for ${target} ...`)
  const rel = await (await fetch('https://api.github.com/repos/tectonic-typesetting/tectonic/releases/latest', {
    headers: { 'User-Agent': 'OpenPrism' },
  })).json() as any
  const asset = rel.assets?.find((a: any) => a.name.includes(target) && /\.(tar\.gz|zip)$/.test(a.name))
  if (!asset) throw new Error('No Tectonic build for this platform. Install Tectonic or TeX Live and set OPENPRISM_ENGINE.')
  const buf = Buffer.from(await (await fetch(asset.browser_download_url)).arrayBuffer())
  fs.mkdirSync(BIN_DIR, { recursive: true })
  const archive = path.join(BIN_DIR, asset.name)
  fs.writeFileSync(archive, buf)
  if (asset.name.endsWith('.zip')) {
    const AdmZip = (await import('adm-zip')).default
    new AdmZip(archive).extractAllTo(BIN_DIR, true)
  } else {
    execFileSync('tar', ['xzf', archive, '-C', BIN_DIR])
  }
  fs.rmSync(archive)
  const bin = path.join(BIN_DIR, process.platform === 'win32' ? 'tectonic.exe' : 'tectonic')
  fs.chmodSync(bin, 0o755)
  console.log('[compile] Tectonic installed at', bin)
  return bin
}

export async function getTectonic(): Promise<string> {
  if (tectonicPath) return tectonicPath
  const local = path.join(BIN_DIR, process.platform === 'win32' ? 'tectonic.exe' : 'tectonic')
  const found = process.env.TECTONIC_PATH || which('tectonic') || (fs.existsSync(local) ? local : null)
  if (found) return (tectonicPath = found)
  downloading ??= downloadTectonic()
  tectonicPath = await downloading
  return tectonicPath
}

function run(cmd: string, args: string[], cwd: string, timeoutMs = 180000): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd, env: process.env })
    let out = ''
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (out += d))
    const t = setTimeout(() => { out += '\n[OpenPrism] compile timed out\n'; p.kill('SIGKILL') }, timeoutMs)
    p.on('close', (code) => { clearTimeout(t); resolve({ code: code ?? 1, out }) })
    p.on('error', (e) => { clearTimeout(t); resolve({ code: 1, out: out + '\n' + e.message }) })
  })
}

const running = new Map<string, Promise<CompileResult>>()

export function compile(id: string, mainOverride?: string): Promise<CompileResult> {
  const existing = running.get(id)
  if (existing) return existing
  const p = doCompile(id, mainOverride).finally(() => running.delete(id))
  running.set(id, p)
  return p
}

export const outDir = (id: string) => path.join(projectDir(id), META_DIR, 'out')

async function doCompile(id: string, mainOverride?: string): Promise<CompileResult> {
  const start = Date.now()
  const meta = readMeta(id)
  const main = mainOverride || meta.mainFile
  safePath(id, main)
  const root = projectDir(id)
  const out = outDir(id)
  fs.mkdirSync(out, { recursive: true })
  const base = path.basename(main, '.tex')
  const engine = (process.env.OPENPRISM_ENGINE || 'tectonic').toLowerCase()
  let res: { code: number; out: string }
  if (engine === 'latexmk') {
    res = await run('latexmk', ['-pdf', '-interaction=nonstopmode', '-synctex=1', '-file-line-error', `-outdir=${out}`, main], root)
  } else {
    const bin = await getTectonic()
    res = await run(bin, ['-X', 'compile', main, '--outdir', out, '--synctex', '--keep-logs', '--keep-intermediates'], root)
  }
  // Tectonic writes output next to the main file's name; for nested mains use basename.
  const pdfPath = path.join(out, base + '.pdf')
  const pdf = fs.existsSync(pdfPath) && fs.statSync(pdfPath).mtimeMs >= start - 1000
  if (pdf) fs.copyFileSync(pdfPath, path.join(out, 'output.pdf'))
  const synctex = path.join(out, base + '.synctex.gz')
  if (pdf && fs.existsSync(synctex)) fs.copyFileSync(synctex, path.join(out, 'output.synctex.gz'))
  const texLog = path.join(out, base + '.log')
  const fullLog = res.out + (fs.existsSync(texLog) ? '\n\n===== ' + base + '.log =====\n' + fs.readFileSync(texLog, 'utf8') : '')
  const diagnostics = parseDiagnostics(res.out, fs.existsSync(texLog) ? fs.readFileSync(texLog, 'utf8') : '', main)
  return { ok: res.code === 0 && pdf, pdf, log: fullLog, diagnostics, durationMs: Date.now() - start, engine }
}

/** Parse Tectonic's summary lines and the TeX log into structured diagnostics. */
export function parseDiagnostics(tool: string, texLog: string, main: string): Diagnostic[] {
  const diags: Diagnostic[] = []
  const seen = new Set<string>()
  const push = (d: Diagnostic) => {
    const k = `${d.severity}|${d.file}|${d.line}|${d.message}`
    if (!seen.has(k)) { seen.add(k); diags.push(d) }
  }
  for (const line of tool.split(/\r?\n/)) {
    const m = line.match(/^(error|warning): (?:([^\s:][^:]*\.(?:tex|bib|sty|cls)):(\d+): )?(.*)$/)
    if (!m) continue
    const msg = m[4].trim()
    if (/^halted on potentially-recoverable error/.test(msg) || /^the TeX engine had an error/.test(msg)) continue
    push({ severity: m[1] as any, file: m[2]?.replace(/^\.\//, ''), line: m[3] ? Number(m[3]) : undefined, message: msg })
  }
  // file-line-error style "./file.tex:12: message" and classic "! message ... l.12"
  const lines = texLog.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const fl = lines[i].match(/^(\.?\/?[^:\s]+\.tex):(\d+): (.*)$/)
    if (fl) { push({ severity: 'error', file: fl[1].replace(/^\.\//, ''), line: Number(fl[2]), message: fl[3] }); continue }
    if (lines[i].startsWith('! ')) {
      let ln: number | undefined
      for (let j = i + 1; j < Math.min(i + 12, lines.length); j++) {
        const l = lines[j].match(/^l\.(\d+)/)
        if (l) { ln = Number(l[1]); break }
      }
      if (!diags.some((d) => d.severity === 'error' && d.line === ln && d.message.includes(lines[i].slice(2, 30))))
        push({ severity: 'error', file: ln ? undefined : undefined, line: ln, message: lines[i].slice(2) })
    }
    const w = lines[i].match(/^(?:LaTeX|Package \w+) Warning: (.*?)(?: on input line (\d+))?\.?$/)
    if (w) push({ severity: 'warning', line: w[2] ? Number(w[2]) : undefined, message: w[1] })
  }
  for (const d of diags) if (d.line && !d.file) d.file = main
  return diags
}

// ---------------- SyncTeX ----------------

interface SyncRecord { file: string; line: number; page: number; x: number; y: number; w: number; h: number; d: number; box: boolean }
const syncCache = new Map<string, { mtime: number; recs: SyncRecord[] }>()

function loadSync(id: string): SyncRecord[] {
  const f = path.join(outDir(id), 'output.synctex.gz')
  if (!fs.existsSync(f)) return []
  const mtime = fs.statSync(f).mtimeMs
  const cached = syncCache.get(id)
  if (cached && cached.mtime === mtime) return cached.recs
  const text = zlib.gunzipSync(fs.readFileSync(f)).toString('utf8')
  const root = projectDir(id)
  const inputs = new Map<string, string>()
  let unit = 1, xoff = 0, yoff = 0, mag = 1000
  let page = 0
  const recs: SyncRecord[] = []
  const conv = (v: number) => ((v * unit) / 65536) * (mag / 1000) * (72 / 72.27)
  for (const line of text.split('\n')) {
    if (line.startsWith('Input:')) {
      const m = line.match(/^Input:(\d+):(.*)$/)
      if (m) {
        let p = m[2]
        if (path.isAbsolute(p)) p = path.relative(root, p)
        inputs.set(m[1], p.replace(/^\.\//, '').split(path.sep).join('/'))
      }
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
  syncCache.set(id, { mtime, recs })
  return recs
}

/** PDF point (page, x, y from top-left, in PDF points) → source location. */
export function syncInverse(id: string, page: number, x: number, y: number): { file: string; line: number } | null {
  const recs = loadSync(id).filter((r) => r.page === page && r.line > 0)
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
export function syncForward(id: string, file: string, line: number): { page: number; x: number; y: number } | null {
  const recs = loadSync(id).filter((r) => r.file === file)
  if (!recs.length) return null
  let bestLine = Infinity
  for (const r of recs) if (r.line >= line && r.line < bestLine) bestLine = r.line
  if (bestLine === Infinity) bestLine = Math.max(...recs.map((r) => r.line))
  const hits = recs.filter((r) => r.line === bestLine)
  const first = hits.sort((a, b) => a.page - b.page || a.y - b.y)[0]
  return { page: first.page, x: first.x, y: first.y - (first.h || 10) }
}
