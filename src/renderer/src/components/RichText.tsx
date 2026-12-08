import { useLayoutEffect, useRef } from 'react'
import katex from 'katex'
import { resolveColor, resolveFont, FontChoice, type Theme } from '@core/theme'
import { useTheme } from './Theme'
import { boxWeight, isEmpty, isMath, listNumbers, type Paragraph, type RichText, type Run } from '@core/richtext'

/** The box-wide text settings that runs inherit. Text boxes and shapes both have them. */
export interface TextBox {
  fontSize: number
  bold: boolean
  /** A weight other than regular and bold, such as 600 (text boxes only); boxWeight() says how it goes with bold. */
  weight?: number
  italic: boolean
  font: FontChoice
  color: string
  align: 'left' | 'center' | 'right'
  valign: 'top' | 'middle' | 'bottom'
  /** Room between the edge of the box and the text, in slide pixels. */
  padding?: { t: number; r: number; b: number; l: number }
}

/** The CSS padding of a text area. The display and the editor use the same one. */
export const paddingCss = (box: TextBox): string | undefined => {
  const p = box.padding
  return p && (p.t || p.r || p.b || p.l) ? `${p.t}px ${p.r}px ${p.b}px ${p.l}px` : undefined
}

const JUSTIFY = { top: 'flex-start', middle: 'center', bottom: 'flex-end' } as const

/** Font sizes go through --rt-scale, so "shrink text on overflow" can scale all of them at once. */
export const scaled = (px: number): string => `calc(${px}px * var(--rt-scale, 1))`

/** Inline style of the text root. The display and the editor use the same one, so text does not jump between them. */
export function rootStyle(box: TextBox, theme: Theme): Record<string, string> {
  return {
    'font-size': scaled(box.fontSize),
    'font-weight': String(boxWeight(box)),
    // A bold word is at least 700, and never lighter than its box (stage.css .rt strong).
    '--rt-weight': String(boxWeight(box)),
    'font-style': box.italic ? 'italic' : 'normal',
    'font-family': resolveFont(box.font, theme),
    color: resolveColor(box.color, theme),
    'text-align': box.align
  }
}
export const styleString = (style: Record<string, string>): string => Object.entries(style).map(([k, v]) => `${k}: ${v}`).join('; ')

/** Attributes of a paragraph element. Shared with the editor's paragraph node. */
export function paragraphAttrs(p: Pick<Paragraph, 'list' | 'level' | 'align' | 'lineSpacing' | 'spaceBefore' | 'spaceAfter'>): Record<string, string> {
  const style: string[] = [`--lvl: ${p.level}`]
  if (p.align) style.push(`text-align: ${p.align}`)
  if (p.lineSpacing) style.push(`line-height: ${p.lineSpacing}`)
  if (p.spaceBefore) style.push(`margin-top: ${scaled(p.spaceBefore)}`)
  if (p.spaceAfter) style.push(`margin-bottom: ${scaled(p.spaceAfter)}`)
  const attrs: Record<string, string> = { style: style.join('; ') }
  if (p.list) attrs['data-list'] = p.list
  return attrs
}

/** Inline style for a run's colour, size, font and highlight. Shared with the editor's style mark. */
export function runStyle(r: { color?: unknown; size?: unknown; font?: unknown; highlight?: unknown }, theme: Theme): string {
  const s: string[] = []
  if (typeof r.color === 'string') s.push(`color: ${resolveColor(r.color, theme)}`)
  if (typeof r.size === 'number') s.push(`font-size: ${scaled(r.size)}`)
  const font = FontChoice.safeParse(r.font)
  if (font.success) s.push(`font-family: ${resolveFont(font.data, theme)}`)
  if (typeof r.highlight === 'string') s.push(`background-color: ${resolveColor(r.highlight, theme)}`)
  return s.join('; ')
}

export const mathHtml = (latex: string): string => katex.renderToString(latex, { throwOnError: false, trust: false, output: 'html' })

/** A CSS property name as React spells it: font-size → fontSize, -webkit-x → WebkitX; custom properties stay. */
export const reactKey = (k: string): string =>
  k.startsWith('--') ? k : k.replace(/^-(webkit|moz|ms)-/, (_, v: string) => (v === 'ms' ? 'ms-' : v.charAt(0).toUpperCase() + v.slice(1) + '-')).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())

/** Inline style by CSS property name, for React. */
export const reactStyle = (style: Record<string, string>): React.CSSProperties => Object.fromEntries(Object.entries(style).map(([k, v]) => [reactKey(k), v])) as React.CSSProperties

const cssToReact = (css: string): React.CSSProperties =>
  Object.fromEntries(
    css
      .split('; ')
      .filter(Boolean)
      .map((d) => {
        const i = d.indexOf(': ')
        return [reactKey(d.slice(0, i)), d.slice(i + 2)]
      })
  ) as React.CSSProperties

export function RunView({ r, theme }: { r: Run; theme: Theme }): React.JSX.Element {
  const style = runStyle(r, theme)
  if (isMath(r)) return <span className="rt-math" style={style ? cssToReact(style) : undefined} dangerouslySetInnerHTML={{ __html: mathHtml(r.math) }} />
  // Nesting order matches what the editor produces, innermost first.
  let el: React.ReactNode = r.text
  if (style) el = <span style={cssToReact(style)}>{el}</span>
  if (r.link) {
    el = (
      <a href={r.link} data-href={r.link} target="_blank" rel="noreferrer">
        {el}
      </a>
    )
  }
  if (r.subscript) el = <sub>{el}</sub>
  if (r.superscript) el = <sup>{el}</sup>
  if (r.code) el = <code>{el}</code>
  if (r.strike) el = <s>{el}</s>
  if (r.underline) el = <u>{el}</u>
  if (r.italic) el = <em>{el}</em>
  if (r.bold) el = <strong>{el}</strong>
  // A styled span from an HTML deck is the outermost element, so the deck's CSS sees it as the original did.
  if (r.span) {
    const Tag = r.span.tag as 'span'
    el = (
      <Tag className={r.span.classes?.join(' ') || undefined} id={r.span.id} style={r.span.style ? reactStyle(r.span.style) : undefined}>
        {el}
      </Tag>
    )
  }
  return <>{el}</>
}

/**
 * Make the text smaller, in small steps, until it fits its box. Nothing is stored: the
 * scale is measured from the real layout each time, so every view of a slide agrees.
 */
export function fitText(box: HTMLElement | null, enabled: boolean): void {
  const rt = box?.querySelector<HTMLElement>('.rt')
  if (!box || !rt) return
  // The scale is set on the box, not on the text element: the editor watches its own element for changes.
  const set = (v: string): void => {
    if (box.style.getPropertyValue('--rt-scale') !== v) box.style.setProperty('--rt-scale', v)
  }
  if (!enabled) return set('1')
  let scale = 1
  set('1')
  // The room for the text is the box without its padding.
  const cs = getComputedStyle(box)
  const room = box.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0)
  while (rt.scrollHeight > room + 1 && scale > 0.25) {
    scale *= 0.94
    set(scale.toFixed(3))
  }
}

/** Shows rich text. Plain React and KaTeX only, so it can also be used by an exported player. */
export function RichTextView(props: { content: RichText; box: TextBox; shrink?: boolean; placeholder?: string }): React.JSX.Element {
  const { content, box, shrink = false, placeholder } = props
  const theme = useTheme()
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => fitText(ref.current, shrink))
  const numbers = listNumbers(content)
  const showPlaceholder = placeholder !== undefined && isEmpty(content)
  return (
    <div className="rt-box" ref={ref} style={{ justifyContent: JUSTIFY[box.valign], padding: paddingCss(box) }}>
      <div className={'rt' + (showPlaceholder ? ' rt-placeholder' : '')} style={cssToReact(styleString(rootStyle(box, theme)))}>
        {showPlaceholder ? (
          // An empty bulleted part shows its hint with the bullet (W18.2).
          <p data-list={content[0]?.list ?? undefined} data-n={content[0]?.list === 'number' ? 1 : undefined}>{placeholder}</p>
        ) : (
          // An empty box draws nothing, not even an empty bullet (a bulleted part with no words, in the show).
          (isEmpty(content) ? [] : content).map((p, i) => {
            const { style, ...attrs } = paragraphAttrs(p)
            return (
              <p key={i} {...attrs} data-n={numbers[i] ?? undefined} style={cssToReact(style ?? '')}>
                {p.runs.length === 0 ? <br /> : p.runs.map((r, j) => <RunView key={j} r={r} theme={theme} />)}
              </p>
            )
          })
        )}
      </div>
    </div>
  )
}

export const justifyOf = (valign: TextBox['valign']): string => JUSTIFY[valign]
