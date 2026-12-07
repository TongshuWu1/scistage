import { useCallback, useEffect, useRef, useState } from 'react'
import { Flag, MoreHorizontal, X } from 'lucide-react'
import { timeAgo } from '@core/library'
import { groupByDay, versionLabel, type VersionEntry, type VersionList, type VersionRow } from '@core/versions'
import { Button, Checkbox, ContextMenu, Field, Icon, IconButton, Segmented, type MenuItem } from '../ui'
import { NameDialog } from './NameDialog'

const dayName = (iso: string): string => {
  const d = new Date(iso)
  const today = new Date()
  const days = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86_400_000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return d.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', ...(d.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) })
}
const timeOf = (iso: string): string => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
/** "V3 from Dec 5" for banners and messages. */
export const versionName = (v: VersionEntry): string => `${v.kind === 'manual' ? `V${v.n}` : 'an automatic version'} from ${new Date(v.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
/** What a version row says under its number. */
const describe = (v: VersionEntry): string => v.description || (v.restoredFrom ? `Restored from V${v.restoredFrom}` : v.kind === 'auto' ? autoReason(v.reason) : '')
const autoReason = (reason?: string): string =>
  reason === 'opened' ? 'When it was opened' : reason === 'editing' ? 'While editing' : reason === 'recovered' ? 'Found in the folder' : reason ? reason[0]!.toUpperCase() + reason.slice(1) : ''

type Filter = 'all' | 'versions' | 'milestones'

/**
 * The Versions panel (spec T5): every saved version by day, with preview, restore and milestones.
 * It sits over the Properties panel on the right. `tick` changes whenever the list may have changed.
 */
export function VersionsPanel(props: {
  tick: unknown
  readOnly: boolean
  /** The version being previewed, if any: its row is marked. */
  previewing: string | null
  onClose: () => void
  onPreview: (file: string) => void
  onRestore: (v: VersionEntry) => void
  onSaveAsNew: (file: string) => void
  onBack: () => void
}): React.JSX.Element {
  const [list, setList] = useState<VersionList | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const [ask, setAsk] = useState<{ kind: 'description' | 'milestone'; v: VersionRow } | null>(null)
  const refresh = useCallback(() => void window.scistage.versions().then(setList), [])
  useEffect(() => {
    refresh()
    return window.scistage.onVersionsChanged(refresh)
  }, [refresh, props.tick])

  const rowMenu = (v: VersionRow, x: number, y: number): void =>
    setMenu({
      x,
      y,
      items: [
        { label: 'Preview', onClick: () => props.onPreview(v.file) },
        { label: 'Restore this version', disabled: props.readOnly, onClick: () => props.onRestore(v) },
        // Only numbered versions can be milestones; an automatic one is restored first.
        ...(v.kind === 'manual' ? [{ label: v.milestone ? 'Edit milestone' : 'Mark as milestone', separatorBefore: true, disabled: props.readOnly, onClick: () => setAsk({ kind: 'milestone', v }) }] : []),
        ...(v.milestone ? [{ label: 'Remove milestone', disabled: props.readOnly, onClick: () => void window.scistage.editVersion(v.file, { milestone: null }) }] : []),
        { label: 'Edit description', separatorBefore: v.kind !== 'manual', disabled: props.readOnly, onClick: () => setAsk({ kind: 'description', v }) },
        { label: 'Save as new presentation…', separatorBefore: true, onClick: () => props.onSaveAsNew(v.file) }
      ]
    })

  const shown = (list?.versions ?? []).filter((v) => (filter === 'all' ? true : filter === 'versions' ? v.kind === 'manual' : !!v.milestone))
  return (
    <aside className="versions" aria-label="Versions">
      <div className="versions-head">
        <span className="pane-title">Versions</span>
        <IconButton label="Close" icon={<Icon of={X} />} onClick={props.onClose} />
      </div>
      <Segmented
        label="Show"
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'all', label: 'All' },
          { value: 'versions', label: 'Versions' },
          { value: 'milestones', label: 'Milestones' }
        ]}
      />
      <div className="versions-list">
        <button type="button" className={'version-row current' + (props.previewing ? '' : ' on')} data-version="current" onClick={props.onBack}>
          <span className="version-text">
            <span className="version-n">Current</span>
            <span className="version-desc">{list ? `Edited ${timeAgo(list.currentAt, new Date())}${list.latest && !list.edited ? ` · same as V${list.latest}` : ''}` : ''}</span>
          </span>
        </button>
        {list && shown.length === 0 && (
          <p className="versions-empty">
            {filter === 'milestones' ? 'No milestones yet. Mark a version you want to keep track of, such as “Sent to advisor”.' : 'No versions yet. Press Ctrl+S to save one. Your work is saved by itself either way.'}
          </p>
        )}
        {groupByDay(shown, dayName).map((g) => (
          <section key={g.day} aria-label={g.day}>
            <h3>{g.day}</h3>
            {g.versions.map((v) => (
              <div
                key={v.file}
                className={'version-row ' + v.kind + (props.previewing === v.file ? ' on' : '')}
                data-version={v.kind === 'manual' ? `V${v.n}` : 'auto'}
                role="button"
                tabIndex={0}
                title="Preview"
                onClick={() => props.onPreview(v.file)}
                onKeyDown={(e) => e.target === e.currentTarget && e.key === 'Enter' && props.onPreview(v.file)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  rowMenu(v, e.clientX, e.clientY)
                }}
              >
                <span className="version-thumb">{v.thumb && <img src={v.thumb} alt="" draggable={false} />}</span>
                <span className="version-text">
                  <span className="version-n">
                    {versionLabel(v)}
                    {v.milestone && (
                      <span className="version-flag" title="Milestone">
                        <Icon of={Flag} size={12} />
                        {v.milestone.name}
                      </span>
                    )}
                  </span>
                  <span className={'version-desc' + (describe(v) ? '' : ' none')}>{describe(v) || 'No description'}</span>
                  <span className="version-time">{timeOf(v.at)}</span>
                </span>
                <span className="version-more" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                  <IconButton
                    label="More"
                    icon={<Icon of={MoreHorizontal} />}
                    onClick={(e) => {
                      const r = e.currentTarget.getBoundingClientRect()
                      rowMenu(v, r.left, r.bottom + 2)
                    }}
                  />
                </span>
              </div>
            ))}
          </section>
        ))}
      </div>

      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
      {ask?.kind === 'description' && (
        <NameDialog
          title={`Description of ${versionLabel(ask.v)}`}
          label="Description"
          placeholder="What changed? (optional)"
          initial={ask.v.description}
          action="Save"
          allowEmpty
          onClose={() => setAsk(null)}
          onSubmit={(description) => {
            void window.scistage.editVersion(ask.v.file, { description })
            setAsk(null)
          }}
        />
      )}
      {ask?.kind === 'milestone' && (
        <NameDialog
          title={ask.v.milestone ? 'Edit milestone' : 'Mark as milestone'}
          label="Milestone name"
          placeholder="Such as: Sent to advisor"
          initial={ask.v.milestone?.name ?? ''}
          action="Save"
          onClose={() => setAsk(null)}
          onSubmit={(name) => {
            void window.scistage.editVersion(ask.v.file, { milestone: { name } })
            setAsk(null)
          }}
        />
      )}
    </aside>
  )
}

/**
 * The small box under the status chip after Ctrl+S: "Saved as V7", with room for a description
 * and a milestone. It never blocks: Enter, Escape or a click elsewhere closes it and keeps what was typed.
 */
export function SavedVersion({ n, file, onClose }: { n: number; file: string; onClose: () => void }): React.JSX.Element {
  const [description, setDescription] = useState('')
  const [milestone, setMilestone] = useState(false)
  const [name, setName] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const latest = useRef({ description, milestone, name })
  latest.current = { description, milestone, name }
  const done = useRef(false)
  const finish = useCallback((): void => {
    if (done.current) return
    done.current = true
    const l = latest.current
    const change = { ...(l.description.trim() ? { description: l.description } : {}), ...(l.milestone && l.name.trim() ? { milestone: { name: l.name } } : {}) }
    if (Object.keys(change).length > 0) void window.scistage.editVersion(file, change)
    onClose()
  }, [file, onClose])
  useEffect(() => {
    const onDown = (e: PointerEvent): void => {
      if (e.target instanceof Node && !box.current?.contains(e.target)) finish()
    }
    window.addEventListener('pointerdown', onDown, true)
    return () => window.removeEventListener('pointerdown', onDown, true)
  }, [finish])
  return (
    <div
      ref={box}
      className="saved-version"
      role="dialog"
      aria-label={`Saved as V${n}`}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter' || e.key === 'Escape') finish()
      }}
    >
      <div className="saved-version-title">Saved as V{n}</div>
      <Field aria-label="Description" autoFocus placeholder="What changed? (optional)" value={description} maxLength={500} spellCheck={false} onChange={(e) => setDescription(e.target.value)} />
      <Checkbox checked={milestone} onChange={setMilestone}>
        Mark as milestone
      </Checkbox>
      {milestone && <Field aria-label="Milestone name" autoFocus placeholder="Such as: Sent to advisor" value={name} maxLength={80} spellCheck={false} onChange={(e) => setName(e.target.value)} />}
      <div className="saved-version-actions">
        <Button variant="primary" onClick={finish}>
          Done
        </Button>
      </div>
    </div>
  )
}
