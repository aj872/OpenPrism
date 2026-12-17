<div align="center">

# ▲ OpenPrism

**An open-source, AI-native LaTeX editor. Bring any model, paste a key, write.**

A free, self-hostable successor to OpenAI's Prism (shut down January 1, 2027):
real-time collaboration, an AI assistant that sees your whole paper, arXiv search with
automatic citations, whiteboard → LaTeX, and voice editing. Works with DeepSeek, Qwen, Kimi,
GLM, MiniMax, GPT, Claude, Gemini, Llama, or a fully local model.

![OpenPrism editor: file tree, LaTeX source, live PDF and the AI assistant with accepted diffs](docs/screenshot.jpg)

</div>

## Try it

**Hosted:** **https://openprism-alpha.vercel.app**. Open it, paste a key, write. Projects are saved privately in your browser.

## Self-host (full version, with real-time collaboration)

```bash
git clone https://github.com/aj872/OpenPrism && cd OpenPrism
npm install
npm run build && npm start        # → http://localhost:3210
```

Then click **add an API key**, paste any key, and you're done. OpenPrism detects the provider from
the key (`sk-or-…` → OpenRouter, `sk-ant-…` → Anthropic, `gsk_…` → Groq, …) and fills in sensible
models. No TeX install is needed: on first compile, OpenPrism downloads
[Tectonic](https://tectonic-typesetting.github.io), a single-binary TeX engine that fetches only
the packages your document uses.

For development with hot reload, run `npm run dev` (app on http://localhost:5173).

With Docker:

```bash
docker build -t openprism . && docker run -p 3210:3210 -v openprism-data:/data openprism
```

### Hosted vs self-hosted

The public site is a **browser-only** build (`npm run build:vercel`, `VITE_OPENPRISM_MODE=browser`):
projects live in the visitor's IndexedDB, and compiling, the AI proxy and literature search run as
stateless Vercel Functions. The compile function ships a Linux Tectonic binary plus a pre-warmed
package cache, and runs with `--untrusted`.

| | Hosted (Vercel) | Self-hosted (`npm start` / Docker) |
|---|---|---|
| AI assistant, citations, image → LaTeX, voice | ✅ | ✅ |
| Compile + SyncTeX | ✅ (≤ 4.5 MB projects) | ✅ no limits |
| Where projects live | your browser (export .zip to move) | server disk, plain folders |
| Real-time co-editing | ❌ | ✅ |
| Comments, history | ✅ (local) | ✅ (shared) |
| Local models (Ollama / LM Studio) | ✅ called directly from your browser* | ✅ |

\* Allow the site's origin in your local server, e.g. `OLLAMA_ORIGINS=https://openprism-alpha.vercel.app ollama serve`.

To deploy your own copy: `vercel link && vercel deploy --prod`.

## Moving from Prism

Export each project from prism.openai.com as a `.zip`, then drop it onto the OpenPrism home page
(or click **Import .zip**). Overleaf and Crixet exports work the same way. The main document is
detected automatically.

## Features

Every feature OpenAI listed for Prism, plus a few it lacked:

| | Prism | OpenPrism |
|---|---|---|
| Cloud LaTeX editor, nothing to install | ✅ | ✅ Tectonic auto-installs; or use your TeX Live (`OPENPRISM_ENGINE=latexmk`) |
| Source left, live PDF right, floating AI prompt | ✅ | ✅ Plus auto-compile and a resizable split |
| AI with the **full project as context** (text, equations, citations, figures, structure) | ✅ GPT-5.2 | ✅ **Any** OpenAI-compatible model |
| Chat to explore ideas and reason through problems | ✅ | ✅ Streams reasoning traces from thinking models |
| **Direct in-place edits** to the document | ✅ | ✅ Diff cards with Accept / Reject, or auto-apply |
| **Literature search (arXiv)** in the context of the manuscript | ✅ | ✅ The agent searches arXiv itself, cites, and writes BibTeX. Crossref and DOI import too |
| Create, refactor and reason over equations, citations and figures | ✅ | ✅ Plus `\ref`/`\cite` autocompletion from your labels and .bib |
| **Whiteboard / handwritten equations and diagrams → LaTeX** | ✅ | ✅ Photo, paste, or draw. Equation, TikZ diagram, booktabs table, or full page |
| **Voice editing** | ✅ | ✅ Speak an instruction; it is sent to the agent |
| **Real-time collaboration**, unlimited co-authors | ✅ | ✅ Yjs CRDT with live cursors and presence |
| Comments | ✅ | ✅ Anchored comments, replies, resolve, "Ask AI to address" |
| Revisions / version history | ✅ | ✅ Snapshots, diff against current, one-click restore |
| Automatic error checking | ✅ | ✅ Errors inline in the editor, plus "Fix with AI" |
| Unlimited projects, no compile limits | ✅ | ✅ It's your server |
| Inline AI edit on a selection (⌘K) | | ✅ |
| AI ghost-text autocomplete (Tab) | | ✅ Opt-in, uses your fast model |
| SyncTeX: double-click the PDF to jump to source, and back | | ✅ |
| Templates (article, two-column paper, Beamer, thesis, letter) | | ✅ |
| Self-hostable, open source, works offline with Ollama | | ✅ MIT |

### Keyboard shortcuts

| Shortcut | Action |
|---|---|
| ⌘S / ⌘↵ | Compile |
| ⌘K | AI edit selection (or generate at cursor) |
| ⌘J | Toggle AI assistant |
| ⌘⇧E | Image → LaTeX |
| ⌘⌥M | Comment on selection |
| ⌘B / ⌘I | Bold / italic |
| Tab | Accept AI autocomplete |
| Double-click PDF | Jump to source |

## Models: bring your own key

Any endpoint that speaks the OpenAI Chat Completions API works. Presets are included for:

| Provider | Base URL | Notes |
|---|---|---|
| **OpenRouter** | `https://openrouter.ai/api/v1` | One key, hundreds of models (default: DeepSeek V4) |
| **DeepSeek** | `https://api.deepseek.com/v1` | |
| **Qwen** (DashScope) | `https://dashscope-intl.aliyuncs.com/compatible-mode/v1` | |
| **Kimi** (Moonshot) | `https://api.moonshot.ai/v1` | |
| **GLM** (Zhipu / Z.ai) | `https://open.bigmodel.cn/api/paas/v4` | |
| SiliconFlow, MiniMax, Groq, Together | … | |
| OpenAI, Anthropic, Gemini | OpenAI-compatible endpoints | |
| **Ollama / LM Studio** | `http://localhost:11434/v1` | Fully local, no key |

You set three models: **chat** (assistant and edits), **fast** (autocomplete and search queries),
and **vision** (image → LaTeX). **Fetch models** lists everything your key can access.

**Privacy:** your key is stored only in your browser's localStorage and is sent with your own
requests. The OpenPrism server forwards it to the provider (many providers block direct browser
requests) and never stores or logs it. A server operator can set a shared default with
`OPENPRISM_API_KEY` (see `.env.example`).

### How AI edits work

The assistant proposes changes as SEARCH/REPLACE blocks, a format every model can produce
(no function-calling support needed):

```
<<<<<<< SEARCH sections/intro.tex
old text
=======
new text
>>>>>>> REPLACE
```

Each block becomes a diff card. Accepting applies it through the shared Yjs document, so
collaborators see the change live, and it is undoable. For literature search the agent emits
`<arxiv>query</arxiv>`; OpenPrism runs the search and returns results with ready-made BibTeX.

## Collaboration

Share the project URL with anyone who can reach your server (set `HOST=0.0.0.0` to listen on your
network, or deploy it). Everyone edits the same document in real time with named, coloured cursors.
Comments and file changes sync live too. On disk, each project is a plain LaTeX folder
(`data/projects/<id>/`), so you can always compile it anywhere or put it in git.

## Architecture

```
server/            Node + Express + ws
  index.ts         REST API, static app, WebSocket upgrade
  collab.ts        Yjs sync server (y-websocket protocol), flushes text files to disk
  compile.ts       Tectonic/latexmk runner, log → diagnostics, SyncTeX parser
  ai.ts            OpenAI-compatible streaming proxy (bring-your-own-key)
  literature.ts    arXiv, Crossref, DOI → BibTeX
  projects.ts      projects, files, zip import/export, versions
src/               React + Vite
  components/      Workspace, CodeEditor (CodeMirror 6), PdfViewer (pdf.js), ChatPanel, …
  lib/             AI client, edit parser, prompts, LaTeX helpers, settings
```

## Configuration

See [`.env.example`](.env.example). Everything is optional.

## Contributing

Issues and PRs welcome. Ideas: Git sync, a BibTeX manager UI, a track-changes mode, a review agent
that writes referee-style comments, and a WASM TeX engine for a fully in-browser build.

## License

MIT. OpenPrism is an independent project, not affiliated with or endorsed by OpenAI.
