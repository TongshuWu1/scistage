import katex from 'katex'
import type { PanelDef } from '../types'
import { DataRows } from '../rows'
import { CodeField, Hint } from '../widgets'

/** KaTeX's own words for what is wrong with the LaTeX (W10.4), or null when it draws. */
export function latexProblem(tex: string): string | null {
  try {
    katex.renderToString(tex, { throwOnError: true, displayMode: true, trust: false })
    return null
  } catch (e) {
    const raw = (e as { rawMessage?: string }).rawMessage ?? (e as Error).message
    return raw.replace(/^KaTeX parse error:\s*/, '')
  }
}

export const equationPanel: PanelDef = {
  id: 'equation.source',
  tab: 'equation',
  title: 'Equation',
  kinds: ['latex'],
  render: (ctx) => {
    const eqs = ctx.items.filter((c) => c.type === 'latex')
    const one = eqs.length === 1 ? eqs[0]! : null
    const problem = one ? latexProblem(one.props.latex) : null
    return (
      <>
        {one && (
          <div className="prop-free" data-row="LaTeX">
            <CodeField label="LaTeX" value={one.props.latex} focusToken={ctx.focusToken} onChange={(v) => ctx.update([one], [{ path: 'props.latex', value: v }], `${one.id}:latex`)} onLeave={(v) => v.trim() === '' && ctx.dropEmptied?.(one.id)} />
          </div>
        )}
        {problem !== null && (
          <p className="prop-latex-error" role="status">
            {problem}
          </p>
        )}
        <DataRows
          ctx={ctx}
          rows={[
            { label: 'Size', keywords: 'font size', widget: 'number', path: 'props.fontSize', rules: { min: 4, max: 800, step: 1 }, applies: (c) => c.type === 'latex' },
            { label: 'Color', widget: 'color', path: 'props.color', applies: (c) => c.type === 'latex' }
          ]}
        />
        <Hint>{one ? 'Updates as you type. Uses KaTeX, which covers standard math but not TikZ or LaTeX packages.' : 'Select one equation to edit its LaTeX.'}</Hint>
      </>
    )
  }
}
