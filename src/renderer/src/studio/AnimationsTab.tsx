import { useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import type { Deck } from '@core/schema'
import { Tooltip } from '../ui'
import { BLOCK_MIME } from './actions'
import { blocks, effectDef, figureOf, filterBlocks, GROUPS, type Block, type Figure, type Group } from './draft'
import './studio.css'

// The small picture on a card (design, A4b polish, frame B of the v3 mockup): the end state, with the way there
// hinted by a faint copy or a trail. 120 x 62 units; the object is a 30 x 22 box in the middle.
const BX = 45
const BY = 20
const BW = 30
const BH = 22
const Box = ({ x = BX, y = BY, w = BW, h = BH, c = 'fig-box' }: { x?: number; y?: number; w?: number; h?: number; c?: string }): React.JSX.Element => <rect className={c} x={x} y={y} width={w} height={h} rx={3} />

function effectDrawing(f: Figure): React.JSX.Element {
  const gone = <Box c="fig-gone" />
  switch (f.motion) {
    case 'appear':
      return f.exit ? gone : <><Box /><path className="fig-line" d="M79 16l5-5M80 22h6M74 13v-6" /></>
    case 'fade':
      return f.exit ? <>{gone}<Box c="fig-ghost" /></> : <><Box x={BX - 14} c="fig-ghost" /><Box /></>
    case 'zoom':
      return f.exit ? <>{gone}<Box x={BX + 8} y={BY + 6} w={14} h={10} c="fig-ghost" /></> : <><Box x={BX - 4} y={BY - 3} w={BW + 8} h={BH + 6} /><Box x={BX + 7} y={BY + 5} w={16} h={12} c="fig-inner" /></>
    case 'pop':
      return <><Box x={BX - 6} y={BY - 5} w={BW + 12} h={BH + 10} c="fig-ghost" /><Box /></>
    case 'draw':
      return <><rect className="fig-pen" x={BX} y={BY} width={BW} height={BH} rx={3} pathLength={100} strokeDasharray="70 30" /><circle className="fig-dot" cx={BX} cy={BY + 12} r={2.5} /></>
    case 'pulse':
      return <><Box /><rect className="fig-ring" x={BX - 6} y={BY - 5} width={BW + 12} height={BH + 10} rx={5} /></>
    case 'color':
      return <><Box /><rect className="fig-accent" x={BX + BW / 2} y={BY} width={BW / 2} height={BH} rx={3} /></>
    case 'spin':
      return <><g transform={`rotate(18 ${BX + BW / 2} ${BY + BH / 2})`}><Box /></g><path className="fig-ring" d="M84 22a24 18 0 0 0-14-14" /><path className="fig-ring" d="M70 8l1 5 4-2" /></>
    case 'shake':
      return <><Box x={BX - 8} c="fig-ghost" /><Box x={BX + 8} c="fig-ghost" /><Box /></>
    case 'fly': {
      const across = f.side === 'left' || f.side === 'right'
      const far = f.side === 'left' || f.side === 'top' ? -1 : 1
      // A trail from the edge it comes from (or goes to) up to the box.
      const trail = across
        ? <rect className="fig-trail" x={far < 0 ? 8 : BX} y={BY} width={far < 0 ? BX + BW - 8 : 112 - BX} height={BH} rx={3} />
        : <rect className="fig-trail" x={BX} y={far < 0 ? 2 : BY} width={BW} height={far < 0 ? BY + BH - 2 : 60 - BY} rx={3} />
      if (!f.exit) return <>{trail}<Box /></>
      const dx = across ? far * 34 : 0
      const dy = across ? 0 : far * 16
      return <>{gone}{trail}<Box x={BX + dx} y={BY + dy} c="fig-ghost" /></>
    }
    case 'wipe': {
      const across = f.side === 'left' || f.side === 'right'
      const first = f.side === 'left' || f.side === 'top'
      const shown = across ? { x: first ? BX : BX + BW / 2, y: BY, w: BW / 2, h: BH } : { x: BX, y: first ? BY : BY + BH / 2, w: BW, h: BH / 2 }
      const edge = across ? `M${BX + BW / 2} ${BY - 4}v${BH + 8}` : `M${BX - 4} ${BY + BH / 2}h${BW + 8}`
      return <><Box c={f.exit ? 'fig-gone' : 'fig-ghost'} /><rect className={f.exit ? 'fig-ghost' : 'fig-box'} x={shown.x} y={shown.y} width={shown.w} height={shown.h} rx={2} /><path className="fig-ring" d={edge} /></>
    }
  }
}

function moduleDrawing(id: string): React.JSX.Element {
  if (id === 'reveal') return <><Box x={30} y={12} w={60} h={36} c="fig-box" /><rect className="fig-accent" x={36} y={30} width={36} height={9} rx={2} /></>
  if (id === 'focus' || id === 'unfocus') {
    const side = id === 'focus' ? 'fig-ghost' : 'fig-box'
    return <><Box x={18} y={16} w={24} h={30} c={side} /><Box x={48} y={12} w={24} h={38} /><Box x={78} y={16} w={24} h={30} c={side} /></>
  }
  return <><Box x={34} y={16} w={30} h={30} /><rect className="fig-accent" x={58} y={12} width={16} height={16} rx={3} /></>
}

function Picture({ b, deck }: { b: Block; deck: Pick<Deck, 'clips' | 'moduleDefs'> }): React.JSX.Element {
  const def = b.kind === 'effect' ? effectDef(deck as Deck, b.id) : null
  return (
    <svg className="anim-fig" viewBox="0 0 120 62" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      {b.kind === 'module' ? moduleDrawing(b.id) : def ? effectDrawing(figureOf(def)) : <Box />}
    </svg>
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
                    <Picture b={b} deck={deck} />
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
