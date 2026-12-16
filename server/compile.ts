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

import { parseDiagnostics, type Diagnostic } from './texlog.js'
import { parseSynctex, syncInverse as inverse, syncForward as forward, type SyncRecord } from '../src/lib/synctex.js'
export type { Diagnostic }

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

// ---------------- SyncTeX ----------------

const syncCache = new Map<string, { mtime: number; recs: SyncRecord[] }>()

function loadSync(id: string): SyncRecord[] {
  const f = path.join(outDir(id), 'output.synctex.gz')
  if (!fs.existsSync(f)) return []
  const mtime = fs.statSync(f).mtimeMs
  const cached = syncCache.get(id)
  if (cached && cached.mtime === mtime) return cached.recs
  const recs = parseSynctex(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8'), projectDir(id))
  syncCache.set(id, { mtime, recs })
  return recs
}

export const syncInverse = (id: string, page: number, x: number, y: number) => inverse(loadSync(id), page, x, y)
export const syncForward = (id: string, file: string, line: number) => forward(loadSync(id), file, line)
