import { CopyCheck, ImagePlus, NotebookPen } from 'lucide-react'
import type { Background } from '@core/theme'
import type { PanelDef } from '../types'
import { LayoutGrid } from '../../components/LayoutGrid'
import { ColorField, Half, Hint, NumberField, Row, RowButton, SelectField, SwitchField, TextField } from '../widgets'

const KIND_LABELS: Record<Background['kind'], string> = { theme: 'From the theme', color: 'One color', gradient: 'Gradient', image: 'Picture' }

/** The rows for one background: the current slide's, or the theme's own. */
export function BackgroundRows(props: {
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
      <Row label="Fill" keywords="background type color gradient picture image">
        <SelectField label="Background type" value={bg.kind} options={(Object.keys(KIND_LABELS) as Background['kind'][]).map((k) => ({ value: k, label: k === 'theme' ? props.themeLabel : KIND_LABELS[k] }))} onChange={(v) => setKind(v as Background['kind'])} />
      </Row>
      {bg.kind === 'color' && (
        <Row label="Color" keywords="background color">
          <ColorField label="Background color" value={bg.color} onChange={(v) => onChange({ ...bg, color: v }, 'bg-color')} />
        </Row>
      )}
      {bg.kind === 'gradient' && (
        <>
          <Row label="From" keywords="background gradient color">
            <ColorField label="Gradient from" value={bg.from} onChange={(v) => onChange({ ...bg, from: v }, 'bg-from')} />
          </Row>
          <Row label="To" keywords="background gradient color">
            <ColorField label="Gradient to" value={bg.to} onChange={(v) => onChange({ ...bg, to: v }, 'bg-to')} />
          </Row>
          <Row label="Angle" keywords="background gradient direction">
            <NumberField label="Gradient angle" unit="°" value={bg.angle} rules={{ min: -360, max: 360, step: 1 }} onChange={(v) => onChange({ ...bg, angle: v }, 'bg-angle')} />
            <Half />
          </Row>
        </>
      )}
      {bg.kind === 'image' && (
        <>
          <Row label="Size" keywords="background picture fit fill">
            <SelectField
              label="Background picture size"
              value={bg.fit}
              options={[
                { value: 'cover', label: 'Fill the slide' },
                { value: 'contain', label: 'Fit inside the slide' }
              ]}
              onChange={(v) => onChange({ ...bg, fit: v === 'contain' ? 'contain' : 'cover' }, 'bg-fit')}
            />
          </Row>
          <Row label="Picture" keywords="background picture image choose file">
            <RowButton icon={ImagePlus} onClick={() => void choose()}>
              Choose…
            </RowButton>
          </Row>
        </>
      )}
    </>
  )
}

/** The slide's layout: where its title and text boxes go. Changing it moves them and never removes text. */
export const slideLayoutPanel: PanelDef = {
  id: 'slide.layout',
  tab: 'slide',
  title: 'Layout',
  render: (ctx) => (
    <div className="prop-free">
      <LayoutGrid label="Slide layout" value={ctx.slide.layout} disabled={ctx.disabled} onPick={(layout) => layout !== ctx.slide.layout && ctx.execute('slides.setLayout', { slideId: ctx.slide.id, layout })} />
    </div>
  )
}

export const slideBackgroundPanel: PanelDef = {
  id: 'slide.background',
  tab: 'slide',
  title: 'Background',
  render: (ctx) => {
    const id = ctx.slide.id
    return (
      <>
        <BackgroundRows value={ctx.slide.background} themeLabel="From the theme" pickImage={ctx.pickImage} onChange={(background, key) => ctx.execute('slides.set', { slideId: id, background }, { key: `${id}:${key}`, label: 'Change background' })} />
        <Row label="" keywords="apply background to all slides every">
          <RowButton icon={CopyCheck} title="Give every slide the background of this slide" disabled={ctx.deck.slides.length < 2} onClick={() => ctx.execute('slides.set', { slideId: id, backgroundOnAllSlides: true }, { label: 'Apply background to all slides' })}>
            Apply to all slides
          </RowButton>
        </Row>
      </>
    )
  }
}

export const slideNotesPanel: PanelDef = {
  id: 'slide.notes',
  tab: 'slide',
  title: 'Notes',
  render: (ctx) => (
    <>
      <Row label="Notes" keywords="speaker notes presenter">
        <RowButton icon={NotebookPen} onClick={ctx.act.openNotes}>
          {ctx.slide.notes.trim() === '' ? 'Write notes' : 'Open notes'}
        </RowButton>
      </Row>
      <Hint>Only you see the notes, in the presenter view.</Hint>
    </>
  )
}

/** Where a section starts, and whether the footer shows here (spec C). */
export const slideSectionPanel: PanelDef = {
  id: 'slide.section',
  tab: 'slide',
  title: 'Section and footer',
  render: (ctx) => {
    const id = ctx.slide.id
    return (
      <>
        <Row label="Section" keywords="section part chapter start">
          <TextField label="Section that starts here" placeholder="None" value={ctx.slide.section ?? ''} onChange={(v) => ctx.execute('slides.set', { slideId: id, section: v === '' ? null : v }, { key: `${id}:section`, label: v === '' ? 'Remove section' : 'Name section' })} />
        </Row>
        <Row label="Footer" keywords="footer slide number bottom">
          <SwitchField label="Footer on this slide" value={ctx.slide.showFooter} on="Shown on this slide" off="Hidden on this slide" onChange={(v) => ctx.execute('slides.set', { slideId: id, showFooter: v }, { label: v ? 'Show footer on slide' : 'Hide footer on slide' })} />
        </Row>
      </>
    )
  }
}
