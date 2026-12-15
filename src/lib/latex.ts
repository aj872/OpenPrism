/** Small LaTeX helpers: outline, labels, citation keys, word count, bibliography file. */

export interface OutlineItem { level: number; title: string; file: string; line: number }

const LEVELS: Record<string, number> = { part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4, paragraph: 5 }

export function outline(files: Record<string, string>, order: string[]): OutlineItem[] {
  const items: OutlineItem[] = []
  for (const f of order) {
    const text = files[f]
    if (text == null || !f.endsWith('.tex')) continue
    text.split('\n').forEach((l, i) => {
      const m = l.replace(/(^|[^\\])%.*$/, '$1').match(/\\(part|chapter|section|subsection|subsubsection|paragraph)\*?\s*(?:\[[^\]]*\])?\s*\{((?:[^{}]|\{[^{}]*\})*)\}/)
      if (m) items.push({ level: LEVELS[m[1]], title: m[2].replace(/\\[a-zA-Z]+\s*/g, '').replace(/[{}]/g, ''), file: f, line: i + 1 })
    })
  }
  return items
}

/** Order .tex files by \input/\include from the main file so the outline follows the document. */
export function documentOrder(files: Record<string, string>, main: string): string[] {
  const seen = new Set<string>()
  const order: string[] = []
  const resolve = (name: string) => {
    const n = name.trim().replace(/^\.\//, '')
    return [n, n + '.tex'].find((c) => c in files)
  }
  const visit = (f: string) => {
    if (seen.has(f) || !(f in files)) return
    seen.add(f)
    order.push(f)
    const re = /\\(?:input|include|subfile)\{([^}]+)\}/g
    let m
    const body = files[f].replace(/(^|[^\\])%.*$/gm, '$1')
    while ((m = re.exec(body))) { const r = resolve(m[1]); if (r) visit(r) }
  }
  visit(main)
  for (const f of Object.keys(files).sort()) if (f.endsWith('.tex') && !seen.has(f)) order.push(f)
  return order
}

export function labels(files: Record<string, string>): { key: string; file: string }[] {
  const out: { key: string; file: string }[] = []
  for (const [f, t] of Object.entries(files)) {
    if (!f.endsWith('.tex')) continue
    const re = /\\label\{([^}]+)\}/g
    let m
    while ((m = re.exec(t))) out.push({ key: m[1], file: f })
  }
  return out
}

export interface BibEntry { key: string; type: string; title?: string; author?: string; year?: string; file: string }

export function bibEntries(files: Record<string, string>): BibEntry[] {
  const out: BibEntry[] = []
  for (const [f, t] of Object.entries(files)) {
    if (!f.endsWith('.bib')) continue
    const re = /@(\w+)\s*\{\s*([^,\s]+)\s*,([\s\S]*?)(?=\n\s*@|\s*$)/g
    let m
    while ((m = re.exec(t))) {
      if (/^(comment|string|preamble)$/i.test(m[1])) continue
      const field = (name: string) => m![3].match(new RegExp(`\\b${name}\\s*=\\s*[{"]([\\s\\S]*?)[}"]\\s*,?\\s*\\n`, 'i'))?.[1]?.replace(/[{}]/g, '').replace(/\s+/g, ' ')
      out.push({ key: m[2], type: m[1].toLowerCase(), title: field('title'), author: field('author'), year: field('year'), file: f })
    }
  }
  return out
}

/** The .bib file to add citations to: the one named in \bibliography / \addbibresource, else the first. */
export function bibFile(files: Record<string, string>, main: string): string {
  const text = files[main] || ''
  const m = text.match(/\\bibliography\{([^},]+)/) || text.match(/\\addbibresource\{([^}]+)\}/)
  if (m) {
    const name = m[1].trim()
    const withExt = name.endsWith('.bib') ? name : name + '.bib'
    return withExt
  }
  return Object.keys(files).find((f) => f.endsWith('.bib')) || 'references.bib'
}

/** Rough word count of the prose (commands, math and comments stripped). */
export function wordCount(text: string): number {
  const body = text.includes('\\begin{document}') ? text.split('\\begin{document}')[1] : text
  const stripped = body
    .replace(/(^|[^\\])%.*$/gm, '$1')
    .replace(/\\begin\{(equation|align|gather|multline|eqnarray|tikzpicture|figure|table)\*?\}[\s\S]*?\\end\{\1\*?\}/g, ' ')
    .replace(/\$\$[\s\S]*?\$\$|\$[^$]*\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)/g, ' ')
    .replace(/\\(cite|ref|eqref|label|includegraphics|input|include|bibliography\w*|usepackage|documentclass)\*?(\[[^\]]*\])?\{[^}]*\}/g, ' ')
    .replace(/\\[a-zA-Z]+\*?/g, ' ')
    .replace(/[{}\[\]~\\&_^]/g, ' ')
  return (stripped.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length
}

export function makeUniqueKey(key: string, existing: Set<string>) {
  if (!existing.has(key)) return key
  for (let c = 98; c < 123; c++) if (!existing.has(key + String.fromCharCode(c))) return key + String.fromCharCode(c)
  return key + Date.now().toString(36)
}
