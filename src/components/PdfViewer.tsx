import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { ZoomIn, ZoomOut, Maximize2, Download, FileText } from 'lucide-react'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export interface PdfViewerHandle { scrollTo: (page: number, y: number) => void }

interface Props {
  url: string | null
  version: number
  onInverseSync: (page: number, x: number, y: number) => void
  empty: React.ReactNode
}

interface PageInfo { width: number; height: number }

const PdfViewer = forwardRef<PdfViewerHandle, Props>(function PdfViewer({ url, version, onInverseSync, empty }, ref) {
  const scroller = useRef<HTMLDivElement>(null)
  const pagesRef = useRef<HTMLDivElement>(null)
  const [pages, setPages] = useState<PageInfo[]>([])
  const [zoom, setZoom] = useState<number | 'fit'>('fit')
  const [scale, setScale] = useState(1)
  const [page, setPage] = useState(1)
  const [error, setError] = useState<string | null>(null)
  const docRef = useRef<pdfjs.PDFDocumentProxy | null>(null)
  const taskRef = useRef<pdfjs.PDFDocumentLoadingTask | null>(null)
  const [marker, setMarker] = useState<{ page: number; y: number; t: number } | null>(null)

  // Load document.
  useEffect(() => {
    if (!url) return
    let cancelled = false
    const task = pdfjs.getDocument({ url: `${url}?v=${version}` })
    task.promise.then(async (doc) => {
      if (cancelled) return task.destroy()
      const infos: PageInfo[] = []
      for (let i = 1; i <= doc.numPages; i++) {
        const p = await doc.getPage(i)
        const vp = p.getViewport({ scale: 1 })
        infos.push({ width: vp.width, height: vp.height })
      }
      if (cancelled) return task.destroy()
      const old = taskRef.current
      docRef.current = doc
      taskRef.current = task
      setError(null)
      setPages(infos)
      if (old && old !== task) old.destroy()
    }).catch((e) => { if (!cancelled && !String(e).includes('Missing PDF')) setError(String(e.message || e)) })
    return () => { cancelled = true }
  }, [url, version])

  // Fit width.
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const compute = () => {
      if (zoom !== 'fit') return setScale(zoom)
      const maxW = Math.max(...pages.map((p) => p.width), 1)
      setScale(Math.max(0.3, (el.clientWidth - 32) / maxW))
    }
    compute()
    const ro = new ResizeObserver(compute)
    ro.observe(el)
    return () => ro.disconnect()
  }, [zoom, pages])

  // Render pages (keeping scroll position across recompiles).
  useEffect(() => {
    const doc = docRef.current
    const container = pagesRef.current
    if (!doc || !container || !pages.length) return
    let cancelled = false
    const dpr = window.devicePixelRatio || 1
    const tasks: pdfjs.RenderTask[] = []
    ;(async () => {
      for (let i = 1; i <= pages.length; i++) {
        if (cancelled) return
        const canvas = container.querySelector<HTMLCanvasElement>(`canvas[data-page="${i}"]`)
        if (!canvas) continue
        const p = await doc.getPage(i)
        const vp = p.getViewport({ scale: scale * dpr })
        const off = document.createElement('canvas')
        off.width = Math.floor(vp.width)
        off.height = Math.floor(vp.height)
        const task = p.render({ canvas: off, canvasContext: off.getContext('2d')!, viewport: vp } as any)
        tasks.push(task)
        try { await task.promise } catch { return }
        if (cancelled) return
        canvas.width = off.width
        canvas.height = off.height
        canvas.getContext('2d')!.drawImage(off, 0, 0)
      }
    })()
    return () => { cancelled = true; tasks.forEach((t) => t.cancel()) }
  }, [pages, scale])

  const onScroll = useCallback(() => {
    const el = scroller.current
    if (!el) return
    const mid = el.scrollTop + el.clientHeight / 3
    const nodes = el.querySelectorAll<HTMLElement>('.pdf-page')
    for (let i = 0; i < nodes.length; i++) {
      if (nodes[i].offsetTop + nodes[i].offsetHeight > mid) { setPage(i + 1); break }
    }
  }, [])

  useImperativeHandle(ref, () => ({
    scrollTo(pageNo: number, y: number) {
      const el = scroller.current
      const node = el?.querySelectorAll<HTMLElement>('.pdf-page')[pageNo - 1]
      if (!el || !node) return
      el.scrollTo({ top: node.offsetTop + y * scale - el.clientHeight / 3, behavior: 'smooth' })
      setMarker({ page: pageNo, y, t: Date.now() })
    },
  }), [scale])

  const onDouble = (e: React.MouseEvent<HTMLDivElement>, pageNo: number) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    onInverseSync(pageNo, (e.clientX - r.left) / scale, (e.clientY - r.top) / scale)
  }

  if (!url || (!pages.length && !error)) return <div className="pdf-empty">{empty}</div>

  return (
    <div className="pdf-viewer">
      <div className="pdf-toolbar">
        <span className="muted"><FileText size={14} /> {page} / {pages.length}</span>
        <div className="spacer" />
        <button className="icon-btn" title="Zoom out" onClick={() => setZoom(Math.max(0.3, (zoom === 'fit' ? scale : zoom) - 0.15))}><ZoomOut size={16} /></button>
        <span className="muted zoom-label">{Math.round(scale * 100)}%</span>
        <button className="icon-btn" title="Zoom in" onClick={() => setZoom(Math.min(4, (zoom === 'fit' ? scale : zoom) + 0.15))}><ZoomIn size={16} /></button>
        <button className={`icon-btn ${zoom === 'fit' ? 'on' : ''}`} title="Fit width" onClick={() => setZoom('fit')}><Maximize2 size={15} /></button>
        <a className="icon-btn" title="Download PDF" href={`${url}?v=${version}`} download="paper.pdf"><Download size={16} /></a>
      </div>
      {error && <div className="pdf-error">{error}</div>}
      <div className="pdf-scroll" ref={scroller} onScroll={onScroll}>
        <div ref={pagesRef} className="pdf-pages">
          {pages.map((p, i) => (
            <div key={i} className="pdf-page" style={{ width: p.width * scale, height: p.height * scale }} onDoubleClick={(e) => onDouble(e, i + 1)} title="Double-click to jump to the source">
              <canvas data-page={i + 1} style={{ width: p.width * scale, height: p.height * scale }} />
              {marker && marker.page === i + 1 && <div key={marker.t} className="pdf-marker" style={{ top: marker.y * scale - 4 }} />}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
})

export default PdfViewer
