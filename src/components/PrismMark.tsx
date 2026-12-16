import { useEffect, useRef, useState } from 'react'

/**
 * A glass prism that actually refracts: a white ray hits the left face, bends inside the glass,
 * and leaves through the right face split by wavelength (Snell's law with a dispersive index).
 * The source follows the pointer; when idle it drifts slowly.
 */

type V = [number, number]
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1]]
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1]]
const mul = (a: V, k: number): V => [a[0] * k, a[1] * k]
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1]
const norm = (a: V): V => { const l = Math.hypot(a[0], a[1]) || 1; return [a[0] / l, a[1] / l] }

/** Refract unit direction d through a surface with unit normal n facing against d; eta = n1/n2. */
function refract(d: V, n: V, eta: number): V | null {
  const cosi = -dot(n, d)
  const k = 1 - eta * eta * (1 - cosi * cosi)
  if (k < 0) return null
  return norm(add(mul(d, eta), mul(n, eta * cosi - Math.sqrt(k))))
}
function reflect(d: V, n: V): V { return norm(sub(d, mul(n, 2 * dot(d, n)))) }

/** Intersect ray p + t d with segment a-b; returns the hit point or null. */
function hitSegment(p: V, d: V, a: V, b: V): V | null {
  const e = sub(b, a)
  const den = d[0] * e[1] - d[1] * e[0]
  if (Math.abs(den) < 1e-9) return null
  const ap = sub(a, p)
  const t = (ap[0] * e[1] - ap[1] * e[0]) / den
  const u = (ap[0] * d[1] - ap[1] * d[0]) / den
  return t > 1e-6 && u >= 0 && u <= 1 ? add(p, mul(d, t)) : null
}

// Prism geometry (viewBox 0 0 200 120).
const A: V = [96, 14]   // apex
const B: V = [58, 92]   // bottom-left
const C: V = [134, 92]  // bottom-right
const outward = (p: V, q: V): V => { const e = sub(q, p); const n = norm([e[1], -e[0]]); const c: V = [(A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3]; return dot(n, sub(p, c)) > 0 ? n : mul(n, -1) }
const NL = outward(A, B)
const NR = outward(A, C)

// Wavelengths with exaggerated dispersion so the fan is visible at this size.
const SPECTRUM = [
  { c: '#ff3b3b', n: 1.46 }, { c: '#ff8a1f', n: 1.48 }, { c: '#ffd426', n: 1.50 },
  { c: '#3ccf5a', n: 1.525 }, { c: '#25a8f0', n: 1.55 }, { c: '#4b5cf0', n: 1.575 }, { c: '#9b4cf0', n: 1.6 },
]

export default function PrismMark({ size = 96 }: { size?: number }) {
  const svg = useRef<SVGSVGElement>(null)
  const [srcY, setSrcY] = useState(70)
  const target = useRef(70)
  const hover = useRef(false)

  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    let raf = 0
    const t0 = performance.now()
    const tick = (now: number) => {
      if (!hover.current && !reduce) target.current = 66 + Math.sin((now - t0) / 1800) * 14
      setSrcY((y) => y + (target.current - y) * 0.12)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    const move = (e: PointerEvent) => {
      const r = svg.current?.getBoundingClientRect()
      if (!r) return
      // React to the pointer anywhere near the title, not just over the icon.
      const near = Math.abs(e.clientY - (r.top + r.height / 2)) < 260 && e.clientX < r.right + 700 && e.clientX > r.left - 300
      hover.current = near
      if (near) target.current = Math.max(30, Math.min(112, ((e.clientY - r.top) / r.height) * 120))
    }
    window.addEventListener('pointermove', move)
    return () => { cancelAnimationFrame(raf); window.removeEventListener('pointermove', move) }
  }, [])

  // Incoming white ray from the left edge, aimed at a point on the left face.
  const S: V = [0, srcY]
  const T: V = add(A, mul(sub(B, A), 0.58))
  const d = norm(sub(T, S))
  const reflected = reflect(d, NL)
  const rays = SPECTRUM.map(({ c, n }) => {
    const inside = refract(d, NL, 1 / n)
    if (!inside) return null
    const exit = hitSegment(T, inside, A, C)
    if (!exit) return null
    const out = refract(inside, mul(NR, -1), n)
    if (!out) return null
    return { c, exit, end: add(exit, mul(out, 90)) }
  }).filter(Boolean) as { c: string; exit: V; end: V }[]
  const mid = rays[Math.floor(rays.length / 2)]
  // Specular sheen position follows the source.
  const sheen = 0.25 + ((srcY - 30) / 82) * 0.5

  return (
    <svg ref={svg} className="prism-mark" viewBox="0 0 200 120" width={size * (200 / 120)} height={size} aria-hidden="true">
      <defs>
        <linearGradient id="pm-glass" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--prism-glass-1)" />
          <stop offset={sheen} stopColor="var(--prism-glass-2)" />
          <stop offset="1" stopColor="var(--prism-glass-1)" />
        </linearGradient>
        <linearGradient id="pm-in" x1="0" x2="1">
          <stop offset="0" stopColor="var(--prism-beam)" stopOpacity="0" />
          <stop offset="1" stopColor="var(--prism-beam)" stopOpacity="1" />
        </linearGradient>
        {rays.map((r, i) => (
          <linearGradient key={i} id={`pm-r${i}`} gradientUnits="userSpaceOnUse" x1={r.exit[0]} y1={r.exit[1]} x2={r.end[0]} y2={r.end[1]}>
            <stop offset="0" stopColor={r.c} stopOpacity="1" />
            <stop offset="1" stopColor={r.c} stopOpacity="0" />
          </linearGradient>
        ))}
        <filter id="pm-glow" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation="1.4" /></filter>
      </defs>

      {/* incoming beam + faint reflection off the left face */}
      <line x1={S[0]} y1={S[1]} x2={T[0]} y2={T[1]} stroke="url(#pm-in)" strokeWidth="2.2" strokeLinecap="round" />
      <line x1={T[0]} y1={T[1]} x2={T[0] + reflected[0] * 26} y2={T[1] + reflected[1] * 26} stroke="var(--prism-beam)" strokeWidth="1" opacity="0.28" strokeLinecap="round" />

      {/* outgoing spectrum (glow underneath, crisp on top) */}
      <g filter="url(#pm-glow)" opacity="0.55">
        {rays.map((r, i) => <line key={i} x1={r.exit[0]} y1={r.exit[1]} x2={r.end[0]} y2={r.end[1]} stroke={`url(#pm-r${i})`} strokeWidth="3" />)}
      </g>
      {rays.map((r, i) => <line key={i} x1={r.exit[0]} y1={r.exit[1]} x2={r.end[0]} y2={r.end[1]} stroke={`url(#pm-r${i})`} strokeWidth="1.3" />)}

      {/* glass body */}
      <polygon points={`${A} ${B} ${C}`} fill="url(#pm-glass)" stroke="var(--prism-edge)" strokeWidth="1.4" strokeLinejoin="round" />
      {/* light path inside the glass */}
      {mid && <line x1={T[0]} y1={T[1]} x2={mid.exit[0]} y2={mid.exit[1]} stroke="var(--prism-beam)" strokeWidth="1.8" opacity="0.75" />}
      {/* edge highlight */}
      <line x1={A[0]} y1={A[1]} x2={A[0] + (B[0] - A[0]) * 0.45} y2={A[1] + (B[1] - A[1]) * 0.45} stroke="white" strokeWidth="1.2" opacity="0.7" strokeLinecap="round" />
    </svg>
  )
}
