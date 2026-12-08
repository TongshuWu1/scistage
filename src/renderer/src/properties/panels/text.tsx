import { AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, AlignVerticalJustifyStart, Bold, Italic, List, ListOrdered, TextAlignCenter, TextAlignEnd, TextAlignStart } from 'lucide-react'
import { contentAfterBoxChange, setListAll, setParagraphs, sharedParagraph, type RichText } from '@core/richtext'
import { appearsOn } from '@core/motion'
import { sharedValue } from '@core/paths'
import type { Component } from '@core/schema'
import { BUNDLED_FONTS, SYSTEM_FONTS } from '@core/theme'
import type { PanelDef, PropsCtx } from '../types'
import { DataRows } from '../rows'
import { ActionsField, ChoiceField, ColorField, Half, Hint, NumberField, Row, SegmentedField, SelectField } from '../widgets'

type TextLike = Extract<Component, { type: 'text' | 'shape' }>
const textsOf = (ctx: PropsCtx): TextLike[] => ctx.items.filter((c): c is TextLike => c.type === 'text' || c.type === 'shape')
const keyOf = (list: Component[], what: string): string => `${list.map((c) => c.id).join(',')}:${what}`
const shared = <T,>(list: Component[], path: string): T | null => {
  const v = sharedValue(list, path)
  return v.mixed ? null : (v.value as T)
}

/**
 * Change a box-wide text setting. Word-level settings of the same kind are removed, so the whole
 * box takes the new value, exactly as the toolbar does it.
 */
function setBox(ctx: PropsCtx, list: TextLike[], patch: Record<string, unknown>, what: string): void {
  ctx.replace(
    list.map((c) => ({ ...c, props: { ...c.props, ...patch, content: contentAfterBoxChange(c.props.content, Object.keys(patch)) } }) as Component),
    keyOf(list, what)
  )
}
const setContent = (ctx: PropsCtx, list: TextLike[], fn: (c: RichText) => RichText, what: string): void =>
  ctx.replace(list.map((c) => ({ ...c, props: { ...c.props, content: fn(c.props.content) } }) as Component), keyOf(list, what))

/** While a text box is open, its words belong to the editor, so box-wide changes wait until it closes. */
const WhileEditing = (): React.JSX.Element => (
  <div className="prop-free">
    <Hint>You are typing in this box. Use the toolbar to change the selected words, or press Esc to change the whole box here.</Hint>
  </div>
)

function FontRows({ ctx }: { ctx: PropsCtx }): React.JSX.Element {
  const texts = textsOf(ctx)
  const bold = shared<boolean>(texts, 'props.bold') === true
  const italic = shared<boolean>(texts, 'props.italic') === true
  return (
    <>
      <Row label="Family" keywords="font typeface">
        <SelectField
          label="Font family"
          value={shared<string>(texts, 'props.font')}
          onChange={(v) => setBox(ctx, texts, { font: v }, 'font')}
          options={[
            // Only the role, so the value never cuts off in a narrow dock (spec V8). The Theme tab names the families.
            { group: 'Follows the theme', value: 'sans', label: 'Body' },
            { group: 'Follows the theme', value: 'heading', label: 'Heading' },
            { group: 'Follows the theme', value: 'serif', label: 'Serif' },
            { group: 'Follows the theme', value: 'mono', label: 'Code' },
            ...BUNDLED_FONTS.map((f) => ({ group: 'Included with SciStage', value: f as string, label: f as string })),
            ...SYSTEM_FONTS.map((f) => ({ group: 'Windows fonts', value: f as string, label: f as string }))
          ]}
        />
      </Row>
      <Row label="Size" keywords="font size">
        <NumberField label="Font size" value={shared<number>(texts, 'props.fontSize')} rules={{ min: 4, max: 800, step: 1 }} onChange={(v) => setBox(ctx, texts, { fontSize: v }, 'size')} />
        <ActionsField
          label="Bold and italic"
          actions={[
            { icon: Bold, title: 'Bold (Ctrl+B)', on: bold, onClick: () => setBox(ctx, texts, { bold: !bold }, 'bold') },
            { icon: Italic, title: 'Italic (Ctrl+I)', on: italic, onClick: () => setBox(ctx, texts, { italic: !italic }, 'italic') }
          ]}
        />
      </Row>
      <Row label="Color" keywords="text color font">
        <ColorField label="Text color" value={shared<string>(texts, 'props.color')} onChange={(v) => setBox(ctx, texts, { color: v }, 'color')} />
      </Row>
    </>
  )
}

export const fontPanel: PanelDef = {
  id: 'text.font',
  tab: 'text',
  title: 'Font',
  kinds: ['text', 'shape'],
  render: (ctx) => (ctx.editingText ? <WhileEditing /> : <FontRows ctx={ctx} />)
}

export const paragraphPanel: PanelDef = {
  id: 'text.paragraph',
  tab: 'text',
  title: 'Paragraph',
  kinds: ['text', 'shape'],
  render: (ctx) => {
    if (ctx.editingText) return <WhileEditing />
    const texts = textsOf(ctx)
    const written = texts.filter((c) => c.props.content.length > 0)
    /** Text boxes only: a shape's text comes with its shape. */
    const boxes = ctx.items.filter((c): c is Extract<Component, { type: 'text' }> => c.type === 'text')
    const same = (key: 'lineSpacing' | 'spaceAfter', fallback: number): number | null => {
      const values = written.map((c) => sharedParagraph(c.props.content, key, fallback))
      return values.length === 0 ? fallback : values.every((v) => v !== null && v === values[0]) ? values[0]! : null
    }
    // Empty boxes count too: an empty bulleted part is a list already (W18.2).
    const lists = texts.map((c) => (c.props.content.length === 0 ? null : c.props.content.every((p) => p.list === c.props.content[0]!.list) ? c.props.content[0]!.list : undefined))
    const list = lists.length > 0 && lists.every((l) => l === lists[0]) ? lists[0] : undefined
    return (
      <>
        <Row label="Align" keywords="left center right alignment">
          <SegmentedField
            label="Text alignment"
            value={shared<'left' | 'center' | 'right'>(texts, 'props.align')}
            onChange={(v) => setBox(ctx, texts, { align: v }, 'align')}
            options={[
              { value: 'left', icon: TextAlignStart, title: 'Left' },
              { value: 'center', icon: TextAlignCenter, title: 'Center' },
              { value: 'right', icon: TextAlignEnd, title: 'Right' }
            ]}
          />
        </Row>
        <Row label="Line height" keywords="line spacing leading">
          <NumberField
            label="Line height"
            unit="×"
            value={same('lineSpacing', 1.3)}
            rules={{ min: 0.5, max: 5, step: 0.1 }}
            disabled={written.length === 0}
            onChange={(v) => setContent(ctx, written, (c) => setParagraphs(c, { lineSpacing: v === 1.3 ? undefined : v }), 'line-spacing')}
          />
          <Half />
        </Row>
        <Row label="Space after" keywords="paragraph spacing gap">
          <NumberField label="Space after paragraphs" value={same('spaceAfter', 0)} rules={{ min: 0, step: 1 }} disabled={written.length === 0} onChange={(v) => setContent(ctx, written, (c) => setParagraphs(c, { spaceAfter: v || undefined }), 'space-after')} />
          <Half />
        </Row>
        <Row label="List" keywords="bullets numbers numbered bulleted">
          {/* The whole box, also an empty one (W18.2). While the box is edited, the format bar sets the lines the caret is on. */}
          <ChoiceField
            label="List"
            value={list === undefined ? null : list === null ? 'none' : list}
            options={[
              { value: 'none', label: 'None' },
              { value: 'bullet', label: 'Bullets' },
              { value: 'number', label: 'Numbers' }
            ]}
            onChange={(v) => setContent(ctx, texts, (c) => setListAll(c, v === 'none' ? null : v), 'list')}
          />
        </Row>
        {written.length === 0 && <Hint>Line height and spacing apply once the box has text.</Hint>}
        {boxes.length > 0 && !ctx.inGroup && <ParagraphsAppear ctx={ctx} boxes={boxes} />}
      </>
    )
  }
}

type TextBox = Extract<Component, { type: 'text' }>
/**
 * "Appear: All at once / One by one" for text boxes. One control shown in two places, the Text tab and the
 * Animation tab (W18.7), so it is found where a person looks for how text comes in.
 */
export function ParagraphsAppear({ ctx, boxes }: { ctx: PropsCtx; boxes: TextBox[] }): React.JSX.Element {
  return (
    <>
      <Row label="Appear" keywords="paragraphs appear one by one bullets paragraphs reveal build click by click animation appear all at once">
        <ChoiceField
          label="Paragraphs appear"
          value={boxes.every((c) => c.props.reveal === boxes[0]!.props.reveal) ? boxes[0]!.props.reveal : null}
          options={[
            { value: 'all', label: 'All at once' },
            { value: 'paragraphs', label: 'One by one', title: 'A click per paragraph' }
          ]}
          onChange={(v) => ctx.update(boxes, [{ path: 'props.reveal', value: v }], 'reveal', v === 'paragraphs' ? 'Show paragraphs one by one' : 'Show paragraphs all at once')}
        />
      </Row>
      {boxes.length === 1 && boxes[0]!.props.reveal === 'paragraphs' && (
        <Hint>
          {boxes[0]!.props.content.length < 2
            ? 'With more than one paragraph, each comes on a click of its own.'
            : `The first paragraph comes on click ${appearsOn(ctx.slide, boxes[0]!.id)}, then one more on each click, the way the box comes in (Animation tab).`}
        </Hint>
      )}
    </>
  )
}

export const textBoxPanel: PanelDef = {
  id: 'text.box',
  tab: 'text',
  title: 'Text box',
  kinds: ['text', 'shape'],
  render: (ctx) => (
    <>
      <DataRows
        ctx={ctx}
        rows={[
          {
            label: 'Vertical',
            keywords: 'vertical position top middle bottom',
            widget: 'segmented',
            path: 'props.valign',
            options: [
              { value: 'top', icon: AlignVerticalJustifyStart, title: 'Top' },
              { value: 'middle', icon: AlignVerticalJustifyCenter, title: 'Middle' },
              { value: 'bottom', icon: AlignVerticalJustifyEnd, title: 'Bottom' }
            ]
          },
          {
            label: 'If too long',
            keywords: 'autofit shrink grow overflow does not fit',
            widget: 'select',
            path: 'props.autofit',
            reset: 'none',
            options: [
              { value: 'none', label: 'Do nothing' },
              { value: 'shrink', label: 'Shrink the text' },
              { value: 'grow', label: 'Resize the box to fit' }
            ]
          },
          // Room between the edge of the box and the text. Shapes start with some, text boxes with none.
          { label: 'Padding', keywords: 'padding inset margin left right inner space', widget: 'vec2', paths: ['props.padding.l', 'props.padding.r'], inner: ['L', 'R'], rules: () => ({ min: 0, max: 400 }), resetTo: (c) => (c.type === 'shape' ? [20, 20] : [0, 0]) },
          { label: '', keywords: 'padding inset margin top bottom inner space', widget: 'vec2', paths: ['props.padding.t', 'props.padding.b'], inner: ['T', 'B'], rules: () => ({ min: 0, max: 400 }), resetTo: (c) => (c.type === 'shape' ? [12, 12] : [0, 0]) }
        ]}
      />
      <Hint>Double-click the box to edit its text. Type $…$ for inline math.</Hint>
    </>
  )
}
