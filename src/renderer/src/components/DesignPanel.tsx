import { useState } from 'react'
import type { Deck, Slide } from '@core/schema'
import { BUILT_IN_THEMES, BUNDLED_FONTS, COLOR_LABELS, FONT_FAMILIES, SYSTEM_FONTS, THEME_COLORS, backgroundCss, familyStack, sameTheme, type Background, type FontFamily, type Theme } from '@core/theme'
import { ColorField } from './ColorPicker'
import { useAssetUrl } from './Theme'

const num = (v: string, fallback: number): number => {
  const n = Number(v)
  return v.trim() !== '' && Number.isFinite(n) ? n : fallback
}

/** A small picture of a theme: its background, heading, body text and accent colours. */
function ThemePreview({ theme }: { theme: Theme }): React.JSX.Element {
  const assetUrl = useAssetUrl()
  return (
    <div className="theme-preview" style={{ background: backgroundCss({ kind: 'theme' }, theme, assetUrl) }}>
      <div className="tp-title" style={{ color: theme.colors.heading, fontFamily: familyStack(theme.fonts[theme.headingFont]) }}>
        Title
      </div>
      <div className="tp-body" style={{ color: theme.colors.text, fontFamily: familyStack(theme.fonts.sans) }}>
        Body text
      </div>
      <div className="tp-dots">
        {(['accent1', 'accent2', 'accent3', 'accent4'] as const).map((a) => (
          <i key={a} style={{ background: theme.colors[a] }} />
        ))}
      </div>
    </div>
  )
}

const FONT_OPTIONS = (
  <>
    <optgroup label="Included with SciStage">
      {BUNDLED_FONTS.map((f) => (
        <option key={f}>{f}</option>
      ))}
    </optgroup>
    <optgroup label="Windows fonts">
      {SYSTEM_FONTS.map((f) => (
        <option key={f}>{f}</option>
      ))}
    </optgroup>
  </>
)

const asFamily = (v: string, fallback: FontFamily): FontFamily => ((FONT_FAMILIES as readonly string[]).includes(v) ? (v as FontFamily) : fallback)

const KIND_LABELS: Record<Background['kind'], string> = { theme: 'From the theme', color: 'One color', gradient: 'Gradient', image: 'Picture' }

/** Controls for one background: the current slide's, or the theme's own. */
function BackgroundFields(props: {
  value: Background
  /** Label of the "theme" choice; on the theme itself it means the plain background colour. */
  themeLabel: string
  onChange: (b: Background, key: string) => void
  pickImage: () => Promise<string | null>
}): React.JSX.Element {
  const { value: bg, onChange, pickImage } = props
  const choose = async (): Promise<void> => {
    const src = await pickImage()
    if (src) onChange({ kind: 'image', src, fit: bg.kind === 'image' ? bg.fit : 'cover' }, 'bg-image')
  }
  const setKind = (kind: Background['kind']): void => {
    if (kind === bg.kind) return
    if (kind === 'theme') onChange({ kind: 'theme' }, 'bg-kind')
    else if (kind === 'color') onChange({ kind: 'color', color: bg.kind === 'gradient' ? bg.from : 'theme:surface' }, 'bg-kind')
    else if (kind === 'gradient') onChange({ kind: 'gradient', from: 'theme:background', to: 'theme:surface', angle: 180 }, 'bg-kind')
    else void choose()
  }
  return (
    <>
      <label>
        Background
        <select aria-label="Background type" value={bg.kind} onChange={(e) => setKind(e.target.value as Background['kind'])}>
          {(Object.keys(KIND_LABELS) as Background['kind'][]).map((k) => (
            <option key={k} value={k}>
              {k === 'theme' ? props.themeLabel : KIND_LABELS[k]}
            </option>
          ))}
        </select>
      </label>
      {bg.kind === 'color' && <ColorField label="Color" value={bg.color} onChange={(v) => onChange({ ...bg, color: v }, 'bg-color')} />}
      {bg.kind === 'gradient' && (
        <div className="grid3">
          <ColorField label="From" value={bg.from} onChange={(v) => onChange({ ...bg, from: v }, 'bg-from')} />
          <ColorField label="To" value={bg.to} onChange={(v) => onChange({ ...bg, to: v }, 'bg-to')} />
          <label>
            Angle (°)
            <input type="number" value={bg.angle} onChange={(e) => onChange({ ...bg, angle: num(e.target.value, bg.angle) }, 'bg-angle')} />
          </label>
        </div>
      )}
      {bg.kind === 'image' && (
        <div className="grid2">
          <label>
            Size
            <select value={bg.fit} onChange={(e) => onChange({ ...bg, fit: e.target.value === 'contain' ? 'contain' : 'cover' }, 'bg-fit')}>
              <option value="cover">Fill the slide</option>
              <option value="contain">Fit inside the slide</option>
            </select>
          </label>
          <div className="field">
            <span>Picture</span>
            <button type="button" onClick={() => void choose()}>
              Choose…
            </button>
          </div>
        </div>
      )}
    </>
  )
}

/** "Design" part of the panel shown when nothing is selected: theme gallery, theme editor and slide background. */
export function DesignSections(props: {
  deck: Deck
  slide: Slide
  onChange: (d: Deck, key: string | null) => void
  /** Ask for a picture file and add it to the project. Resolves to its "assets/…" name, or null. */
  pickImage: () => Promise<string | null>
}): React.JSX.Element {
  const { deck, slide, onChange, pickImage } = props
  const theme = deck.theme
  const [customizing, setCustomizing] = useState(false)
  const current = BUILT_IN_THEMES.find((t) => sameTheme(t, theme))

  const setTheme = (t: Theme, key: string | null): void => onChange({ ...deck, theme: t }, key)
  /** A changed built-in theme is no longer that theme, so it gets its own name. */
  const tweak = (patch: Partial<Theme>, key: string): void => {
    const next = { ...theme, ...patch }
    const match = BUILT_IN_THEMES.find((t) => sameTheme(t, next))
    setTheme({ ...next, name: match ? match.name : 'Custom' }, `theme:${key}`)
  }
  const setSlideBackground = (background: Background, key: string | null): void =>
    onChange({ ...deck, slides: deck.slides.map((s) => (s.id === slide.id ? { ...s, background } : s)) }, key && `${slide.id}:${key}`)

  return (
    <>
      <section>
        <h3>Theme</h3>
        <div className="theme-gallery">
          {BUILT_IN_THEMES.map((t) => (
            <button key={t.name} type="button" className={'theme-card' + (current === t ? ' on' : '')} aria-pressed={current === t} title={`Use the ${t.name} theme`} onClick={() => setTheme(t, null)}>
              <ThemePreview theme={t} />
              {t.name}
            </button>
          ))}
        </div>
        {!current && <p className="hint">This presentation uses its own customized theme.</p>}
        <div className="btn-row">
          <button type="button" aria-expanded={customizing} onClick={() => setCustomizing((v) => !v)}>
            {customizing ? 'Done customizing' : 'Customize theme…'}
          </button>
        </div>
        {customizing && (
          <>
            <p className="hint">Changes show on the slides right away. Objects that use theme colors and fonts follow them.</p>
            <div className="grid2">
              {THEME_COLORS.map((n) => (
                <ColorField key={n} plainOnly label={COLOR_LABELS[n]} value={theme.colors[n]} onChange={(v) => tweak({ colors: { ...theme.colors, [n]: v } }, `color-${n}`)} />
              ))}
            </div>
            <div className="grid2">
              <label>
                Body font
                <select value={theme.fonts.sans} onChange={(e) => tweak({ fonts: { ...theme.fonts, sans: asFamily(e.target.value, theme.fonts.sans) } }, 'font-sans')}>
                  {FONT_OPTIONS}
                </select>
              </label>
              <label>
                Serif font
                <select value={theme.fonts.serif} onChange={(e) => tweak({ fonts: { ...theme.fonts, serif: asFamily(e.target.value, theme.fonts.serif) } }, 'font-serif')}>
                  {FONT_OPTIONS}
                </select>
              </label>
              <label>
                Code font
                <select value={theme.fonts.mono} onChange={(e) => tweak({ fonts: { ...theme.fonts, mono: asFamily(e.target.value, theme.fonts.mono) } }, 'font-mono')}>
                  {FONT_OPTIONS}
                </select>
              </label>
              <label>
                Headings use
                <select value={theme.headingFont} onChange={(e) => tweak({ headingFont: e.target.value === 'serif' ? 'serif' : 'sans' }, 'heading-font')}>
                  <option value="sans">The body font</option>
                  <option value="serif">The serif font</option>
                </select>
              </label>
            </div>
            <BackgroundFields value={theme.background} themeLabel="The background color" pickImage={pickImage} onChange={(b, key) => tweak({ background: b }, key)} />
          </>
        )}
      </section>
      <section>
        <h3>Background of this slide</h3>
        <BackgroundFields value={slide.background} themeLabel="From the theme" pickImage={pickImage} onChange={(b, key) => setSlideBackground(b, key)} />
        <div className="btn-row">
          <button type="button" disabled={slide.background.kind === 'theme'} onClick={() => setSlideBackground({ kind: 'theme' }, null)}>
            Reset slide background
          </button>
          <button type="button" title="Give every slide the background of this slide" onClick={() => onChange({ ...deck, slides: deck.slides.map((s) => ({ ...s, background: slide.background })) }, null)}>
            Apply to all slides
          </button>
        </div>
      </section>
    </>
  )
}
