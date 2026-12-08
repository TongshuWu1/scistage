import { Code, Play } from 'lucide-react'
import { sectionsOf, type ControlStyle, type ControlsPatch } from '@core/controls'
import { resolveColor } from '@core/theme'
import { BUILT_IN_THEMES, BUNDLED_FONTS, COLOR_LABELS, FONT_FAMILIES, SYSTEM_FONTS, THEME_COLORS, backgroundCss, familyStack, sameTheme, type FontFamily, type Theme } from '@core/theme'
import { useAssetUrl } from '../../components/Theme'
import { RadioGroup } from '../../ui'
import type { PanelDef, PropsCtx } from '../types'
import { ChoiceField, ColorField, Hint, Row, RowButton, SelectField, SwitchField, TextField } from '../widgets'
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
      <Row label="Slide size" keywords="aspect ratio dimensions 16:9">
        <span className="prop-static">
          {ratio(ctx.deck.canvas.width, ctx.deck.canvas.height)} · {ctx.deck.canvas.width} × {ctx.deck.canvas.height}
        </span>
      </Row>
      <FooterRows ctx={ctx} />
    </>
  )
}

/** The footer: printed at the bottom of every slide that shows it (spec C, section 2). */
function FooterRows({ ctx }: { ctx: PropsCtx }): React.JSX.Element {
  const f = ctx.deck.footer
  return (
    <>
      <h4 className="prop-subhead">Footer</h4>
      <Row label="Text" keywords="footer course name date bottom">
        <TextField label="Footer text" placeholder="e.g. course name · date" value={f.text} onChange={(text) => ctx.execute('deck.set', { footer: { text } }, { key: 'deck:footer-text', label: 'Change footer' })} />
      </Row>
      <Row label="Numbers" keywords="footer slide numbers page">
        <SwitchField label="Show slide numbers" text="Show on each slide" value={f.number} onChange={(v) => ctx.execute('deck.set', { footer: { number: v } }, { label: v ? 'Show slide numbers' : 'Hide slide numbers' })} />
      </Row>
      <Row label="Color" keywords="footer color">
        <ColorField label="Footer color" value={f.color} onChange={(color) => ctx.execute('deck.set', { footer: { color } }, { key: 'deck:footer-color', label: 'Change footer color' })} />
      </Row>
    </>
  )
}

const STYLE_TILES: { value: Exclude<ControlStyle, 'custom'>; label: string; title: string }[] = [
  { value: 'minimal', label: 'Minimal', title: 'A small pill in the corner' },
  { value: 'bar', label: 'Bar', title: 'A bar across the window, with the progress in the middle' },
  { value: 'line', label: 'Line', title: 'A thin progress line that is always there, and the pill when the mouse moves' },
  { value: 'none', label: 'None', title: 'Nothing on screen. Keys, clicker and clicks still work' }
]

/** A tiny drawing of a style: the slide in grey, the control in the accent colour. */
function StylePic({ style, position, accent }: { style: ControlStyle; position: 'top' | 'bottom'; accent: string }): React.JSX.Element {
  return (
    <span className={`ctl-pic ${position}`} style={{ ['--tile-accent' as string]: accent }} aria-hidden>
      <i className="slide-lines" />
      {style === 'minimal' && <i className="pill" />}
      {style === 'bar' && <i className="bar" />}
      {style === 'line' && (
        <>
          <i className="line" />
          <i className="pill" style={{ [position]: 6 }} />
        </>
      )}
    </span>
  )
}

/** "Controls while presenting": how the slide show controls look (spec C, section 5). */
export const controlsPanel: PanelDef = {
  id: 'deck.controls',
  tab: 'show',
  title: 'Controls while presenting',
  render: (ctx) => {
    const c = ctx.deck.controls
    const set = (patch: ControlsPatch, label: string, key?: string): void => void ctx.execute('deck.set', { controls: patch }, { label, ...(key ? { key } : {}) })
    const accent = resolveColor(c.color, ctx.deck.theme)
    const none = c.style === 'none'
    const custom = c.style === 'custom'
    const fewSections = sectionsOf(ctx.deck).length < 2
    const progress = c.style === 'line' && c.progress === 'none' ? 'slides' : c.progress
    return (
      <>
        <div className="prop-free" data-row="Style">
          <RadioGroup className="ctl-styles" label="Control style">
            {STYLE_TILES.map((t) => (
              <button key={t.value} type="button" role="radio" className="ctl-tile" aria-checked={c.style === t.value} title={t.title} disabled={ctx.disabled} onClick={() => c.style !== t.value && set({ style: t.value }, `Controls: ${t.label}`)}>
                <StylePic style={t.value} position={c.position} accent={accent} />
                {t.label}
              </button>
            ))}
          </RadioGroup>
          <RowButton icon={Code} on={custom} title="Write the controls yourself in HTML and CSS" onClick={ctx.act.editSkin}>
            {custom ? 'Custom: edit…' : 'Custom…'}
          </RowButton>
        </div>
        <Row label="Show" keywords="controls hide mouse always">
          <ChoiceField
            label="When the controls show"
            value={c.show}
            disabled={none}
            options={[
              { value: 'move', label: 'On move', title: 'Appear when the mouse moves, hide after 2 seconds still' },
              { value: 'always', label: 'Always' }
            ]}
            onChange={(show) => set({ show }, 'Change when controls show')}
          />
        </Row>
        <Row label="Position" keywords="controls top bottom">
          <ChoiceField
            label="Where the controls sit"
            value={c.position}
            disabled={none || custom}
            options={[
              { value: 'bottom', label: 'Bottom' },
              { value: 'top', label: 'Top' }
            ]}
            onChange={(position) => set({ position }, 'Move controls')}
          />
        </Row>
        <Row label="Progress" keywords="controls progress sections bar">
          <SelectField
            label="Progress"
            value={progress}
            disabled={none || custom}
            options={[
              ...(c.style === 'line' ? [] : [{ value: 'none', label: 'None' }]),
              { value: 'slides', label: 'By slide' },
              { value: 'sections', label: 'By section' }
            ]}
            onChange={(p) => set({ progress: p as 'none' | 'slides' | 'sections' }, 'Change progress')}
          />
        </Row>
        {fewSections && c.progress === 'sections' && <Hint>Progress by section needs at least 2 sections, so it counts slides for now. Add sections in the slide list.</Hint>}
        <Row label="Count" keywords="controls slide count number">
          {/* The real numbers of this deck, so the preview reads like the slide show will. */}
          <SwitchField label="Show the slide count" text="Show" example={`${ctx.slideIndex + 1} / ${ctx.deck.slides.length}`} value={c.count} disabled={none || custom} onChange={(count) => set({ count }, count ? 'Show slide count' : 'Hide slide count')} />
        </Row>
        <Row label="Section" keywords="controls section name">
          <SwitchField label="Show the section name" text="Show the name" value={c.sectionName} disabled={none || custom} onChange={(sectionName) => set({ sectionName }, sectionName ? 'Show section name' : 'Hide section name')} />
        </Row>
        <Row label="Color" keywords="controls accent color">
          <ColorField label="Controls color" value={c.color} disabled={none} onChange={(color) => set({ color }, 'Change controls color', 'deck:controls-color')} />
        </Row>
        <Row label="" keywords="try present slide show preview">
          <RowButton icon={Play} title="Start the slide show from this slide (Shift+F5)" onClick={ctx.act.presentHere}>
            Try it
          </RowButton>
        </Row>
      </>
    )
  }
}

/** Which buttons the exported HTML file shows (spec C), next to the controls on the Slide show tab. */
export const exportButtonsPanel: PanelDef = {
  id: 'deck.buttons',
  tab: 'show',
  title: 'Buttons in the exported file',
  render: (ctx) => {
    const c = ctx.deck.controls
    const set = (patch: ControlsPatch, label: string): void => void ctx.execute('deck.set', { controls: patch }, { label })
    const none = c.style === 'none'
    const custom = c.style === 'custom'
    return (
      <>
        <Row label="Notes" keywords="controls speaker notes button export">
          <SwitchField label="Show the notes button" text="Show the button" value={c.buttons.notes} disabled={none || custom} onChange={(notes) => set({ buttons: { notes } }, notes ? 'Show notes button' : 'Hide notes button')} />
        </Row>
        <Row label="Full screen" keywords="controls full screen button export">
          <SwitchField label="Show the full screen button" text="Show the button" value={c.buttons.fullscreen} disabled={none || custom} onChange={(fullscreen) => set({ buttons: { fullscreen } }, fullscreen ? 'Show full screen button' : 'Hide full screen button')} />
        </Row>
      </>
    )
  }
}

export const themePanel: PanelDef = {
  id: 'deck.theme',
  tab: 'theme',
  title: 'Theme',
  render: (ctx) => {
    const current = BUILT_IN_THEMES.find((t) => sameTheme(t, ctx.deck.theme))
    return (
      <div className="prop-free" data-row="Theme">
        <div className="theme-gallery">
          {BUILT_IN_THEMES.map((t) => (
            <button key={t.name} type="button" className={'theme-card' + (current === t ? ' on' : '')} aria-pressed={current === t} title={`Use the ${t.name} theme`} disabled={ctx.disabled} onClick={() => current !== t && ctx.execute('deck.setTheme', { theme: t }, { label: `Use the ${t.name} theme` })}>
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

/**
 * An imported HTML deck's own colour variables (theme.extra, spec I 3.3 and I5) as named theme colours. A change
 * goes through css.setVar, which keeps it in the theme, written after the deck's stylesheet, so everything that
 * uses the variable follows, canvas demos included when they read it.
 */
export const deckColorsPanel: PanelDef = {
  id: 'deck.colors',
  tab: 'theme',
  title: "The deck's colors",
  when: (ctx) => (ctx.deck.theme.extra ?? []).length > 0,
  render: (ctx) => (
    <>
      <Hint>The colors this deck's style sheet names. Everything that uses one follows.</Hint>
      {(ctx.deck.theme.extra ?? []).map((e) => (
        <Row key={e.cssVar} label={e.label} keywords={`theme color variable ${e.cssVar} ${e.name}`}>
          <ColorField plainOnly label={`${e.label} (${e.cssVar})`} value={e.value} onChange={(v) => ctx.execute('css.setVar', { name: e.cssVar, value: v }, { key: `deck-color:${e.cssVar}`, label: `Change ${e.label}` })} />
        </Row>
      ))}
    </>
  )
}

export const customizeThemePanel: PanelDef = {
  id: 'deck.customize',
  tab: 'theme',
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
