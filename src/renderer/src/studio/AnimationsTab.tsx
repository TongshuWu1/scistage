import { useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import type { Deck } from '@core/schema'
import { Tooltip } from '../ui'
import { BLOCK_MIME } from './actions'
import { blocks, filterBlocks, GROUPS, type Block, type Group } from './draft'
import './studio.css'

/** The small picture on a card: what the effect or module does, drawn with two or three boxes (CSS only). */
function Figure({ b }: { b: Block }): React.JSX.Element {
  const kind = b.kind === 'module' ? `m-${b.id === 'reveal' || b.id === 'focus' || b.id === 'unfocus' ? b.id : 'own'}` : `e-${b.group}`
  return (
    <span className={`anim-fig ${kind}`} aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  )
}

/**
 * The Animations tab of the left panel (spec A4b, frame B of the v3 mockup): one gallery of the effects and
 * modules, with a search and category chips. A card is clicked (it goes on the selection) or dragged onto an object
 * or a click chip. Modules open the drop card; nothing is written before its Apply.
 */
export function AnimationsTab({ deck, disabled, hasSelection, onUse }: { deck: Pick<Deck, 'clips' | 'moduleDefs'>; disabled: boolean; hasSelection: boolean; onUse: (b: Block) => void }): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState<Group | 'all' | 'mine'>('all')
  const all = useMemo(() => blocks(deck), [deck])
  const shown = filterBlocks(all, query, group)
  return (
    <div className="anim-tab">
      <label className="anim-search">
        <Search size={14} aria-hidden="true" />
        <input type="search" placeholder="Search animations" aria-label="Search animations" value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <div className="anim-chips" role="group" aria-label="Kind of animation">
        {GROUPS.map((g) => (
          <button key={g.id} type="button" className="anim-chip" aria-pressed={group === g.id} onClick={() => setGroup(g.id)}>
            {g.label}
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <p className="anim-none">{group === 'mine' && query === '' ? 'Animations you make in the Animation Studio show here.' : 'No animation has those words.'}</p>
      ) : (
        <ul className="anim-grid" aria-label="Animations">
          {shown.map((b) => {
            const tip = b.kind === 'module' ? b.description || b.name : hasSelection ? `${b.name}: put it on the selected object` : `${b.name}: drag it onto an object`
            return (
              <li key={`${b.kind}:${b.id}`}>
                <Tooltip text={tip}>
                  <button
                    type="button"
                    className={'anim-card' + (b.kind === 'module' ? ' module' : '')}
                    data-block={b.id}
                    aria-label={`${b.name}${b.kind === 'module' ? ', module' : ''}`}
                    disabled={disabled}
                    draggable={!disabled}
                    onDragStart={(e) => {
                      e.dataTransfer.setData(BLOCK_MIME, JSON.stringify({ kind: b.kind, id: b.id }))
                      e.dataTransfer.effectAllowed = 'copy'
                    }}
                    onClick={() => onUse(b)}
                  >
                    <Figure b={b} />
                    <span className="anim-name">{b.name}</span>
                  </button>
                </Tooltip>
              </li>
            )
          })}
        </ul>
      )}
      <p className="anim-help">Drop on an object, or on a click under the slide to play it on that click.</p>
    </div>
  )
}
