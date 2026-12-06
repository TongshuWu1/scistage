import { useLayoutEffect, useRef, useState } from 'react'
import katex from 'katex'
import type { Component, Deck, Slide } from '@core/schema'
import { isVisible } from '@core/steps'

/**
 * Renders one slide on a fixed logical canvas (e.g. 1920x1080), scaled to fit
 * its container. The same component is used for editing and presenting.
 */
export function Stage(props: {
  deck: Deck
  slide: Slide
  /** Current click step; null in edit mode = show everything. */
  step: number | null
  selectedId?: string | null
  onSelect?: (id: string | null) => void
}): React.JSX.Element {
  const { deck, slide, step, selectedId, onSelect } = props
  const { width, height } = deck.canvas
  const outer = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.5)

  useLayoutEffect(() => {
    const el = outer.current
    if (!el) return
    const fit = (): void => setScale(Math.min(el.clientWidth / width, el.clientHeight / height))
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [width, height])

  return (
    <div className="stage-outer" ref={outer} onMouseDown={() => onSelect?.(null)}>
      <div className="stage" style={{ width, height, transform: `scale(${scale})` }}>
        {slide.components.map((c) => {
          const visible = step === null || isVisible(c, step)
          if (!visible) return null
          return (
            <div
              key={c.id}
              className={'comp' + (onSelect ? ' editable' : '') + (selectedId === c.id ? ' selected' : '')}
              style={{ left: c.layout.x, top: c.layout.y, width: c.layout.w, height: c.layout.h }}
              onMouseDown={(e) => {
                if (!onSelect) return
                e.stopPropagation()
                onSelect(c.id)
              }}
            >
              <ComponentView c={c} />
              {step === null && c.step > 0 && <span className="step-badge">click {c.step}</span>}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function ComponentView({ c }: { c: Component }): React.JSX.Element {
  switch (c.type) {
    case 'text':
      return (
        <div
          className="text"
          style={{
            fontSize: c.props.fontSize,
            fontWeight: c.props.bold ? 700 : 400,
            color: c.props.color,
            textAlign: c.props.align
          }}
        >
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
  }
}
