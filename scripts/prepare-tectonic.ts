/**
 * Vercel build step: bundle a Linux Tectonic binary and a pre-warmed package cache (formats + the
 * packages the templates and common papers use) so cold-start compiles don't download anything.
 * Skipped on non-Linux machines; the compile function falls back to downloading on demand.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { TEMPLATES } from '../server/templates.js'

const VERSION = '0.17.0'
const root = path.resolve('vendor/tectonic')
if (process.platform !== 'linux' && !process.env.FORCE_TECTONIC_PREP) {
  console.log('[prepare-tectonic] not on Linux; skipping (the function downloads Tectonic on demand)')
  process.exit(0)
}
fs.rmSync(root, { recursive: true, force: true })
fs.mkdirSync(path.join(root, 'bin'), { recursive: true })
const url = `https://github.com/tectonic-typesetting/tectonic/releases/download/tectonic%40${VERSION}/tectonic-${VERSION}-x86_64-unknown-linux-musl.tar.gz`
const tgz = path.join(os.tmpdir(), 'tectonic.tgz')
const r = await fetch(url)
if (!r.ok) throw new Error(`download failed ${r.status}`)
fs.writeFileSync(tgz, Buffer.from(await r.arrayBuffer()))
execFileSync('tar', ['xzf', tgz, '-C', path.join(root, 'bin')])
const bin = path.join(root, 'bin', 'tectonic')
fs.chmodSync(bin, 0o755)
console.log('[prepare-tectonic] binary ready', fs.statSync(bin).size, 'bytes')

const env = { ...process.env, TECTONIC_CACHE_DIR: path.join(root, 'cache'), HOME: os.tmpdir() }
const KITCHEN_SINK = String.raw`\documentclass{article}
\usepackage[utf8]{inputenc}\usepackage[T1]{fontenc}\usepackage{lmodern}
\usepackage{amsmath,amssymb,amsthm,mathtools,bm}\usepackage{graphicx,xcolor}\usepackage{geometry}
\usepackage{booktabs,multirow,array,tabularx}\usepackage{caption,subcaption,float,wrapfig}
\usepackage{enumitem}\usepackage{listings}\usepackage{algorithm,algpseudocode}\usepackage{siunitx}
\usepackage{tikz,pgfplots}\pgfplotsset{compat=1.18}\usepackage{natbib}\usepackage{url}\usepackage{microtype}
\usepackage{hyperref}\usepackage{cleveref}
\begin{document}Warm $\int_0^1 x\,dx$ \SI{3}{\meter}.\begin{tikzpicture}\begin{axis}\addplot{x};\end{axis}\end{tikzpicture}\end{document}
`
const docs: { name: string; files: Record<string, string> }[] = [
  ...TEMPLATES.map((t) => ({ name: t.id, files: t.files })),
  { name: 'kitchen-sink', files: { 'main.tex': KITCHEN_SINK } },
  { name: 'twocol-ieee', files: { 'main.tex': String.raw`\documentclass[conference]{IEEEtran}\begin{document}\title{T}\maketitle Hi\end{document}` } },
]
for (const d of docs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'warm-'))
  for (const [p, c] of Object.entries(d.files)) {
    fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true })
    fs.writeFileSync(path.join(dir, p), c.replace(/\{\{TITLE\}\}/g, 'Warm-up'))
  }
  const t0 = Date.now()
  try {
    execFileSync(bin, ['-X', 'compile', 'main.tex'], { cwd: dir, env, stdio: 'pipe', timeout: 400_000 })
    console.log(`[prepare-tectonic] warmed ${d.name} in ${Date.now() - t0} ms`)
  } catch (e: any) {
    console.log(`[prepare-tectonic] ${d.name} did not compile cleanly (cache still warmed): ${String(e.stderr || e.message).split('\n').slice(-3).join(' ')}`)
  }
  fs.rmSync(dir, { recursive: true, force: true })
}
const du = (p: string): number => fs.statSync(p).isDirectory() ? fs.readdirSync(p).reduce((n, f) => n + du(path.join(p, f)), 0) : fs.statSync(p).size
console.log(`[prepare-tectonic] cache size ${(du(path.join(root, 'cache')) / 1e6).toFixed(1)} MB`)
