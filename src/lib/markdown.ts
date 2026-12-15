import { marked } from 'marked'
import katex from 'katex'

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Markdown + KaTeX math for chat messages. Raw HTML from the model is escaped. */
export function renderMarkdown(src: string): string {
  const stash: string[] = []
  const keep = (html: string) => `\u0000${stash.push(html) - 1}\u0000`
  // Protect code first so math/HTML handling skips it.
  let s = src.replace(/```([\w-]*)\n([\s\S]*?)(```|$)/g, (_m, lang, code) =>
    keep(`<pre class="code"><div class="code-lang">${escapeHtml(lang || 'code')}</div><code>${escapeHtml(code.replace(/\n$/, ''))}</code></pre>`))
  s = s.replace(/`([^`\n]+)`/g, (_m, c) => keep(`<code>${escapeHtml(c)}</code>`))
  const math = (tex: string, display: boolean) => {
    try { return keep(katex.renderToString(tex, { displayMode: display, throwOnError: false, output: 'html' })) }
    catch { return keep(`<code>${escapeHtml(tex)}</code>`) }
  }
  s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_m, t) => math(t, true))
  s = s.replace(/\\\[([\s\S]+?)\\\]/g, (_m, t) => math(t, true))
  s = s.replace(/\\\(([\s\S]+?)\\\)/g, (_m, t) => math(t, false))
  s = s.replace(/(^|[^\\$])\$([^$\n]+?)\$(?!\d)/g, (_m, pre, t) => pre + math(t, false))
  s = s.replace(/</g, '&lt;')
  let html = marked.parse(s, { async: false, gfm: true, breaks: false }) as string
  html = html.replace(/\u0000(\d+)\u0000/g, (_m, i) => stash[Number(i)])
  return html
}

export function renderKatex(tex: string, display = true): string {
  try { return katex.renderToString(tex, { displayMode: display, throwOnError: false }) } catch { return '' }
}
