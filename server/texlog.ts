/** Parse Tectonic / TeX output into structured diagnostics. Pure: shared by the Node server and Vercel functions. */
export interface Diagnostic {
  severity: 'error' | 'warning'
  file?: string
  line?: number
  message: string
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

