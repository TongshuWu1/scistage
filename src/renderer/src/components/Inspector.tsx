import { DEFAULT_SHAPE_FILL } from '@core/theme'
import { useEffect, useRef } from 'react'
import { SHAPES, type Component, type Deck, type Slide, type Stroke } from '@core/schema'
import { maxStep } from '@core/steps'
import { boundsOf, setBounds } from '@core/geometry'
import { setParagraphs } from '@core/richtext'
import { ColorField } from './ColorPicker'
import { DesignSections } from './DesignPanel'

const num = (v: string, fallback: number): number => {
  const n = Number(v)
  return v.trim() !== '' && Number.isFinite(n) ? n : fallback
}

/** Actions for pictures and video that need the rest of the app (file dialogs, crop mode, preview). */
export interface MediaActions {
  cropping: boolean
  startCrop: () => void
  replace: () => void
  resetCrop: () => void
  resetSize: () => void
  previewing: boolean
  togglePreview: () => void
  /** Keep the frame the video shows right now as its still picture. */
  setPoster: () => void
  clearPoster: () => void
}

const FIT_OPTIONS = (
  <>
    <option value="cover">Fill the box (trim the edges)</option>
    <option value="contain">Fit inside the box</option>
    <option value="stretch">Stretch to the box</option>
  </>
)

/** "Format" side panel for the selected object: content, animation, position and size. */
export function Inspector(props: {
  comp: Component
  slide: Slide
  /** Changes when the user double-clicks an equation, to move focus to the LaTeX box. */
  focusToken: number
  onChange: (c: Component, key: string) => void
  media: MediaActions
  /** The object is inside a group the user has entered. */
  inGroup: boolean
  onUngroup: () => void
}): React.JSX.Element {
  const { comp, slide, focusToken, onChange, media, inGroup, onUngroup } = props
  const latexRef = useRef<HTMLTextAreaElement>(null)
  const bounds = boundsOf(comp)

  useEffect(() => {
    if (focusToken > 0) {
      latexRef.current?.focus()
      latexRef.current?.select()
    }
  }, [focusToken])

  const setLayout = (key: 'x' | 'y' | 'w' | 'h', v: string): void => {
    const n = Math.round(num(v, bounds[key]))
    // A line may be perfectly flat, so only boxes have a minimum size.
    if ((key === 'w' || key === 'h') && n < (comp.type === 'line' ? 1 : 20)) return
    onChange(setBounds(comp, { ...bounds, [key]: n }), `${comp.id}:layout-${key}`)
  }

  // Offer one more click than the slide currently uses.
  const clicks = Array.from({ length: Math.max(maxStep(slide), comp.step) + 1 }, (_, i) => i + 1)

  return (
    <div className="inspector">
      {comp.type === 'shape' ? (
        <section>
          <h3>Shape</h3>
          <label>
            Kind
            <select value={comp.props.shape} onChange={(e) => onChange({ ...comp, props: { ...comp.props, shape: e.target.value as (typeof SHAPES)[number] } }, `${comp.id}:shape`)}>
              {SHAPES.map((k) => (
                <option key={k} value={k}>
                  {SHAPE_NAMES[k]}
                </option>
              ))}
            </select>
          </label>
          <div className="grid2">
            <ColorField label="Fill color" value={comp.props.fill} onChange={(v) => onChange({ ...comp, props: { ...comp.props, fill: v } }, `${comp.id}:fill`)} />
            <label>
              Opacity (%)
              <input
                type="number"
                min={0}
                max={100}
                value={Math.round(comp.props.opacity * 100)}
                onChange={(e) => onChange({ ...comp, props: { ...comp.props, opacity: Math.min(100, Math.max(0, num(e.target.value, 100))) / 100 } }, `${comp.id}:opacity`)}
              />
            </label>
          </div>
          <label className="row">
            <input
              type="checkbox"
              checked={comp.props.fill === 'transparent'}
              onChange={(e) => onChange({ ...comp, props: { ...comp.props, fill: e.target.checked ? 'transparent' : DEFAULT_SHAPE_FILL } }, `${comp.id}:nofill`)}
            />
            No fill
          </label>
          <StrokeFields label="Outline" stroke={comp.props.stroke} onChange={(stroke, k) => onChange({ ...comp, props: { ...comp.props, stroke } }, `${comp.id}:stroke-${k}`)} />
          {comp.props.shape === 'roundRect' && (
            <label>
              Rounded corners
              <input
                type="number"
                min={0}
                value={comp.props.radius}
                onChange={(e) => onChange({ ...comp, props: { ...comp.props, radius: Math.max(0, num(e.target.value, 0)) } }, `${comp.id}:radius`)}
              />
            </label>
          )}
          <TextFields comp={comp} onChange={onChange} />
          <p className="hint">Select the shape and start typing, or double-click it, to edit its text. Use the toolbar for font, size, color and lists.</p>
        </section>
      ) : comp.type === 'line' ? (
        <section>
          <h3>Line</h3>
          <StrokeFields label="Line" stroke={comp.props.stroke} onChange={(stroke, k) => onChange({ ...comp, props: { ...comp.props, stroke } }, `${comp.id}:stroke-${k}`)} />
          <div className="grid2">
            {(['startCap', 'endCap'] as const).map((k) => (
              <label key={k}>
                {k === 'startCap' ? 'Start' : 'End'}
                <select value={comp.props[k]} onChange={(e) => onChange({ ...comp, props: { ...comp.props, [k]: e.target.value } } as Component, `${comp.id}:${k}`)}>
                  <option value="none">Plain</option>
                  <option value="arrow">Arrow</option>
                  <option value="dot">Dot</option>
                </select>
              </label>
            ))}
          </div>
          <p className="hint">Drag an end of the line to move it. Hold Shift for steps of 45°.</p>
        </section>
      ) : comp.type === 'group' ? (
        <section>
          <h3>Group</h3>
          <div className="btn-row">
            <button onClick={onUngroup}>Ungroup</button>
          </div>
          <p className="hint">{comp.children.length} objects that move and resize as one. Double-click the group to change something inside it; press Esc when done.</p>
        </section>
      ) : comp.type === 'latex' ? (
        <section>
          <h3>Equation</h3>
          <label>
            LaTeX
            <textarea
              ref={latexRef}
              rows={5}
              spellCheck={false}
              value={comp.props.latex}
              onChange={(e) => onChange({ ...comp, props: { ...comp.props, latex: e.target.value } }, `${comp.id}:latex`)}
            />
          </label>
          <p className="hint">Updates as you type. Uses KaTeX, which covers standard math but not TikZ or LaTeX packages.</p>
        </section>
      ) : comp.type === 'image' ? (
        <section>
          <h3>Image</h3>
          <div className="btn-row">
            <button disabled={media.cropping} onClick={media.startCrop}>
              Crop
            </button>
            <button onClick={media.replace}>Replace…</button>
            <button onClick={media.resetCrop}>Reset crop</button>
            <button onClick={media.resetSize}>Reset size</button>
          </div>
          {media.cropping && <p className="hint">Drag the box or its handles to choose what to keep. Press Enter or click elsewhere to apply, Esc to cancel.</p>}
          <label>
            Fill
            <select value={comp.props.fit} onChange={(e) => onChange({ ...comp, props: { ...comp.props, fit: e.target.value as typeof comp.props.fit } }, `${comp.id}:fit`)}>
              {FIT_OPTIONS}
            </select>
          </label>
          <div className="grid2">
            <label>
              Rounded corners
              <input
                type="number"
                min={0}
                value={comp.props.radius}
                onChange={(e) => onChange({ ...comp, props: { ...comp.props, radius: Math.max(0, num(e.target.value, 0)) } }, `${comp.id}:radius`)}
              />
            </label>
            <label>
              Opacity (%)
              <input
                type="number"
                min={0}
                max={100}
                value={Math.round(comp.props.opacity * 100)}
                onChange={(e) => onChange({ ...comp, props: { ...comp.props, opacity: Math.min(100, Math.max(0, num(e.target.value, 100))) / 100 } }, `${comp.id}:opacity`)}
              />
            </label>
            <label>
              Border width
              <input
                type="number"
                min={0}
                value={comp.props.border.width}
                onChange={(e) =>
                  onChange({ ...comp, props: { ...comp.props, border: { ...comp.props.border, width: Math.max(0, num(e.target.value, 0)) } } }, `${comp.id}:border-width`)
                }
              />
            </label>
            <ColorField
              label="Border color"
              value={comp.props.border.color}
              onChange={(v) => onChange({ ...comp, props: { ...comp.props, border: { ...comp.props.border, color: v } } }, `${comp.id}:border-color`)}
            />
          </div>
          <label>
            Description (alt text)
            <input type="text" value={comp.props.alt} onChange={(e) => onChange({ ...comp, props: { ...comp.props, alt: e.target.value } }, `${comp.id}:alt`)} />
          </label>
          <p className="hint">Double-click the picture to crop it. Drag a corner to resize; hold Shift to change its shape.</p>
        </section>
      ) : comp.type === 'video' ? (
        <section>
          <h3>Video</h3>
          <div className="btn-row">
            <button onClick={media.togglePreview}>{media.previewing ? '■ Stop' : '▶ Play'}</button>
            <button onClick={media.replace}>Replace…</button>
          </div>
          <div className="btn-row">
            <button title="The picture shown before the video plays, in the presenter view and in PDF export. Play the video and click this at the frame you want." onClick={media.setPoster}>
              Use current frame as poster
            </button>
            {comp.props.poster && <button onClick={media.clearPoster}>Remove poster</button>}
          </div>
          <label className="row">
            <input type="checkbox" checked={comp.props.autoplay} onChange={(e) => onChange({ ...comp, props: { ...comp.props, autoplay: e.target.checked } }, `${comp.id}:autoplay`)} />
            Start playing when it appears
          </label>
          <label className="row">
            <input type="checkbox" checked={comp.props.loop} onChange={(e) => onChange({ ...comp, props: { ...comp.props, loop: e.target.checked } }, `${comp.id}:loop`)} />
            Loop
          </label>
          <label className="row">
            <input type="checkbox" checked={comp.props.muted} onChange={(e) => onChange({ ...comp, props: { ...comp.props, muted: e.target.checked } }, `${comp.id}:muted`)} />
            Mute sound
          </label>
          <div className="grid2">
            <label>
              Start at (seconds)
              <input
                type="number"
                min={0}
                step={0.1}
                value={comp.props.start}
                onChange={(e) => onChange({ ...comp, props: { ...comp.props, start: Math.max(0, num(e.target.value, 0)) } }, `${comp.id}:start`)}
              />
            </label>
            <label>
              Stop at (seconds)
              <input
                type="number"
                min={0}
                step={0.1}
                placeholder="end"
                value={comp.props.end ?? ''}
                onChange={(e) =>
                  onChange({ ...comp, props: { ...comp.props, end: e.target.value.trim() === '' ? null : Math.max(0, num(e.target.value, 0)) } }, `${comp.id}:end`)
                }
              />
            </label>
          </div>
          <label>
            Playback controls when presenting
            <select
              value={comp.props.controls}
              onChange={(e) => onChange({ ...comp, props: { ...comp.props, controls: e.target.value as typeof comp.props.controls } }, `${comp.id}:controls`)}
            >
              <option value="hover">Show when the mouse is over the video</option>
              <option value="always">Always show</option>
              <option value="none">Hide</option>
            </select>
          </label>
          <label>
            Fill
            <select value={comp.props.fit} onChange={(e) => onChange({ ...comp, props: { ...comp.props, fit: e.target.value as typeof comp.props.fit } }, `${comp.id}:fit`)}>
              {FIT_OPTIONS}
            </select>
          </label>
          <label>
            Rounded corners
            <input
              type="number"
              min={0}
              value={comp.props.radius}
              onChange={(e) => onChange({ ...comp, props: { ...comp.props, radius: Math.max(0, num(e.target.value, 0)) } }, `${comp.id}:radius`)}
            />
          </label>
          <p className="hint">When presenting, click the video to play or pause it. Leave "Stop at" empty to play to the end.</p>
        </section>
      ) : (
        <section>
          <h3>Text</h3>
          <p className="hint">Double-click the box to edit text. Use the toolbar for font, size, color, lists and links. Type $…$ for inline math.</p>
          {comp.type === 'text' && <TextFields comp={comp} onChange={onChange} />}
        </section>
      )}

      {!inGroup && <section>
        <h3>Animation</h3>
        <label>
          Appear
          <select
            value={comp.step}
            onChange={(e) => onChange({ ...comp, step: Number(e.target.value) }, `${comp.id}:step`)}
          >
            <option value={0}>With the slide</option>
            {clicks.map((n) => (
              <option key={n} value={n}>
                On click {n}
              </option>
            ))}
          </select>
        </label>
      </section>}

      <section>
        <h3>Position and size</h3>
        <div className="grid2">
          {(
            [
              ['x', 'X'],
              ['y', 'Y'],
              ['w', 'Width'],
              ['h', 'Height']
            ] as const
          ).map(([k, label]) => (
            <label key={k}>
              {label}
              <input type="number" value={bounds[k]} onChange={(e) => setLayout(k, e.target.value)} />
            </label>
          ))}
        </div>
        <p className="hint">{inGroup ? 'In slide pixels, measured from the corner of the group.' : 'In slide pixels. The slide is 1920 × 1080.'}</p>
      </section>
    </div>
  )
}

type TextLike = Extract<Component, { type: 'text' | 'shape' }>

/** Box-wide text settings that have no place in the toolbar. */
function TextFields({ comp, onChange }: { comp: TextLike; onChange: (c: Component, key: string) => void }): React.JSX.Element {
  const spacings = comp.props.content.map((p) => p.lineSpacing ?? 1.3)
  const spacing = spacings.length > 0 && spacings.every((v) => v === spacings[0]) ? spacings[0]! : spacings.length === 0 ? 1.3 : null
  const after = comp.props.content.map((p) => p.spaceAfter ?? 0)
  const spaceAfter = after.length > 0 && after.every((v) => v === after[0]) ? after[0]! : after.length === 0 ? 0 : null
  const set = (patch: Record<string, unknown>, key: string): void => onChange({ ...comp, props: { ...comp.props, ...patch } } as Component, `${comp.id}:${key}`)
  return (
    <>
      <div className="grid2">
        <label>
          Vertical position
          <select value={comp.props.valign} onChange={(e) => set({ valign: e.target.value }, 'valign')}>
            <option value="top">Top</option>
            <option value="middle">Middle</option>
            <option value="bottom">Bottom</option>
          </select>
        </label>
        <label>
          Line spacing
          <input
            type="number"
            min={0.8}
            max={3}
            step={0.1}
            value={spacing ?? ''}
            disabled={comp.props.content.length === 0}
            onChange={(e) => {
              const v = num(e.target.value, 0)
              if (v >= 0.5 && v <= 5) set({ content: setParagraphs(comp.props.content, { lineSpacing: v === 1.3 ? undefined : v }) }, 'line-spacing')
            }}
          />
        </label>
        <label>
          Space after paragraphs
          <input
            type="number"
            min={0}
            value={spaceAfter ?? ''}
            disabled={comp.props.content.length === 0}
            onChange={(e) => e.target.value.trim() !== '' && set({ content: setParagraphs(comp.props.content, { spaceAfter: Math.max(0, num(e.target.value, 0)) || undefined }) }, 'space-after')}
          />
        </label>
      </div>
      {comp.type === 'text' && (
        <label>
          When the text does not fit
          <select value={comp.props.autofit} onChange={(e) => set({ autofit: e.target.value }, 'autofit')}>
            <option value="none">Do nothing</option>
            <option value="shrink">Shrink the text</option>
            <option value="grow">Resize the box to fit the text</option>
          </select>
        </label>
      )}
    </>
  )
}

const SHAPE_NAMES: Record<(typeof SHAPES)[number], string> = { rect: 'Rectangle', roundRect: 'Rounded rectangle', ellipse: 'Ellipse', triangle: 'Triangle', diamond: 'Diamond', chevron: 'Chevron' }

function StrokeFields(props: { label: string; stroke: Stroke; onChange: (s: Stroke, key: string) => void }): React.JSX.Element {
  const { label, stroke, onChange } = props
  return (
    <div className="grid2">
      <ColorField label={`${label} color`} value={stroke.color} onChange={(v) => onChange({ ...stroke, color: v }, 'color')} />
      <label>
        {label} width
        <input type="number" min={0} value={stroke.width} onChange={(e) => onChange({ ...stroke, width: Math.max(0, num(e.target.value, 0)) }, 'width')} />
      </label>
      <label>
        {label} style
        <select value={stroke.dash} onChange={(e) => onChange({ ...stroke, dash: e.target.value as Stroke['dash'] }, 'dash')}>
          <option value="solid">Solid</option>
          <option value="dash">Dashed</option>
          <option value="dot">Dotted</option>
        </select>
      </label>
    </div>
  )
}

/**
 * Shown when several objects are selected: the properties they share. A value that differs
 * between them shows as empty (or "mixed"), and setting it sets it on all of them.
 */
export function MultiPanel(props: { comps: Component[]; slide: Slide; inGroup: boolean; onChange: (changed: Component[], key: string) => void }): React.JSX.Element {
  const { comps, slide, inGroup, onChange } = props
  const ids = comps.map((c) => c.id).join(',')
  const same = <T,>(values: T[]): T | null => (values.length > 0 && values.every((v) => v === values[0]) ? values[0]! : null)
  const shapes = comps.filter((c) => c.type === 'shape')
  const stroked = comps.filter((c) => c.type === 'shape' || c.type === 'line')
  const faded = comps.filter((c) => c.type === 'shape' || c.type === 'image')
  const fill = same(shapes.map((c) => c.props.fill))
  const strokeColor = same(stroked.map((c) => c.props.stroke.color))
  const strokeWidth = same(stroked.map((c) => c.props.stroke.width))
  const dash = same(stroked.map((c) => c.props.stroke.dash))
  const opacity = same(faded.map((c) => c.props.opacity))
  const step = same(comps.map((c) => c.step))
  const setStroke = (patch: Partial<Stroke>, key: string): void =>
    onChange(stroked.map((c) => ({ ...c, props: { ...c.props, stroke: { ...c.props.stroke, ...patch } } }) as Component), `${ids}:stroke-${key}`)
  const clicks = Array.from({ length: Math.max(maxStep(slide), ...comps.map((c) => c.step)) + 1 }, (_, i) => i + 1)
  const mixed = (v: unknown): React.JSX.Element | null => (v === null ? <span className="mixed"> (mixed)</span> : null)

  return (
    <div className="inspector">
      <section>
        <h3>{comps.length} objects selected</h3>
        <p className="hint">Drag to move them together. Use Arrange in the toolbar to align, space evenly or group them (Ctrl+G).</p>
      </section>
      {shapes.length > 0 && (
        <section>
          <h3>Fill</h3>
          <ColorField label="Fill color" value={fill} onChange={(v) => onChange(shapes.map((c) => ({ ...c, props: { ...c.props, fill: v } })), `${ids}:fill`)} />
        </section>
      )}
      {stroked.length > 0 && (
        <section>
          <h3>Lines and outlines</h3>
          <div className="grid2">
            <ColorField label="Color" value={strokeColor} onChange={(v) => setStroke({ color: v }, 'color')} />
            <label>
              Width
              <input type="number" min={0} value={strokeWidth ?? ''} onChange={(e) => e.target.value.trim() !== '' && setStroke({ width: Math.max(0, num(e.target.value, 0)) }, 'width')} />
            </label>
            <label>
              Style
              <select value={dash ?? ''} onChange={(e) => setStroke({ dash: e.target.value as Stroke['dash'] }, 'dash')}>
                <option value="" hidden />
                <option value="solid">Solid</option>
                <option value="dash">Dashed</option>
                <option value="dot">Dotted</option>
              </select>
            </label>
          </div>
        </section>
      )}
      {faded.length > 0 && (
        <section>
          <h3>Opacity</h3>
          <label>
            Opacity (%)
            <input
              type="number"
              min={0}
              max={100}
              value={opacity === null ? '' : Math.round(opacity * 100)}
              onChange={(e) =>
                e.target.value.trim() !== '' &&
                onChange(faded.map((c) => ({ ...c, props: { ...c.props, opacity: Math.min(100, Math.max(0, num(e.target.value, 100))) / 100 } }) as Component), `${ids}:opacity`)
              }
            />
          </label>
        </section>
      )}
      {!inGroup && (
        <section>
          <h3>Animation</h3>
          <label>
            Appear
            <select value={step ?? ''} onChange={(e) => onChange(comps.map((c) => ({ ...c, step: Number(e.target.value) })), `${ids}:step`)}>
              <option value="" hidden />
              <option value={0}>With the slide</option>
              {clicks.map((n) => (
                <option key={n} value={n}>
                  On click {n}
                </option>
              ))}
            </select>
          </label>
        </section>
      )}
    </div>
  )
}

/** Shown when nothing is selected: presentation-wide settings. */
export function DeckPanel(props: { deck: Deck; slide: Slide; onChange: (d: Deck, key: string | null) => void; pickImage: () => Promise<string | null> }): React.JSX.Element {
  const { deck, onChange } = props
  return (
    <div className="inspector">
      <section>
        <h3>Presentation</h3>
        <label>
          Title
          <input type="text" value={deck.title} onChange={(e) => onChange({ ...deck, title: e.target.value }, 'deck:title')} />
        </label>
        <label className="row">
          <input type="checkbox" checked={deck.slideNumbers} onChange={(e) => onChange({ ...deck, slideNumbers: e.target.checked }, 'deck:numbers')} />
          Show slide numbers
        </label>
      </section>
      <DesignSections deck={deck} slide={props.slide} onChange={onChange} pickImage={props.pickImage} />
      <section>
        <h3>Tips</h3>
        <ul className="tips">
          <li>Click an object to select it, drag to move, drag a handle to resize.</li>
          <li>Double-click text to edit it.</li>
          <li>Shift-click or drag a box around objects to select several.</li>
          <li>Drag pictures and videos in from a folder, or paste a screenshot with Ctrl+V.</li>
          <li>Right-click a slide or an object for more actions.</li>
          <li>Write speaker notes under the slide. With a second screen you get a presenter view; with one screen press Alt+P while presenting.</li>
          <li>
            <kbd>F5</kbd> presents from the first slide, <kbd>Shift</kbd>+<kbd>F5</kbd> from the current one.
          </li>
        </ul>
      </section>
    </div>
  )
}
