import { useLayoutEffect, useRef, useState } from 'react'
import katex from 'katex'
import { FONT_STACKS, type Component, type Deck, type Layout, type Slide } from '@core/schema'
import { isVisible } from '@core/steps'
import { boundsOf, HANDLES, resize, snapMove, type Handle } from '@core/geometry'
import { CropOverlay, ImageView, VideoView, type VideoMode } from './Media'

/** Editing callbacks. When absent, the stage is display-only (thumbnails, presenting). */
export interface StageEditing {
  selectedId: string | null
  editingId: string | null
  onSelect: (id: string | null) => void
  /** Called once when a drag or resize ends, so it is one undo step. */
  onLayout: (id: string, layout: Layout) => void
  onStartTextEdit: (id: string) => void
  onCommitText: (id: string, text: string) => void
  onContextMenu: (e: React.MouseEvent, id: string | null) => void
  /** Image being cropped, if any. */
  croppingId: string | null
  /** Crop finished: box is the part to keep, frame is where the whole picture sits. */
  onCropApply: (id: string, box: Layout, frame: Layout) => void
  onCropCancel: () => void
  /** Video playing as a preview in the editor, if any. */
  previewId: string | null
  onPreviewEnd: () => void
}

interface Drag {
  id: string
  mode: 'move' | Handle
  startX: number
  startY: number
  orig: Layout
  cur: Layout
  /** Pictures and video keep their shape when resized by a corner, unless Shift is held. */
  media: boolean
  guidesX: number[]
  guidesY: number[]
}

/**
 * Renders one slide on a fixed logical canvas (e.g. 1920x1080), scaled to fit
 * its container. The same component is used for editing, thumbnails and presenting.
 */
export function Stage(props: {
  deck: Deck
  slide: Slide
  /** 1-based number shown in the corner when deck.slideNumbers is on. */
  number: number
  /** Current click step; null = show everything (editor and thumbnails). */
  step: number | null
  editing?: StageEditing
}): React.JSX.Element {
  const { deck, slide, step, editing, number } = props
  const { width, height } = deck.canvas
  const outer = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.5)
  const [drag, setDrag] = useState<Drag | null>(null)

  useLayoutEffect(() => {
    const el = outer.current
    if (!el) return
    const fit = (): void => setScale(Math.max(0.01, Math.min(el.clientWidth / width, el.clientHeight / height)))
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [width, height])

  const begin = (e: React.PointerEvent, c: Component, mode: Drag['mode']): void => {
    if (!editing || e.button !== 0) return
    e.stopPropagation()
    editing.onSelect(c.id)
    e.currentTarget.setPointerCapture(e.pointerId)
    setDrag({ id: c.id, mode, startX: e.clientX, startY: e.clientY, orig: boundsOf(c), cur: boundsOf(c), media: c.type === 'image' || c.type === 'video', guidesX: [], guidesY: [] })
  }

  const move = (e: React.PointerEvent): void => {
    if (!drag) return
    const dx = (e.clientX - drag.startX) / scale
    const dy = (e.clientY - drag.startY) / scale
    // Ignore tiny movements so a plain click does not shift the object.
    if (drag.cur === drag.orig && Math.hypot(dx, dy) * scale < 3) return
    if (drag.mode === 'move') {
      const raw = { ...drag.orig, x: Math.round(drag.orig.x + dx), y: Math.round(drag.orig.y + dy) }
      const others = slide.components.filter((c) => c.id !== drag.id).map(boundsOf)
      // Hold Alt to move freely without snapping.
      const snapped = e.altKey ? { layout: raw, guidesX: [], guidesY: [] } : snapMove(raw, others, deck.canvas, 8 / scale)
      setDrag({ ...drag, cur: snapped.layout, guidesX: snapped.guidesX, guidesY: snapped.guidesY })
    } else {
      setDrag({ ...drag, cur: resize(drag.orig, drag.mode, dx, dy, drag.media && !e.shiftKey), guidesX: [], guidesY: [] })
    }
  }

  const end = (): void => {
    if (!drag) return
    if (drag.cur !== drag.orig) editing?.onLayout(drag.id, drag.cur)
    setDrag(null)
  }

  const layoutOf = (c: Component): Layout => (drag?.id === c.id ? drag.cur : boundsOf(c))
  const selected = editing ? slide.components.find((c) => c.id === editing.selectedId) : undefined
  const inv = 1 / scale
  const cropping = editing ? slide.components.find((c) => c.id === editing.croppingId && c.type === 'image') : undefined
  const videoMode = (c: Component): VideoMode => (!editing && step !== null ? 'present' : editing?.previewId === c.id ? 'preview' : 'still')

  return (
    <div
      className="stage-outer"
      ref={outer}
      onPointerDown={() => editing?.onSelect(null)}
      onContextMenu={(e) => editing?.onContextMenu(e, null)}
    >
      <div className="stage" style={{ width, height, transform: `scale(${scale})`, ['--inv' as string]: inv }}>
        {slide.components.map((c) => {
          if (step !== null && !isVisible(c, step)) return null
          if (cropping?.id === c.id) return null
          const l = layoutOf(c)
          const isEditingText = editing?.editingId === c.id && c.type === 'text'
          return (
            <div
              key={c.id}
              className={'comp' + (editing ? ' editable' : '') + (drag?.id === c.id && drag.mode === 'move' ? ' dragging' : '')}
              style={{ left: l.x, top: l.y, width: l.w, height: l.h }}
              onPointerDown={(e) => !isEditingText && begin(e, c, 'move')}
              onPointerMove={move}
              onPointerUp={end}
              onPointerCancel={end}
              onDoubleClick={(e) => {
                if (!editing) return
                e.stopPropagation()
                editing.onStartTextEdit(c.id)
              }}
              onContextMenu={(e) => {
                if (!editing) return
                e.stopPropagation()
                editing.onSelect(c.id)
                editing.onContextMenu(e, c.id)
              }}
            >
              {isEditingText ? (
                <InlineTextEditor c={c} onCommit={(t) => editing!.onCommitText(c.id, t)} />
              ) : (
                <ComponentView c={c} showPlaceholder={!!editing} videoMode={videoMode(c)} onPreviewEnd={editing?.onPreviewEnd} />
              )}
              {editing && c.step > 0 && <span className="step-badge" title={`Appears on click ${c.step}`}>{c.step}</span>}
            </div>
          )
        })}

        {deck.slideNumbers && <div className="slide-number">{number}</div>}

        {editing && cropping?.type === 'image' && (
          <CropOverlay
            key={cropping.id}
            c={cropping}
            scale={scale}
            onApply={(box, frame) => editing.onCropApply(cropping.id, box, frame)}
            onCancel={editing.onCropCancel}
          />
        )}

        {editing && selected && selected.id !== cropping?.id && (
          <div
            className="selection"
            style={{ left: layoutOf(selected).x, top: layoutOf(selected).y, width: layoutOf(selected).w, height: layoutOf(selected).h }}
          >
            {editing.editingId !== selected.id &&
              HANDLES.map((h) => (
                <span
                  key={h}
                  className={`handle h-${h}`}
                  onPointerDown={(e) => begin(e, selected, h)}
                  onPointerMove={move}
                  onPointerUp={end}
                  onPointerCancel={end}
                />
              ))}
          </div>
        )}

        {drag?.guidesX.map((x) => <div key={`gx${x}`} className="guide guide-v" style={{ left: x }} />)}
        {drag?.guidesY.map((y) => <div key={`gy${y}`} className="guide guide-h" style={{ top: y }} />)}
      </div>
    </div>
  )
}

function textStyle(c: Extract<Component, { type: 'text' }>): React.CSSProperties {
  return {
    fontSize: c.props.fontSize,
    fontWeight: c.props.bold ? 700 : 400,
    fontStyle: c.props.italic ? 'italic' : 'normal',
    fontFamily: FONT_STACKS[c.props.font],
    color: c.props.color,
    textAlign: c.props.align
  }
}

function InlineTextEditor(props: { c: Extract<Component, { type: 'text' }>; onCommit: (text: string) => void }): React.JSX.Element {
  const { c, onCommit } = props
  return (
    <textarea
      className="text inline-editor"
      style={textStyle(c)}
      defaultValue={c.props.text}
      autoFocus
      spellCheck={false}
      onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
      onPointerDown={(e) => e.stopPropagation()}
      onBlur={(e) => onCommit(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') e.currentTarget.blur()
        e.stopPropagation()
      }}
    />
  )
}

function ComponentView({ c, showPlaceholder, videoMode, onPreviewEnd }: { c: Component; showPlaceholder: boolean; videoMode: VideoMode; onPreviewEnd?: () => void }): React.JSX.Element {
  switch (c.type) {
    case 'text':
      if (c.props.text === '' && showPlaceholder) {
        return (
          <div className="text placeholder" style={{ ...textStyle(c), color: undefined }}>
            Double-click to add text
          </div>
        )
      }
      return (
        <div className="text" style={textStyle(c)}>
          {c.props.text}
        </div>
      )
    case 'latex': {
      // trust:false blocks \href and similar; throwOnError:false shows errors inline in red.
      const html = katex.renderToString(c.props.latex, {
        displayMode: true,
        throwOnError: false,
        trust: false,
        output: 'html'
      })
      return (
        <div
          className="latex"
          style={{ fontSize: c.props.fontSize, color: c.props.color }}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      )
    }
    case 'image':
      return <ImageView c={c} />
    case 'video':
      return <VideoView c={c} mode={videoMode} onPreviewEnd={onPreviewEnd} />
  }
}
