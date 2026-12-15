/**
 * The AI proposes changes as SEARCH/REPLACE blocks. This format works with every model
 * (no function-calling support needed), and each block becomes an accept/reject diff card.
 *
 * <<<<<<< SEARCH path/to/file.tex
 * exact existing text
 * =======
 * replacement text
 * >>>>>>> REPLACE
 */
export interface EditBlock {
  file: string
  search: string
  replace: string
}

export type Segment = { kind: 'text'; text: string } | { kind: 'edit'; edit: EditBlock; index: number; partial?: boolean }

const START = /^<{5,9} ?SEARCH\s*(.*)$/
const MID = /^={5,9}\s*$/
const END = /^>{5,9} ?REPLACE\s*$/

export function parseSegments(text: string, defaultFile: string): Segment[] {
  const lines = text.split('\n')
  const out: Segment[] = []
  let buf: string[] = []
  let i = 0
  let n = 0
  const flush = () => { if (buf.length) { out.push({ kind: 'text', text: buf.join('\n') }); buf = [] } }
  while (i < lines.length) {
    const m = lines[i].match(START)
    if (!m) { buf.push(lines[i]); i++; continue }
    // Drop a ``` fence line that wraps the block.
    if (buf.length && /^```\w*\s*$/.test(buf[buf.length - 1])) buf.pop()
    flush()
    const file = (m[1] || '').trim().replace(/^file[=:]\s*/, '').replace(/^["'`]|["'`]$/g, '') || defaultFile
    const search: string[] = []
    const replace: string[] = []
    let j = i + 1
    while (j < lines.length && !MID.test(lines[j])) search.push(lines[j++])
    let complete = false
    if (j < lines.length) {
      j++
      while (j < lines.length && !END.test(lines[j])) replace.push(lines[j++])
      if (j < lines.length) { complete = true; j++ }
    }
    out.push({ kind: 'edit', index: n++, partial: !complete, edit: { file, search: search.join('\n'), replace: replace.join('\n') } })
    i = j
    if (i < lines.length && /^```\s*$/.test(lines[i])) i++
  }
  flush()
  return out
}

export const parseEdits = (text: string, defaultFile: string) =>
  parseSegments(text, defaultFile).filter((s): s is Extract<Segment, { kind: 'edit' }> => s.kind === 'edit' && !s.partial).map((s) => s.edit)

/** Locate `search` in `doc`; exact first, then ignoring trailing whitespace / indentation. */
export function locate(doc: string, search: string): { from: number; to: number } | null {
  if (search === '') return null
  let idx = doc.indexOf(search)
  if (idx >= 0) return { from: idx, to: idx + search.length }
  const trimmed = search.replace(/^\n+|\n+$/g, '')
  idx = doc.indexOf(trimmed)
  if (idx >= 0) return { from: idx, to: idx + trimmed.length }
  // Line-based fuzzy match on trimmed lines.
  const sl = trimmed.split('\n').map((l) => l.trim())
  const dl = doc.split('\n')
  const offsets: number[] = []
  let o = 0
  for (const l of dl) { offsets.push(o); o += l.length + 1 }
  outer: for (let s = 0; s + sl.length <= dl.length; s++) {
    for (let k = 0; k < sl.length; k++) if (dl[s + k].trim() !== sl[k]) continue outer
    const from = offsets[s]
    const last = s + sl.length - 1
    return { from, to: offsets[last] + dl[last].length }
  }
  return null
}

export type ApplyResult = { ok: true; from: number; to: number; insert: string } | { ok: false; error: string }

export function planEdit(doc: string | undefined, e: EditBlock): ApplyResult {
  if (doc === undefined) return e.search.trim() === '' ? { ok: true, from: 0, to: 0, insert: e.replace } : { ok: false, error: `File ${e.file} does not exist` }
  if (e.search.trim() === '') {
    // Empty SEARCH on an existing file means append.
    const sep = doc.endsWith('\n') || doc === '' ? '' : '\n'
    return { ok: true, from: doc.length, to: doc.length, insert: sep + e.replace + (e.replace.endsWith('\n') ? '' : '\n') }
  }
  const loc = locate(doc, e.search)
  if (!loc) return { ok: false, error: 'Could not find the text to replace (the file may have changed).' }
  let insert = e.replace
  if (e.search.endsWith('\n') && !insert.endsWith('\n') && doc.slice(loc.from, loc.to).endsWith('\n')) insert += '\n'
  return { ok: true, from: loc.from, to: loc.to, insert }
}
