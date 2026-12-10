import { useEffect, useRef, useState } from 'react'
import { ChevronRight, Eye, EyeOff, Lock, LockOpen, type LucideIcon } from 'lucide-react'
import { toPlain } from '@core/richtext'
import type { Component } from '@core/schema'
import { groupPath } from '@core/groups'
import { isOriginalCode } from '@core/html'
import { Icon } from '../ui'
import './objects-list.css'

/**
 * The objects of one slide as a list, front-most first: the way to reach what is buried under other
 * objects, inside groups, or hidden while editing.
 *
 * It knows nothing about where it sits or how the deck is changed. It is given the slide's objects and
 * the selection, and reports what the user did. `groupId` in the callbacks is the group an object is in,
 * or null for an object directly on the slide.
 */
export interface ObjectsListProps {
  /** The slide's objects in stacking order, back first (as stored). */
  items: Component[]
  selectedIds: string[]
  /** The group whose children the selection is in, or null when it is on the slide itself. */
  enteredGroupId: string | null
  /** Nothing can be changed (an old version is being looked at). Selecting still works. */
  disabled?: boolean
  /** What an object is called when it has no name of its own, and its icon. */
  kindOf: (c: Component) => { label: string; icon: LucideIcon }
  onSelect: (ids: string[], groupId: string | null) => void
  /** An empty name means "no name": the kind is shown again. */
  onRename: (id: string, name: string, groupId: string | null) => void
  onFlag: (flag: 'locked' | 'hidden', id: string, on: boolean, groupId: string | null) => void
  /** Move one object among its siblings. `toIndex` counts from the back among the others, 0 = right at the back. */
  onReorder: (id: string, toIndex: number, groupId: string | null) => void
  /** Delete was pressed: remove the selection (the app leaves locked objects alone). */
  onDelete: () => void
  /** Esc: hand the keyboard back to the slide. */
  onLeave: () => void
  /** The clicks an object of the slide appears, changes and leaves on, for its small badge. */
  badgeOf?: (id: string) => { appears: number; later: number | null; title: string } | null
}

interface RowInfo {
  c: Component
  parent: string | null
  depth: number
}

/** The first words of a text box or of the text in a shape, for telling rows apart. */
export const wordsOf = (c: Component): string => (c.type === 'text' || c.type === 'shape' ? toPlain(c.props.content).replace(/\s+/g, ' ').trim().slice(0, 60) : c.type === 'latex' ? c.props.latex.replace(/\s+/g, ' ').trim().slice(0, 60) : '')

/**
 * An object in a sentence, by the same words as its row here (audit F1): its name, else its kind and first words
 * (Text “Author Name · Institution”), else its kind. Never its id.
 */
export function objectName(c: Component, kind: string): string {
  if (c.name) return c.name
  const words = wordsOf(c)
  return words ? `${kind} “${words.length > 28 ? words.slice(0, 27).trimEnd() + '…' : words}”` : kind
}

export function ObjectsList(props: ObjectsListProps): React.JSX.Element {
  const { items, selectedIds, enteredGroupId, disabled = false, kindOf } = props
  /** Groups are folded until opened. The group being worked in is always open. */
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [renaming, setRenaming] = useState<{ id: string; parent: string | null; text: string } | null>(null)
  const [drag, setDrag] = useState<{ id: string; parent: string | null } | null>(null)
  /** Where the dragged row would land: before this row of the list as shown, or after the last one of its siblings. */
  const [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null)
  const anchor = useRef<string | null>(null)
  const root = useRef<HTMLDivElement>(null)

  // Front-most first, as in PowerPoint's Selection Pane and in Figma. Groups unfold at any depth; the groups
  // around the one being worked in are always open.
  const onPath = new Set(groupPath({ components: items }, enteredGroupId).map((g) => g.id))
  const isOpen = (id: string): boolean => open.has(id) || onPath.has(id)
  const rows: RowInfo[] = []
  const add = (list: Component[], parent: string | null, depth: number): void => {
    for (const c of [...list].reverse()) {
      rows.push({ c, parent, depth })
      if (c.type === 'group' && isOpen(c.id)) add(c.children, c.id, depth + 1)
    }
  }
  add(items, null, 0)
  const isSelected = (r: RowInfo): boolean => r.parent === enteredGroupId && selectedIds.includes(r.c.id)
  const siblings = (parent: string | null): RowInfo[] => rows.filter((r) => r.parent === parent)

  // Selecting on the slide shows the row here.
  const selectionKey = `${enteredGroupId ?? ''}:${selectedIds.join(',')}`
  useEffect(() => {
    root.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [selectionKey])

  const click = (e: React.MouseEvent, r: RowInfo): void => {
    const same = r.parent === enteredGroupId
    if ((e.ctrlKey || e.metaKey) && same) {
      props.onSelect(selectedIds.includes(r.c.id) ? selectedIds.filter((id) => id !== r.c.id) : [...selectedIds, r.c.id], r.parent)
    } else if (e.shiftKey && same && anchor.current) {
      const list = siblings(r.parent).map((x) => x.c.id)
      const a = list.indexOf(anchor.current)
      const b = list.indexOf(r.c.id)
      props.onSelect(a < 0 ? [r.c.id] : list.slice(Math.min(a, b), Math.max(a, b) + 1), r.parent)
      return
    } else props.onSelect([r.c.id], r.parent)
    anchor.current = r.c.id
  }

  const commitName = (): void => {
    if (!renaming) return
    const text = renaming.text.replace(/\s+/g, ' ').trim().slice(0, 80)
    const row = rows.find((r) => r.c.id === renaming.id)
    setRenaming(null)
    if (row && text !== (row.c.name ?? '')) props.onRename(renaming.id, text, renaming.parent)
    root.current?.focus()
  }
  const startRename = (r: RowInfo): void => {
    if (!disabled) setRenaming({ id: r.c.id, parent: r.parent, text: r.c.name ?? '' })
  }

  const keyDown = (e: React.KeyboardEvent): void => {
    if (renaming) return
    const current = rows.findIndex(isSelected)
    const stop = (): void => {
      e.preventDefault()
      e.stopPropagation()
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      stop()
      const next = rows[current < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, current + (e.key === 'ArrowDown' ? 1 : -1)))]
      if (next) {
        props.onSelect([next.c.id], next.parent)
        anchor.current = next.c.id
      }
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const r = rows[current]
      if (r?.c.type === 'group') {
        stop()
        setOpen((o) => {
          const n = new Set(o)
          if (e.key === 'ArrowRight') n.add(r.c.id)
          else n.delete(r.c.id)
          return n
        })
      } else stop()
    } else if (e.key === 'F2') {
      stop()
      if (rows[current]) startRename(rows[current])
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      stop()
      if (!disabled) props.onDelete()
    } else if (e.key === 'Escape') {
      stop()
      props.onLeave()
    }
  }

  const finishDrag = (): void => {
    const d = drag
    const at = drop
    setDrag(null)
    setDrop(null)
    if (!d || !at || at.id === d.id) return
    // Among the siblings as shown (front first), without the dragged row: before or after the row pointed at.
    const shown = siblings(d.parent).map((r) => r.c.id).filter((id) => id !== d.id)
    const i = shown.indexOf(at.id)
    if (i < 0) return
    const place = i + (at.after ? 1 : 0)
    // The list shows the front first; the stacking order counts from the back.
    props.onReorder(d.id, shown.length - place, d.parent)
  }

  if (rows.length === 0) return <div className="objects-list empty">This slide has no objects yet.</div>

  return (
    <div className="objects-list" role="tree" aria-label="Objects on this slide" aria-multiselectable="true" tabIndex={0} ref={root} onKeyDown={keyDown}>
      {rows.map((r) => {
        const { c } = r
        const kind = kindOf(c)
        const words = wordsOf(c)
        const selected = isSelected(r)
        const isGroup = c.type === 'group'
        const unfolded = isGroup && isOpen(c.id)
        const editing = renaming?.id === c.id
        const badge = r.parent === null ? (props.badgeOf?.(c.id) ?? null) : null
        return (
          <div
            key={`${r.parent ?? ''}/${c.id}`}
            role="treeitem"
            aria-selected={selected}
            aria-level={r.depth + 1}
            aria-expanded={isGroup ? unfolded : undefined}
            data-object={c.id}
            className={'object-row' + (isOriginalCode(c) ? ' has-code' : '') + (selected ? ' selected' : '') + (c.hidden ? ' is-hidden' : '') + (c.locked ? ' is-locked' : '') + (drop?.id === c.id ? (drop.after ? ' drop-after' : ' drop-before') : '') + (drag?.id === c.id ? ' dragging' : '')}
            style={{ paddingLeft: 6 + r.depth * 16 }}
            draggable={!disabled && !editing}
            onClick={(e) => click(e, r)}
            onDoubleClick={(e) => {
              e.stopPropagation()
              startRename(r)
            }}
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData('text/plain', c.id)
              setDrag({ id: c.id, parent: r.parent })
            }}
            onDragOver={(e) => {
              // Rows can only be moved among their own siblings: into and out of groups waits for a later version.
              if (!drag || drag.parent !== r.parent) return
              e.preventDefault()
              e.dataTransfer.dropEffect = 'move'
              const b = e.currentTarget.getBoundingClientRect()
              const after = e.clientY > b.top + b.height / 2
              if (drop?.id !== c.id || drop.after !== after) setDrop({ id: c.id, after })
            }}
            onDrop={(e) => {
              e.preventDefault()
              finishDrag()
            }}
            onDragEnd={() => {
              setDrag(null)
              setDrop(null)
            }}
          >
            {isGroup ? (
              <button
                type="button"
                className={'object-chevron' + (unfolded ? ' open' : '')}
                aria-label={unfolded ? 'Fold the group' : 'Unfold the group'}
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation()
                  setOpen((o) => {
                    const n = new Set(o)
                    if (n.has(c.id)) n.delete(c.id)
                    else n.add(c.id)
                    return n
                  })
                }}
              >
                <Icon of={ChevronRight} size={14} />
              </button>
            ) : (
              <span className="object-chevron" />
            )}
            <span className="object-icon">
              <Icon of={kind.icon} size={15} />
            </span>
            {editing ? (
              <input
                className="object-name-input"
                aria-label="Object name"
                autoFocus
                maxLength={80}
                placeholder={kind.label}
                value={renaming.text}
                onChange={(e) => setRenaming({ ...renaming, text: e.target.value })}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                onBlur={commitName}
                onKeyDown={(e) => {
                  e.stopPropagation()
                  if (e.key === 'Enter') commitName()
                  else if (e.key === 'Escape') {
                    setRenaming(null)
                    root.current?.focus()
                  }
                }}
              />
            ) : (
              <span className="object-name" title={c.name ?? (words || kind.label)}>
                {c.name ?? kind.label}
                {words && !c.name && <span className="object-words"> {words}</span>}
              </span>
            )}
            {isOriginalCode(c) && (
              <span className="object-code" title="Drawn by the deck's own code. SciStage keeps it as imported; the slide show runs the code.">
                Original code
              </span>
            )}
            {badge && (
              <span className="object-step" title={badge.title}>
                {badge.appears > 0 ? badge.appears : ''}
                {badge.later !== null ? `→${badge.later}` : ''}
              </span>
            )}
            <button
              type="button"
              className={'object-flag' + (c.hidden ? ' on' : '')}
              title={c.hidden ? 'Hidden while editing. Click to show' : 'Hide while editing'}
              aria-label={c.hidden ? 'Show' : 'Hide while editing'}
              aria-pressed={c.hidden}
              tabIndex={-1}
              disabled={disabled}
              onClick={(e) => {
                e.stopPropagation()
                props.onFlag('hidden', c.id, !c.hidden, r.parent)
              }}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              <Icon of={c.hidden ? EyeOff : Eye} size={14} />
            </button>
            <button
              type="button"
              className={'object-flag' + (c.locked ? ' on' : '')}
              title={c.locked ? 'Locked. Click to unlock' : 'Lock'}
              aria-label={c.locked ? 'Unlock' : 'Lock'}
              aria-pressed={c.locked}
              tabIndex={-1}
              disabled={disabled}
              onClick={(e) => {
                e.stopPropagation()
                props.onFlag('locked', c.id, !c.locked, r.parent)
              }}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              <Icon of={c.locked ? Lock : LockOpen} size={14} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
