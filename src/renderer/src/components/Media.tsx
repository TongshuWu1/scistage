import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { Crop, ImageComponent, Layout, VideoComponent } from '@core/schema'
import { clampBoxToFrame, uncroppedFrame } from '@core/assets'
import { HANDLES, resize, toLocal, type Handle } from '@core/geometry'
import { resolveColor } from '@core/theme'
import { useAssetUrl, useTheme } from './Theme'

const OBJECT_FIT = { cover: 'cover', contain: 'contain', stretch: 'fill' } as const

const fileLabel = (src: string): string => src.replace(/^assets\/[0-9a-f]{8}-/, '')

/**
 * Media files known to be missing: checked on disk when the presentation opened, and any that fail to load since.
 * The browser may still hold a picture from before it was deleted, so a failed load alone is not enough.
 * The editor draws a Relink… button over each one (see Stage); the placeholder itself has none, so the slide
 * show and exports never show it.
 */
export const MissingMediaContext = createContext<ReadonlySet<string>>(new Set())
/** Told when a picture or video fails to load, so the editor can offer Relink… for it. */
export const ReportMissingContext = createContext<((src: string) => void) | null>(null)

/** Those of the missing files that are on disk all the same: their contents cannot be read (W9.5). */
export const UnreadableMediaContext = createContext<ReadonlySet<string>>(new Set())

function Missing({ what, src }: { what: string; src: string }): React.JSX.Element {
  const unreadable = useContext(UnreadableMediaContext).has(src)
  return (
    <div className="media-missing">
      <span>
        {unreadable ? `This ${what === 'image' ? 'picture' : what} cannot be read` : `Missing ${what}`}
        <br />
        {fileLabel(src)}
      </span>
    </div>
  )
}

/** The whole picture is laid out in its uncropped frame; the component's box shows only the cropped part. */
function croppedImageStyle(crop: Crop, fit: ImageComponent['props']['fit']): React.CSSProperties {
  const fw = 1 / (1 - crop.l - crop.r)
  const fh = 1 / (1 - crop.t - crop.b)
  return {
    position: 'absolute',
    left: `${-crop.l * fw * 100}%`,
    top: `${-crop.t * fh * 100}%`,
    width: `${fw * 100}%`,
    height: `${fh * 100}%`,
    objectFit: OBJECT_FIT[fit]
  }
}

export function ImageView({ c }: { c: ImageComponent }): React.JSX.Element {
  const theme = useTheme()
  const assetUrl = useAssetUrl()
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const p = c.props
  const missing = useContext(MissingMediaContext)
  const report = useContext(ReportMissingContext)
  if (failedSrc === p.src || missing.has(p.src)) return <Missing what="image" src={p.src} />
  return (
    <div
      className="media"
      style={{ borderRadius: p.radius, opacity: p.opacity }}
    >
      <img src={assetUrl(p.src)} alt={p.alt} draggable={false} style={croppedImageStyle(p.crop, p.fit)} onError={() => (setFailedSrc(p.src), report?.(p.src))} />
      {/* Drawn above the picture so the border is not hidden by it. */}
      {p.border.width > 0 && <div className="media-border" style={{ borderRadius: p.radius, boxShadow: `inset 0 0 0 ${p.border.width}px ${resolveColor(p.border.color, theme)}` }} />}
    </div>
  )
}

/**
 * still:   the editor and thumbnails. Shows the frame at the start time, never plays.
 * preview: playing inside the editor (the Play button in the Properties panel).
 * present: the slide show. Plays by itself if autoplay is on; a click on the video plays or pauses it.
 */
export type VideoMode = 'still' | 'preview' | 'present'

/**
 * How long a video that comes in with an animation waits before it plays, in milliseconds:
 * until its entrance is over. Read once, when the video is first drawn. VIDEO_HELD: it waits, paused, for a
 * trigger to bring it in; the stage starts it then (startEntering in Stage.tsx).
 */
export const VideoWaitContext = createContext(0)
export const VIDEO_HELD = -1

export function VideoView({ c, mode, onPreviewEnd }: { c: VideoComponent; mode: VideoMode; onPreviewEnd?: () => void }): React.JSX.Element {
  const assetUrl = useAssetUrl()
  const ref = useRef<HTMLVideoElement>(null)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const [hover, setHover] = useState(false)
  /** Has it played since it appeared? Until then a chosen poster picture covers it. */
  const [started, setStarted] = useState(false)
  const finishRef = useRef<(v: HTMLVideoElement) => void>(() => undefined)
  const p = c.props
  const wait = useRef(useContext(VideoWaitContext))
  const shouldPlay = mode === 'preview' || (mode === 'present' && p.autoplay)
  const showControls = mode === 'present' && (p.controls === 'always' || (p.controls === 'hover' && hover))
  // The <video poster> attribute alone is not enough: seeking to the trim start hides it.
  const showPoster = p.poster !== undefined && (mode === 'still' || (mode === 'present' && !started))
  useEffect(() => setStarted(false), [mode, p.src])

  // Start from the trim start whenever the video appears, the mode changes or the trim changes.
  useEffect(() => {
    const v = ref.current
    if (!v) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const go = (): void => {
      v.currentTime = p.start
      const play = (): void => void v.play().catch(() => undefined)
      // The first time only: a video that flies or fades in starts when it has arrived.
      if (wait.current === VIDEO_HELD) v.pause()
      else if (shouldPlay && wait.current > 0) timer = setTimeout(play, wait.current)
      else if (shouldPlay) play()
      else v.pause()
      wait.current = 0
    }
    if (v.readyState >= 1) go()
    else v.addEventListener('loadedmetadata', go, { once: true })
    return () => {
      clearTimeout(timer)
      v.removeEventListener('loadedmetadata', go)
    }
  }, [p.src, p.start, shouldPlay])

  // Stop (or loop) exactly at the trim end. The browser's own time events come only about
  // four times a second, which would overshoot visibly, so check on every frame while playing.
  useEffect(() => {
    const v = ref.current
    if (!v || mode === 'still' || p.end === null || p.end <= p.start) return
    const end = p.end
    let frame = requestAnimationFrame(function tick() {
      if (!v.paused && v.currentTime >= end) finishRef.current(v)
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [mode, p.start, p.end])

  const finish = (v: HTMLVideoElement): void => {
    if (p.loop && mode !== 'still') {
      v.currentTime = p.start
      void v.play().catch(() => undefined)
    } else {
      v.pause()
      if (mode === 'preview') onPreviewEnd?.()
    }
  }

  finishRef.current = finish

  const missing = useContext(MissingMediaContext)
  const report = useContext(ReportMissingContext)
  if (failedSrc === p.src || missing.has(p.src)) return <Missing what="video" src={p.src} />
  return (
    <div className="media" style={{ borderRadius: p.radius }} onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)}>
      <video
        ref={ref}
        src={assetUrl(p.src)}
        poster={p.poster ? assetUrl(p.poster) : undefined}
        preload={mode === 'still' ? 'metadata' : 'auto'}
        playsInline
        muted={p.muted || mode === 'still'}
        controls={showControls}
        style={{ width: '100%', height: '100%', objectFit: OBJECT_FIT[p.fit], cursor: mode === 'present' ? 'pointer' : undefined }}
        onError={() => (setFailedSrc(p.src), report?.(p.src))}
        onEnded={(e) => finish(e.currentTarget)}
        onPlay={() => setStarted(true)}
        onClick={(e) => {
          if (mode !== 'present') return
          // A click on the video is for the video, not "next slide".
          e.stopPropagation()
          // With the control bar showing, the browser already plays or pauses on click.
          if (showControls) return
          const v = e.currentTarget
          if (v.paused) {
            if (v.ended || (p.end !== null && p.end > p.start && v.currentTime >= p.end)) v.currentTime = p.start
            void v.play().catch(() => undefined)
          } else v.pause()
        }}
      />
      {showPoster && <img className="video-poster" src={assetUrl(p.poster!)} alt="" draggable={false} style={{ objectFit: OBJECT_FIT[p.fit] }} />}
      {mode === 'still' && <span className="video-badge">▶ Video</span>}
    </div>
  )
}

/**
 * Crop mode, like PowerPoint: the whole picture is shown dimmed, with a bright box for the
 * part that is kept. Drag the box or its handles. Enter or a click elsewhere applies, Esc cancels.
 */
export function CropOverlay(props: {
  c: ImageComponent
  scale: number
  /** How far the picture is turned on the slide, in degrees. The crop box is dragged in the picture's own frame. */
  turn?: number
  onApply: (box: Layout, frame: Layout) => void
  onCancel: () => void
}): React.JSX.Element {
  const { c, scale, onApply, onCancel } = props
  const assetUrl = useAssetUrl()
  const frame = uncroppedFrame(c.layout, c.props.crop)
  const [box, setBox] = useState<Layout>(c.layout)
  const drag = useRef<{ mode: 'move' | Handle; x: number; y: number; orig: Layout } | null>(null)

  // Always call the latest handlers from the long-lived listeners below.
  const latest = useRef({ box, frame, onApply, onCancel })
  latest.current = { box, frame, onApply, onCancel }

  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Enter' && e.key !== 'Escape') return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (e.key === 'Enter') latest.current.onApply(latest.current.box, latest.current.frame)
      else latest.current.onCancel()
    }
    // Any press that is not on the crop box itself means "done".
    const outside = (e: PointerEvent): void => {
      if (e.target instanceof Element && e.target.closest('.crop-box')) return
      latest.current.onApply(latest.current.box, latest.current.frame)
    }
    window.addEventListener('keydown', key, true)
    window.addEventListener('pointerdown', outside, true)
    return () => {
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('pointerdown', outside, true)
    }
  }, [])

  const begin = (e: React.PointerEvent, mode: 'move' | Handle): void => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { mode, x: e.clientX, y: e.clientY, orig: box }
  }
  const move = (e: React.PointerEvent): void => {
    const d = drag.current
    if (!d) return
    const { dx, dy } = toLocal((e.clientX - d.x) / scale, (e.clientY - d.y) / scale, props.turn ?? 0)
    if (d.mode === 'move') {
      const x = Math.min(Math.max(d.orig.x + dx, frame.x), frame.x + frame.w - d.orig.w)
      const y = Math.min(Math.max(d.orig.y + dy, frame.y), frame.y + frame.h - d.orig.h)
      setBox({ ...d.orig, x, y })
    } else {
      setBox(clampBoxToFrame(resize(d.orig, d.mode, dx, dy), frame))
    }
  }
  const end = (): void => {
    drag.current = null
  }

  const img = (style: React.CSSProperties): React.JSX.Element => (
    <img src={assetUrl(c.props.src)} alt="" draggable={false} style={{ position: 'absolute', objectFit: OBJECT_FIT[c.props.fit], ...style }} />
  )

  return (
    <>
      <div className="crop-full" style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h }}>
        {img({ left: 0, top: 0, width: '100%', height: '100%' })}
      </div>
      <div
        className="crop-box"
        data-testid="crop-box"
        style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
        onPointerDown={(e) => begin(e, 'move')}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onDoubleClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => {
          e.preventDefault()
          e.stopPropagation()
        }}
      >
        <div className="crop-clip">{img({ left: frame.x - box.x, top: frame.y - box.y, width: frame.w, height: frame.h })}</div>
        {HANDLES.map((h) => (
          <span key={h} className={`handle crop-handle h-${h}`} onPointerDown={(e) => begin(e, h)} onPointerMove={move} onPointerUp={end} onPointerCancel={end} />
        ))}
      </div>
    </>
  )
}
