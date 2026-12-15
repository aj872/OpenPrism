import { useEffect, useRef } from 'react'
import * as Y from 'yjs'
import { EditorState, Compartment, StateEffect, StateField, Prec, type Extension } from '@codemirror/state'
import {
  EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, dropCursor,
  Decoration, type DecorationSet, WidgetType, ViewPlugin, type ViewUpdate, rectangularSelection, crosshairCursor,
} from '@codemirror/view'
import { defaultKeymap, indentWithTab } from '@codemirror/commands'
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search'
import { autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { foldGutter, foldKeymap, indentOnInput, syntaxHighlighting, defaultHighlightStyle, HighlightStyle } from '@codemirror/language'
import { lintGutter, setDiagnostics, type Diagnostic as CMDiagnostic } from '@codemirror/lint'
import { tags as t } from '@lezer/highlight'
import { latex, latexCompletionSource } from 'codemirror-lang-latex'
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next'
import type { Awareness } from 'y-protocols/awareness'
import { streamChat } from '../lib/ai'
import { GHOST_SYSTEM } from '../lib/prompts'
import { getSettings } from '../lib/settings'
import type { Diagnostic } from '../lib/api'

export interface CompletionData {
  labels: string[]
  cites: { key: string; detail?: string }[]
  files: string[]
}

export interface EditorHandlers {
  onCompile: () => void
  onInlineEdit: (view: EditorView) => void
  onComment: (view: EditorView) => void
  onSelection: (view: EditorView) => void
  getCompletionData: () => CompletionData
}

interface Props {
  ytext: Y.Text
  awareness: Awareness
  path: string
  diagnostics: Diagnostic[]
  commentRanges: { from: number; to: number; id: string; active: boolean }[]
  handlers: EditorHandlers
  onView: (view: EditorView | null) => void
  dark: boolean
}

// ---------- Ghost-text AI autocomplete ----------

const setGhost = StateEffect.define<{ pos: number; text: string } | null>()
const ghostField = StateField.define<{ pos: number; text: string } | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setGhost)) return e.value
    if (tr.docChanged || tr.selection) return null
    return v
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v
    ? Decoration.set([Decoration.widget({ widget: new GhostWidget(v.text), side: 1 }).range(v.pos)])
    : Decoration.none),
})

class GhostWidget extends WidgetType {
  constructor(readonly text: string) { super() }
  eq(o: GhostWidget) { return o.text === this.text }
  toDOM() {
    const s = document.createElement('span')
    s.className = 'cm-ghost'
    s.textContent = this.text
    return s
  }
}

function ghostPlugin(): Extension {
  return [
    ghostField,
    ViewPlugin.fromClass(class {
      timer: any
      ctrl?: AbortController
      constructor(readonly view: EditorView) {}
      update(u: ViewUpdate) {
        if (!u.docChanged || !u.transactions.some((tr) => tr.isUserEvent('input.type'))) {
          if (u.docChanged || u.selectionSet) { clearTimeout(this.timer); this.ctrl?.abort() }
          return
        }
        clearTimeout(this.timer)
        this.ctrl?.abort()
        this.timer = setTimeout(() => this.request(), 650)
      }
      async request() {
        const s = getSettings()
        if (!s.ghostText) return
        const { state } = this.view
        const sel = state.selection.main
        if (!sel.empty) return
        const pos = sel.head
        const line = state.doc.lineAt(pos)
        if (state.doc.sliceString(pos, line.to).trim().length > 2) return // only at end of line
        const prefix = state.doc.sliceString(Math.max(0, pos - 3000), pos)
        const suffix = state.doc.sliceString(pos, Math.min(state.doc.length, pos + 800))
        this.ctrl = new AbortController()
        const docAt = state.doc
        try {
          let text = await streamChat({
            kind: 'fast', signal: this.ctrl.signal, temperature: 0.2, maxTokens: 80,
            messages: [
              { role: 'system', content: GHOST_SYSTEM },
              { role: 'user', content: `${prefix}<CURSOR>${suffix}` },
            ],
          })
          text = text.replace(/^```\w*\n?|```$/g, '').replace(/<CURSOR>/g, '')
          if (!text.trim() || this.view.state.doc !== docAt || this.view.state.selection.main.head !== pos) return
          // Avoid duplicating text that already follows the cursor.
          if (suffix.startsWith(text)) return
          this.view.dispatch({ effects: setGhost.of({ pos, text: text.replace(/\n+$/, '') }) })
        } catch { /* aborted or failed: silently ignore */ }
      }
      destroy() { clearTimeout(this.timer); this.ctrl?.abort() }
    }),
    Prec.highest(keymap.of([
      {
        key: 'Tab',
        run: (view) => {
          const g = view.state.field(ghostField, false)
          if (!g) return false
          view.dispatch({ changes: { from: g.pos, insert: g.text }, selection: { anchor: g.pos + g.text.length }, effects: setGhost.of(null), userEvent: 'input.complete' })
          return true
        },
      },
      {
        key: 'Escape',
        run: (view) => {
          if (!view.state.field(ghostField, false)) return false
          view.dispatch({ effects: setGhost.of(null) })
          return true
        },
      },
    ])),
  ]
}

// ---------- Comment highlights ----------

export const setCommentMarks = StateEffect.define<{ from: number; to: number; id: string; active: boolean }[]>()
const commentField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes)
    for (const e of tr.effects) if (e.is(setCommentMarks)) {
      const len = tr.state.doc.length
      deco = Decoration.set(
        e.value.filter((r) => r.to > r.from && r.to <= len)
          .sort((a, b) => a.from - b.from)
          .map((r) => Decoration.mark({ class: r.active ? 'cm-comment-mark active' : 'cm-comment-mark', attributes: { 'data-comment': r.id } }).range(r.from, r.to)),
      )
    }
    return deco
  },
  provide: (f) => EditorView.decorations.from(f),
})

// ---------- Line flash (jump targets) ----------

export const flashLine = StateEffect.define<number>()
const flashField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes)
    for (const e of tr.effects) if (e.is(flashLine)) {
      const line = tr.state.doc.line(Math.min(Math.max(1, e.value), tr.state.doc.lines))
      deco = Decoration.set([Decoration.line({ class: 'cm-flash' }).range(line.from)])
    }
    return deco
  },
  provide: (f) => EditorView.decorations.from(f),
})

export function gotoLine(view: EditorView, line: number) {
  const l = view.state.doc.line(Math.min(Math.max(1, line), view.state.doc.lines))
  view.dispatch({ selection: { anchor: l.from }, effects: [EditorView.scrollIntoView(l.from, { y: 'center' }), flashLine.of(line)] })
  view.focus()
}

// ---------- Theme ----------

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.function(t.variableName), t.macroName], color: 'var(--syn-cmd)' },
  { tag: [t.typeName, t.className, t.labelName], color: 'var(--syn-env)' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: 'var(--syn-comment)', fontStyle: 'italic' },
  { tag: [t.string, t.special(t.string), t.attributeValue], color: 'var(--syn-string)' },
  { tag: [t.number, t.integer, t.float], color: 'var(--syn-num)' },
  { tag: [t.bracket, t.brace, t.squareBracket, t.paren], color: 'var(--syn-bracket)' },
  { tag: [t.heading, t.heading1, t.heading2, t.heading3], color: 'var(--syn-heading)', fontWeight: '600' },
  { tag: [t.emphasis], fontStyle: 'italic' },
  { tag: [t.strong], fontWeight: '700' },
  { tag: [t.operator, t.processingInstruction, t.meta], color: 'var(--syn-math)' },
  { tag: [t.atom, t.bool, t.constant(t.name)], color: 'var(--syn-math)' },
])

const baseTheme = EditorView.theme({
  '&': { height: '100%', fontSize: '14px', backgroundColor: 'var(--bg-editor)', color: 'var(--fg)' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.6' },
  '.cm-content': { caretColor: 'var(--accent)', padding: '12px 0 120px' },
  '.cm-gutters': { backgroundColor: 'var(--bg-editor)', color: 'var(--fg-faint)', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'var(--active-line)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--fg-muted)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--selection) !important' },
  '.cm-cursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
  '.cm-tooltip': { backgroundColor: 'var(--bg-elev)', border: '1px solid var(--border)', borderRadius: '8px', boxShadow: 'var(--shadow)' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--accent)', color: 'white' },
  '.cm-panels': { backgroundColor: 'var(--bg-elev)', color: 'var(--fg)' },
  '.cm-searchMatch': { backgroundColor: 'var(--search-match)' },
  '.cm-foldGutter span': { color: 'var(--fg-faint)' },
})

// ---------- Project-aware completions (\ref, \cite, \input, \includegraphics) ----------

function projectCompletions(get: () => CompletionData) {
  return (ctx: CompletionContext): CompletionResult | null => {
    const before = ctx.matchBefore(/\\([a-zA-Z]*(?:ref|cite[a-zA-Z]*|input|include|includegraphics|subfile))\*?(?:\[[^\]]*\])*\{[^}]*/)
    if (!before) return null
    const cmd = before.text.match(/^\\([a-zA-Z]+)/)![1]
    const brace = before.text.lastIndexOf('{')
    const inner = before.text.slice(brace + 1)
    const lastComma = inner.lastIndexOf(',')
    const from = before.from + brace + 1 + (lastComma + 1)
    const d = get()
    let options: { label: string; detail?: string; type?: string }[] = []
    if (/ref$/i.test(cmd)) options = d.labels.map((l) => ({ label: l, type: 'variable', detail: 'label' }))
    else if (/^cite|cite/i.test(cmd)) options = d.cites.map((c) => ({ label: c.key, detail: c.detail, type: 'text' }))
    else if (cmd === 'includegraphics') options = d.files.filter((f) => /\.(png|jpe?g|pdf|eps|svg)$/i.test(f)).map((f) => ({ label: f, type: 'namespace' }))
    else options = d.files.filter((f) => f.endsWith('.tex')).map((f) => ({ label: f.replace(/\.tex$/, ''), type: 'namespace' }))
    return { from, options, validFor: /^[^},]*$/ }
  }
}

export default function CodeEditor({ ytext, awareness, path, diagnostics, commentRanges, handlers, onView, dark }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const h = useRef(handlers)
  h.current = handlers
  const themeComp = useRef(new Compartment())

  useEffect(() => {
    const undoManager = new Y.UndoManager(ytext)
    const isTex = /\.(tex|sty|cls|ltx|dtx|tikz)$/i.test(path)
    const lang = isTex || path.endsWith('.bib') ? latex({ autoCloseTags: isTex, enableLinting: false, enableTooltips: isTex, enableAutocomplete: false, autoCloseBrackets: false }) : []
    const state = EditorState.create({
      doc: ytext.toString(),
      extensions: [
        lineNumbers(), highlightActiveLineGutter(), foldGutter(), drawSelection(), dropCursor(),
        EditorState.allowMultipleSelections.of(true), indentOnInput(), rectangularSelection(), crosshairCursor(),
        highlightActiveLine(), highlightSelectionMatches(), closeBrackets(), lintGutter(),
        EditorView.lineWrapping,
        lang,
        syntaxHighlighting(highlight), syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        autocompletion({ override: [projectCompletions(() => h.current.getCompletionData()), ...(isTex ? [latexCompletionSource(true)] : [])], icons: true }),
        baseTheme,
        themeComp.current.of(EditorView.theme({}, { dark })),
        ghostPlugin(), commentField, flashField,
        yCollab(ytext, awareness, { undoManager }),
        Prec.high(keymap.of([
          { key: 'Mod-s', preventDefault: true, run: () => { h.current.onCompile(); return true } },
          { key: 'Mod-Enter', preventDefault: true, run: () => { h.current.onCompile(); return true } },
          { key: 'Mod-k', preventDefault: true, run: (v) => { h.current.onInlineEdit(v); return true } },
          { key: 'Mod-Alt-m', preventDefault: true, run: (v) => { h.current.onComment(v); return true } },
          { key: 'Mod-b', run: (v) => wrapSel(v, '\\textbf{', '}') },
          { key: 'Mod-i', run: (v) => wrapSel(v, '\\textit{', '}') },
        ])),
        keymap.of([...yUndoManagerKeymap, ...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...foldKeymap, ...completionKeymap, indentWithTab]),
        EditorView.updateListener.of((u) => { if (u.selectionSet || u.focusChanged) h.current.onSelection(u.view) }),
      ],
    })
    const view = new EditorView({ state, parent: host.current! })
    viewRef.current = view
    onView(view)
    return () => { onView(null); view.destroy(); viewRef.current = null; undoManager.destroy() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ytext, awareness, path])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: themeComp.current.reconfigure(EditorView.theme({}, { dark })) })
  }, [dark])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const doc = view.state.doc
    const ds: CMDiagnostic[] = []
    for (const d of diagnostics) {
      if (!d.line || (d.file && d.file !== path)) continue
      if (d.line > doc.lines) continue
      const line = doc.line(d.line)
      ds.push({ from: line.from, to: line.to, severity: d.severity, message: d.message, source: 'LaTeX' })
    }
    view.dispatch(setDiagnostics(view.state, ds))
  }, [diagnostics, path, ytext])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: setCommentMarks.of(commentRanges) })
  }, [commentRanges])

  return <div className="editor-host" ref={host} />
}

function wrapSel(v: EditorView, a: string, b: string) {
  const sel = v.state.selection.main
  v.dispatch({
    changes: [{ from: sel.from, insert: a }, { from: sel.to, insert: b }],
    selection: sel.empty ? { anchor: sel.from + a.length } : { anchor: sel.from + a.length, head: sel.to + a.length },
  })
  return true
}
