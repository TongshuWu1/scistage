import type { PanelDef } from '../types'
import { DataRows } from '../rows'
import { CodeField, Hint } from '../widgets'

export const equationPanel: PanelDef = {
  id: 'equation.source',
  tab: 'equation',
  title: 'Equation',
  kinds: ['latex'],
  render: (ctx) => {
    const eqs = ctx.items.filter((c) => c.type === 'latex')
    const one = eqs.length === 1 ? eqs[0]! : null
    return (
      <>
        {one && (
          <div className="prop-free" data-row="LaTeX">
            <CodeField label="LaTeX" value={one.props.latex} focusToken={ctx.focusToken} onChange={(v) => ctx.update([one], [{ path: 'props.latex', value: v }], `${one.id}:latex`)} />
          </div>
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
