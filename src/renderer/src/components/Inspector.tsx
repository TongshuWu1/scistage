import type { Component } from '@core/schema'

/** Property panel for the selected object. Layout is numeric for now; drag/resize comes later. */
export function Inspector(props: {
  comp: Component
  onChange: (c: Component) => void
  onDelete: () => void
}): React.JSX.Element {
  const { comp, onChange, onDelete } = props
  const num = (v: string, fallback: number): number => {
    const n = Number(v)
    return Number.isFinite(n) ? n : fallback
  }
  const setLayout = (key: 'x' | 'y' | 'w' | 'h', v: string): void => {
    const n = num(v, comp.layout[key])
    if ((key === 'w' || key === 'h') && n <= 0) return
    onChange({ ...comp, layout: { ...comp.layout, [key]: n } })
  }

  return (
    <div className="inspector">
      <h3>{comp.type === 'latex' ? 'Equation' : 'Text'}</h3>

      {comp.type === 'latex' ? (
        <label>
          LaTeX
          <textarea
            rows={4}
            spellCheck={false}
            value={comp.props.latex}
            onChange={(e) => onChange({ ...comp, props: { ...comp.props, latex: e.target.value } })}
          />
        </label>
      ) : (
        <>
          <label>
            Text
            <textarea
              rows={4}
              value={comp.props.text}
              onChange={(e) => onChange({ ...comp, props: { ...comp.props, text: e.target.value } })}
            />
          </label>
          <label className="row">
            <input
              type="checkbox"
              checked={comp.props.bold}
              onChange={(e) => onChange({ ...comp, props: { ...comp.props, bold: e.target.checked } })}
            />
            Bold
          </label>
        </>
      )}

      <div className="grid2">
        <label>
          Font size
          <input
            type="number"
            min={8}
            value={comp.props.fontSize}
            onChange={(e) => {
              const n = num(e.target.value, comp.props.fontSize)
              if (n > 0) onChange({ ...comp, props: { ...comp.props, fontSize: n } } as Component)
            }}
          />
        </label>
        <label>
          Appears on click
          <input
            type="number"
            min={0}
            step={1}
            value={comp.step}
            onChange={(e) => onChange({ ...comp, step: Math.max(0, Math.round(num(e.target.value, comp.step))) })}
          />
        </label>
        <label>
          Color
          <input
            type="color"
            value={comp.props.color}
            onChange={(e) => onChange({ ...comp, props: { ...comp.props, color: e.target.value } } as Component)}
          />
        </label>
      </div>

      <div className="grid4">
        {(['x', 'y', 'w', 'h'] as const).map((k) => (
          <label key={k}>
            {k.toUpperCase()}
            <input type="number" value={comp.layout[k]} onChange={(e) => setLayout(k, e.target.value)} />
          </label>
        ))}
      </div>

      <button className="danger" onClick={onDelete}>
        Delete object
      </button>
    </div>
  )
}
