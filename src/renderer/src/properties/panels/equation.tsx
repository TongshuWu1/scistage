import katex from 'katex'
import type { PanelDef } from '../types'
import { DataRows } from '../rows'
import { CodeField, Hint } from '../widgets'

/** The example the hint offers (W18.4). */
const EXAMPLE = '\\frac{a}{b}'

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
        {/* W18.4: plain words and one example to try; which engine draws it is not the person's business. */}
        <Hint>
          {one ? (
            <>
              Write the equation in LaTeX, the usual way to type math. For example{' '}
              <button type="button" className="prop-example" title="Put this example in the equation" disabled={ctx.disabled} onClick={() => ctx.update([one], [{ path: 'props.latex', value: EXAMPLE }], `${one.id}:example`, 'Equation example')}>
                {EXAMPLE}
              </button>{' '}
              gives a fraction. It updates as you type.
            </>
          ) : (
            'Select one equation to edit it.'
          )}
        </Hint>
      </>
    )
  }
}
