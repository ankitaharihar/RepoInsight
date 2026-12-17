import { useEffect, useRef } from 'react'

// A big "RepoInsight" drawn out of small dots, squares and triangles, fading in
// from the top, with dots lighting up near the cursor. One small canvas, no library.

// px between dot centres: finer on small screens so the word stays readable
const stepFor = (width) => (width < 600 ? 5 : 9)
const GLOW_RADIUS = 140

function drawShape(ctx, shape, x, y, r) {
  ctx.beginPath()
  if (shape === 0) {
    ctx.arc(x, y, r, 0, Math.PI * 2)
  } else if (shape === 1) {
    ctx.rect(x - r, y - r, r * 2, r * 2)
  } else {
    ctx.moveTo(x, y - r * 1.1)
    ctx.lineTo(x + r * 1.1, y + r * 0.9)
    ctx.lineTo(x - r * 1.1, y + r * 0.9)
    ctx.closePath()
  }
  ctx.fill()
}

export default function DotWordmark({ text = 'RepoInsight', className = '' }) {
  const wrapRef = useRef(null)
  const canvasRef = useRef(null)

  useEffect(() => {
    const wrap = wrapRef.current
    const canvas = canvasRef.current
    if (!wrap || !canvas) return undefined
    const ctx = canvas.getContext('2d')
    let cells = []
    let width = 0
    let height = 0
    let pointer = null
    let frame = 0
    let STEP = 9

    const build = () => {
      width = wrap.clientWidth
      STEP = stepFor(width)
      height = wrap.clientHeight
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

      // Render the word once, off screen, then sample it on a grid.
      const off = document.createElement('canvas')
      off.width = width
      off.height = height
      const o = off.getContext('2d')
      let size = height * 1.15
      o.font = `800 ${size}px Inter, system-ui, sans-serif`
      const measured = o.measureText(text).width
      if (measured > width * 0.96) size *= (width * 0.96) / measured
      o.font = `800 ${size}px Inter, system-ui, sans-serif`
      o.textAlign = 'center'
      o.textBaseline = 'alphabetic'
      o.fillStyle = '#fff'
      // Baseline below the bottom edge, so the word is cut off like a big stamp.
      o.fillText(text, width / 2, height + size * 0.06)
      const pixels = o.getImageData(0, 0, width, height).data

      cells = []
      const cols = Math.floor(width / STEP)
      const rows = Math.floor(height / STEP)
      for (let row = 0; row < rows; row += 1) {
        for (let col = 0; col < cols; col += 1) {
          const x = col * STEP + STEP / 2
          const y = row * STEP + STEP / 2
          const inside = pixels[(Math.floor(y) * width + Math.floor(x)) * 4 + 3] > 128
          // Vertical fade: background dots appear towards the bottom.
          const depth = y / height
          if (!inside && depth < 0.35) continue
          // Shapes change in wide bands, like a halftone print.
          const band = Math.floor((col / cols) * 7)
          cells.push({ x, y, inside, depth, shape: band % 3 })
        }
      }
      draw()
    }

    const draw = () => {
      frame = 0
      ctx.clearRect(0, 0, width, height)
      for (const c of cells) {
        let glow = 0
        if (pointer) {
          const d = Math.hypot(c.x - pointer.x, c.y - pointer.y)
          if (d < GLOW_RADIUS) glow = 1 - d / GLOW_RADIUS
        }
        if (c.inside) {
          ctx.fillStyle = `rgba(196, 167, 255, ${0.42 + 0.25 * c.depth + 0.45 * glow})`
          drawShape(ctx, c.shape, c.x, c.y, (2.6 + glow * 0.8) * (STEP / 9))
        } else {
          ctx.fillStyle = `rgba(139, 92, 246, ${0.05 + 0.13 * (c.depth - 0.35) + 0.25 * glow})`
          drawShape(ctx, c.shape, c.x, c.y, (1.6 + glow * 0.6) * (STEP / 9))
        }
      }
    }

    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(draw)
    }
    const onMove = (e) => {
      const rect = canvas.getBoundingClientRect()
      pointer = { x: e.clientX - rect.left, y: e.clientY - rect.top }
      schedule()
    }
    const onLeave = () => {
      pointer = null
      schedule()
    }

    build()
    const ro = new ResizeObserver(() => build())
    ro.observe(wrap)
    wrap.addEventListener('pointermove', onMove)
    wrap.addEventListener('pointerleave', onLeave)
    // Fonts can load after the first draw.
    document.fonts?.ready?.then(() => build())

    return () => {
      ro.disconnect()
      wrap.removeEventListener('pointermove', onMove)
      wrap.removeEventListener('pointerleave', onLeave)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [text])

  return (
    <div ref={wrapRef} className={`dot-wordmark ${className}`} aria-hidden="true">
      <canvas ref={canvasRef} />
    </div>
  )
}
