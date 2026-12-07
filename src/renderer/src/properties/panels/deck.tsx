import { BUILT_IN_THEMES, BUNDLED_FONTS, COLOR_LABELS, FONT_FAMILIES, SYSTEM_FONTS, THEME_COLORS, backgroundCss, familyStack, sameTheme, type FontFamily, type Theme } from '@core/theme'
import { useAssetUrl } from '../../components/Theme'
import type { PanelDef, PropsCtx } from '../types'
import { ColorField, Hint, Row, SelectField, SwitchField, TextField } from '../widgets'
import { BackgroundRows } from './slide'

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

const FONT_OPTIONS = [...BUNDLED_FONTS.map((f) => ({ group: 'Included with SciStage', value: f as string, label: f as string })), ...SYSTEM_FONTS.map((f) => ({ group: 'Windows fonts', value: f as string, label: f as string }))]
const asFamily = (v: string, fallback: FontFamily): FontFamily => ((FONT_FAMILIES as readonly string[]).includes(v) ? (v as FontFamily) : fallback)
const ratio = (w: number, h: number): string => (Math.abs(w / h - 16 / 9) < 0.01 ? '16:9' : Math.abs(w / h - 4 / 3) < 0.01 ? '4:3' : Math.abs(w / h - 16 / 10) < 0.01 ? '16:10' : 'Custom')

/** A changed built-in theme is no longer that theme, so it gets its own name. */
function tweak(ctx: PropsCtx, patch: Partial<Theme>, key: string): void {
  const next = { ...ctx.deck.theme, ...patch }
  const match = BUILT_IN_THEMES.find((t) => sameTheme(t, next))
  ctx.execute('deck.setTheme', { theme: { ...next, name: match ? match.name : 'Custom' } }, { key: `theme:${key}`, label: 'Customize theme' })
}

export const presentationPanel: PanelDef = {
  id: 'deck.presentation',
  tab: 'deck',
  title: 'Presentation',
  render: (ctx) => (
    <>
      <Row label="Title" keywords="name presentation">
        {/* An empty title is not sent: the presentation keeps its name until something is typed. */}
        <TextField label="Presentation title" value={ctx.deck.title} onChange={(v) => v.trim() !== '' && ctx.execute('deck.set', { title: v }, { key: 'deck:title', label: 'Rename presentation' })} />
      </Row>
      <Row label="Numbers" keywords="slide numbers page">
        <SwitchField label="Show slide numbers" value={ctx.deck.slideNumbers} on="On every slide" off="Hidden" onChange={(v) => ctx.execute('deck.set', { slideNumbers: v }, { label: v ? 'Show slide numbers' : 'Hide slide numbers' })} />
      </Row>
      <Row label="Slide size" keywords="aspect ratio dimensions 16:9">
        <span className="prop-static">
          {ratio(ctx.deck.canvas.width, ctx.deck.canvas.height)} · {ctx.deck.canvas.width} × {ctx.deck.canvas.height}
        </span>
      </Row>
    </>
  )
}

export const themePanel: PanelDef = {
  id: 'deck.theme',
  tab: 'deck',
  title: 'Theme',
  render: (ctx) => {
    const current = BUILT_IN_THEMES.find((t) => sameTheme(t, ctx.deck.theme))
    return (
      <div className="prop-free" data-row="Theme">
        <div className="theme-gallery">
          {BUILT_IN_THEMES.map((t) => (
            <button key={t.name} type="button" className={'theme-card' + (current === t ? ' on' : '')} aria-pressed={current === t} title={`Use the ${t.name} theme`} disabled={ctx.disabled} onClick={() => ctx.execute('deck.setTheme', { theme: t }, { label: `Use the ${t.name} theme` })}>
              <ThemePreview theme={t} />
              {t.name}
            </button>
          ))}
        </div>
        {!current && <Hint>This presentation uses its own customized theme.</Hint>}
      </div>
    )
  }
}

export const customizeThemePanel: PanelDef = {
  id: 'deck.customize',
  tab: 'deck',
  title: 'Customize theme',
  defaultOpen: false,
  render: (ctx) => {
    const theme = ctx.deck.theme
    return (
      <>
        <Hint>Changes show on the slides right away. Objects that use theme colors and fonts follow them.</Hint>
        {THEME_COLORS.map((n) => (
          <Row key={n} label={COLOR_LABELS[n]} keywords="theme color">
            <ColorField plainOnly label={COLOR_LABELS[n]} value={theme.colors[n]} onChange={(v) => tweak(ctx, { colors: { ...theme.colors, [n]: v } }, `color-${n}`)} />
          </Row>
        ))}
        <Row label="Body font" keywords="theme font sans">
          <SelectField label="Body font" value={theme.fonts.sans} options={FONT_OPTIONS} onChange={(v) => tweak(ctx, { fonts: { ...theme.fonts, sans: asFamily(v, theme.fonts.sans) } }, 'font-sans')} />
        </Row>
        <Row label="Serif font" keywords="theme font">
          <SelectField label="Serif font" value={theme.fonts.serif} options={FONT_OPTIONS} onChange={(v) => tweak(ctx, { fonts: { ...theme.fonts, serif: asFamily(v, theme.fonts.serif) } }, 'font-serif')} />
        </Row>
        <Row label="Code font" keywords="theme font mono">
          <SelectField label="Code font" value={theme.fonts.mono} options={FONT_OPTIONS} onChange={(v) => tweak(ctx, { fonts: { ...theme.fonts, mono: asFamily(v, theme.fonts.mono) } }, 'font-mono')} />
        </Row>
        <Row label="Headings" keywords="theme heading font">
          <SelectField
            label="Headings use"
            value={theme.headingFont}
            options={[
              { value: 'sans', label: 'The body font' },
              { value: 'serif', label: 'The serif font' }
            ]}
            onChange={(v) => tweak(ctx, { headingFont: v === 'serif' ? 'serif' : 'sans' }, 'heading-font')}
          />
        </Row>
        <BackgroundRows value={theme.background} themeLabel="The background color" pickImage={ctx.pickImage} onChange={(b, key) => tweak(ctx, { background: b }, key)} />
      </>
    )
  }
}
