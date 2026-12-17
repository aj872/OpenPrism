/**
 * Stateless LaTeX compile for the hosted (browser-mode) deployment.
 * Body: { main: string, files: { [path]: { t?: string } | { b?: base64 } } }
 * Returns the PDF and SyncTeX (gzipped) as base64, plus the log and parsed diagnostics.
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { spawn } from 'node:child_process'
import { parseDiagnostics } from '../server/texlog.js'
import { json } from './_util.js'

const VERSION = '0.17.0'
const BUNDLED = path.join(process.cwd(), 'vendor', 'tectonic')
const BIN = '/tmp/tectonic-bin/tectonic'
const CACHE = '/tmp/tectonic-cache'
let ready: Promise<void> | null = null

function untarFile(tgz: Buffer, name: string): Buffer {
  const tar = zlib.gunzipSync(tgz)
  for (let off = 0; off + 512 <= tar.length;) {
    const fname = tar.subarray(off, off + 100).toString('utf8').replace(/\0.*$/s, '')
    if (!fname) break
    const size = parseInt(tar.subarray(off + 124, off + 136).toString('utf8').replace(/\0.*$/s, '').trim() || '0', 8)
    if (fname === name || fname.endsWith('/' + name)) return tar.subarray(off + 512, off + 512 + size)
    off += 512 + Math.ceil(size / 512) * 512
  }
  throw new Error(`${name} not found in archive`)
}

async function setup() {
  fs.mkdirSync(path.dirname(BIN), { recursive: true })
  if (!fs.existsSync(BIN)) {
    const bundled = path.join(BUNDLED, 'bin', 'tectonic')
    if (fs.existsSync(bundled)) fs.copyFileSync(bundled, BIN)
    else {
      const url = `https://github.com/tectonic-typesetting/tectonic/releases/download/tectonic%40${VERSION}/tectonic-${VERSION}-x86_64-unknown-linux-musl.tar.gz`
      const r = await fetch(url)
      if (!r.ok) throw new Error(`Could not download Tectonic (${r.status})`)
      fs.writeFileSync(BIN, untarFile(Buffer.from(await r.arrayBuffer()), 'tectonic'))
    }
    fs.chmodSync(BIN, 0o755)
  }
  if (!fs.existsSync(CACHE)) {
    const warm = path.join(BUNDLED, 'cache')
    if (fs.existsSync(warm)) fs.cpSync(warm, CACHE, { recursive: true })
    else fs.mkdirSync(CACHE, { recursive: true })
  }
}

function run(args: string[], cwd: string, timeoutMs: number): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    // A minimal environment: nothing from the function's own env (credentials, tokens) reaches TeX.
    const env = { PATH: '/usr/bin:/bin', HOME: '/tmp', LANG: 'C.UTF-8', TECTONIC_CACHE_DIR: CACHE }
    const p = spawn(BIN, args, { cwd, env })
    let out = ''
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (out += d))
    const t = setTimeout(() => { out += '\n[OpenPrism] compile timed out\n'; p.kill('SIGKILL') }, timeoutMs)
    p.on('close', (code) => { clearTimeout(t); resolve({ code: code ?? 1, out }) })
    p.on('error', (e) => { clearTimeout(t); resolve({ code: 1, out: out + '\n' + e.message }) })
  })
}

/**
 * TeX can \\input any file the process can read. Refuse sources that point at system locations.
 * (Defense in depth: the compiler also runs with --untrusted and an empty environment, and the
 * deployment holds no secrets of its own.)
 */
const SYSTEM_PATH = /(?<![\w.:/-])\/(proc|etc|var|sys|dev|root|home|opt|usr|tmp|run|mnt|lib|lib64|bin|sbin|boot|srv)(?![\w-])/
const SNEAKY = /\bself\/(environ|fd|root|cwd)\b|(^|[{\s,=])\.\.\//
function checkSource(path: string, text: string) {
  if (SYSTEM_PATH.test(text) || SNEAKY.test(text)) {
    throw new Error(`${path} refers to a system path (like /etc or /proc) or to a file outside the project. The hosted compiler only reads files inside your project.`)
  }
}

function safeRel(p: string) {
  const c = String(p).replace(/\\/g, '/').replace(/^\/+/, '')
  if (!c || c.includes('\0') || c.split('/').includes('..')) throw new Error(`Bad path: ${p}`)
  return c
}

export async function POST(req: Request) {
  const start = Date.now()
  let body: any
  try { body = await req.json() } catch { return json({ error: 'Invalid request (is the project over 4.5 MB?)' }, 400) }
  const files = body?.files || {}
  let main: string
  try { main = safeRel(body?.main || 'main.tex') } catch (e: any) { return json({ error: e.message }, 400) }
  try { ready ??= setup(); await ready } catch (e: any) { ready = null; return json({ error: `Compiler setup failed: ${e.message}` }, 500) }

  const dir = fs.mkdtempSync('/tmp/op-')
  try {
    for (const [p, f] of Object.entries<any>(files)) {
      if (typeof f?.t === 'string') checkSource(p, f.t)
      const abs = path.join(dir, safeRel(p))
      fs.mkdirSync(path.dirname(abs), { recursive: true })
      fs.writeFileSync(abs, typeof f?.t === 'string' ? f.t : Buffer.from(f?.b || '', 'base64'))
    }
    const out = path.join(dir, '.out')
    fs.mkdirSync(out)
    const res = await run(['-X', 'compile', main, '--outdir', out, '--synctex', '--keep-logs', '--untrusted'], dir, 250_000)
    const base = path.basename(main, '.tex')
    const pdfPath = path.join(out, base + '.pdf')
    const logPath = path.join(out, base + '.log')
    const syncPath = path.join(out, base + '.synctex.gz')
    const texLog = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : ''
    const pdf = fs.existsSync(pdfPath) ? fs.readFileSync(pdfPath) : null
    let synctex: string | null = null
    if (pdf && fs.existsSync(syncPath)) {
      const text = zlib.gunzipSync(fs.readFileSync(syncPath)).toString('utf8').split(dir + '/').join('')
      synctex = zlib.gzipSync(text).toString('base64')
    }
    if (pdf && pdf.length > 3_200_000) {
      return json({ ok: false, pdf: null, log: res.out, diagnostics: [{ severity: 'error', message: 'The PDF is larger than the hosted limit (about 3 MB). Compress images or self-host OpenPrism.' }], durationMs: Date.now() - start, engine: 'tectonic' })
    }
    const log = (res.out + (texLog ? `\n\n===== ${base}.log =====\n` + texLog : '')).slice(-200_000)
    return json({
      ok: res.code === 0 && !!pdf,
      pdf: pdf ? pdf.toString('base64') : null,
      synctex,
      log,
      diagnostics: parseDiagnostics(res.out, texLog, main),
      durationMs: Date.now() - start,
      engine: 'tectonic',
    })
  } catch (e: any) {
    const blocked = /system path/.test(e.message)
    return json(blocked
      ? { ok: false, pdf: null, log: e.message, diagnostics: [{ severity: 'error', message: e.message }], durationMs: Date.now() - start, engine: 'tectonic' }
      : { error: e.message }, blocked ? 200 : 500)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
