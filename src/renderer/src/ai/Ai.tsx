import { useCallback, useEffect, useRef, useState } from 'react'
import { Activity, Bot, Check, Copy, Folder, Square, Undo2, X } from 'lucide-react'
import { commit, undo, type History } from '@core/history'
import { serializeDeck, type Deck } from '@core/schema'
import { sanitizeSvg, type Removed } from '@core/skin'
import { measureMedia } from '../mediaTools'
import { batchLabel, changedObjects, runBatch, touchedSlides, type BatchCommand } from '../../../mcp/batch'
import type { McpInfo, McpState } from '../../../mcp/protocol'
import { consentRefusal, waitText } from '../../../mcp/consent'
import { Button, Chip, ContextMenu, Dialog, Icon, Toggle, type MenuItem } from '../ui'
import { activeEditor } from '../components/RichEditor'
import './ai.css'

/**
 * The editor's side of the AI connection (spec M1, section 4): answers requests from the main process,
 * runs Claude's batches as one undo step each, and shows the status chip, the activity list and the
 * Connect dialog. The pipe itself lives in the main process (src/main/mcp.ts).
 */

/** What the editor tells this module on every render. */
export interface AiHost {
  view: 'home' | 'editor'
  folder: string | null
  readOnly: boolean
  /** "Viewing V3. Restore it to edit.", or null when not looking at an old version. */
  viewingMessage: string | null
  histRef: React.RefObject<History>
  setHist: (h: History) => void
  slideIndex: number
  selectedIds: string[]
  groupId: string | null
  /** A text box is open, or something is being dragged on the slide. */
  busy: boolean
  /** A slide show is running: Claude's questions to the person wait (spec M2). */
  presenting: boolean
  goTo: (slideIndex: number, select: string[]) => void
  /** A short note at the bottom of the window. */
  notify: (text: string) => void
}

export interface ActivityEntry {
  key: number
  time: Date
  label: string
  /** Slide numbers, from 1. */
  slides: number[]
  /** The deck right after the batch: "Undo this" works while this is still what is showing. */
  after: Deck
  owner: number | null
}

/** Writes wait this long for the user to finish typing or dragging, then give up (spec M1, section 3). */
const BUSY_WAIT_MS = 2000
const FOLLOW_KEY = 'scistage.aiFollow'
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** Mark objects Claude just changed with a short accent outline. Done on the DOM, after React has drawn them. */
function flash(ids: string[]): void {
  setTimeout(() => {
    for (const id of ids) {
      const el = document.querySelector<HTMLElement>(`.canvas-stage [data-id="${CSS.escape(id)}"]`)
      if (!el) continue
      el.classList.remove('ai-flash')
      void el.offsetWidth
      el.classList.add('ai-flash')
      setTimeout(() => el.classList.remove('ai-flash'), 1300)
    }
  }, 60)
}

export function useAi(host: AiHost) {
  const hostRef = useRef(host)
  hostRef.current = host
  const [state, setState] = useState<McpState | null>(null)
  const [activity, setActivity] = useState<ActivityEntry[]>([])
  /** "Claude is editing slide 4", for a moment after a batch. */
  const [editing, setEditing] = useState<number | null>(null)
  const [follow, setFollowState] = useState(() => localStorage.getItem(FOLLOW_KEY) !== 'off')
  const followRef = useRef(follow)
  followRef.current = follow
  const setFollow = (on: boolean): void => {
    localStorage.setItem(FOLLOW_KEY, on ? 'on' : 'off')
    setFollowState(on)
  }
  /** The deck from before Claude's first change since it connected, for "Undo everything since Claude connected". */
  const mark = useRef<{ deck: Deck; owner: number | null } | null>(null)
  const editTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const nextKey = useRef(1)
  /** "Claude wants to use a picture from your PC" (spec M2, 1.2), while it waits for the person. */
  const [consent, setConsent] = useState<{ name: string; folder: string; total: number; deadline: number; answer: (a: 'once' | 'always' | 'no') => void } | null>(null)
  const consentOpen = useRef(false)

  useEffect(() => {
    void window.scistage.mcpInfo().then(setState)
    return window.scistage.onMcpState((s) => {
      setState((old) => {
        // A new connection starts a new "since Claude connected".
        if ((old?.clients ?? 0) === 0 && s.clients > 0) mark.current = null
        return s
      })
    })
  }, [])

  const run = useCallback(async (args: { label?: unknown; commands?: unknown }): Promise<unknown> => {
    // Never fight the user: wait while they type or drag, then give up.
    const start = Date.now()
    while (hostRef.current.busy || activeEditor()) {
      if (Date.now() - start > BUSY_WAIT_MS) return { ok: false, error: 'The user is editing right now, try again in a moment.' }
      await sleep(100)
    }
    const h = hostRef.current
    if (h.view !== 'editor') return { ok: false, error: 'No presentation is open in SciStage.' }
    if (h.viewingMessage) return { ok: false, error: `${h.viewingMessage} (The user is looking at an old version; ask them to go back to the current one.)` }
    if (h.readOnly) return { ok: false, error: 'This presentation is read-only here, so changes could not be saved. Ask the user to save a copy first (File > Save a Copy).' }
    const before = h.histRef.current
    const r = runBatch(before.present, (args.commands ?? []) as BatchCommand[])
    if (!r.ok) return { ok: false, error: `Nothing was changed. Command ${r.index} failed: ${r.error}` }
    const touched = touchedSlides(before.present, r.deck)
    // A batch that changed nothing (moving by 0, say) is not worth an undo step.
    if (r.deck === before.present) return { ok: true, deckJson: serializeDeck(r.deck), results: r.results, touched }
    if (!mark.current || mark.current.owner !== before.owner) mark.current = { deck: before.present, owner: before.owner }
    const label = batchLabel(args.label)
    const next = commit(before, r.deck, null, Date.now(), label)
    h.histRef.current = next
    h.setHist(next)
    const numbers = touched.map((id) => r.deck.slides.findIndex((s) => s.id === id) + 1)
    setActivity((a) => [{ key: nextKey.current++, time: new Date(), label, slides: numbers, after: r.deck, owner: before.owner }, ...a].slice(0, 100))
    // The view follows Claude to the slide it changed, unless the user turned that off.
    // A change to the whole presentation (its title, the theme) touches no slide in particular.
    const first = numbers.length > 0 ? numbers[0]! - 1 : h.slideIndex
    if (followRef.current && first !== h.slideIndex) h.goTo(first, [])
    if (touched.length > 0 && (followRef.current || first === h.slideIndex)) flash(changedObjects(before.present, r.deck, touched[0]!))
    // 0: the presentation as a whole.
    setEditing(numbers.length > 0 ? first + 1 : 0)
    if (editTimer.current) clearTimeout(editTimer.current)
    editTimer.current = setTimeout(() => setEditing(null), 1800)
    return { ok: true, deckJson: serializeDeck(r.deck), results: r.results, touched }
  }, [])

  useEffect(
    () =>
      window.scistage.onMcpRequest((rid, kind, args) => {
        const h = hostRef.current
        const reply = (v: unknown): void => window.scistage.mcpReply(rid, v)
        if (kind === 'snapshot') {
          if (h.view !== 'editor' || !h.folder) return reply({ open: false })
          return reply({
            open: true,
            folder: h.folder,
            deckJson: serializeDeck(h.histRef.current.present),
            slideIndex: h.slideIndex,
            selectedIds: h.selectedIds,
            groupId: h.groupId,
            readOnly: h.readOnly,
            viewing: h.viewingMessage,
            presenting: h.presenting
          })
        }
        if (kind === 'measure') {
          const a = (args ?? {}) as { kind?: unknown; src?: unknown }
          if (typeof a.src !== 'string') return reply(null)
          return void measureMedia(a.kind === 'video' ? 'video' : 'image', a.src).then(reply)
        }
        if (kind === 'sanitizeSvg') {
          const removed: Removed = {}
          const svg = sanitizeSvg(String((args as { svg?: unknown } | null)?.svg ?? ''), removed)
          return reply({ svg, removed })
        }
        if (kind === 'consent') {
          const a = (args ?? {}) as { name?: unknown; folder?: unknown; ms?: unknown }
          const refused = consentRefusal({ presenting: h.presenting, asking: consentOpen.current })
          if (refused) return reply(refused)
          consentOpen.current = true
          let done = false
          const finish = (v: string): void => {
            if (done) return
            done = true
            clearTimeout(timer)
            consentOpen.current = false
            setConsent(null)
            reply(v)
          }
          const total = typeof a.ms === 'number' ? a.ms : 50_000
          const name = String(a.name ?? '')
          const timer = setTimeout(() => {
            finish('timeout')
            hostRef.current.notify(`Claude stopped waiting for ${name}. Ask again in Claude.`)
          }, total)
          setConsent({ name, folder: String(a.folder ?? ''), total, deadline: Date.now() + total, answer: finish })
          return
        }
        if (kind === 'run') return void run((args ?? {}) as { label?: unknown; commands?: unknown }).then(reply)
        if (kind === 'select') {
          const a = (args ?? {}) as { slideId?: unknown; ids?: unknown }
          if (h.view !== 'editor') return reply({ ok: false, error: 'No presentation is open in SciStage.' })
          if (h.busy || activeEditor()) return reply({ ok: false, error: 'The user is editing right now, try again in a moment.' })
          const deck = h.histRef.current.present
          const i = deck.slides.findIndex((s) => s.id === a.slideId)
          if (i < 0) return reply({ ok: false, error: `There is no slide with the id "${String(a.slideId)}".` })
          const ids = Array.isArray(a.ids) ? a.ids.filter((x): x is string => typeof x === 'string') : []
          const missing = ids.filter((id) => !deck.slides[i]!.components.some((c) => c.id === id))
          if (missing.length > 0) return reply({ ok: false, error: `No object with the id ${missing.map((m) => `"${m}"`).join(', ')} on that slide (only objects directly on the slide can be selected).` })
          h.goTo(i, ids)
          flash(ids)
          return reply({ ok: true })
        }
        reply(null)
      }),
    [run]
  )

  const h = host
  const latest = activity[0]
  const canUndoLatest = !!latest && h.histRef.current.present === latest.after
  const undoLatest = (): void => {
    if (!canUndoLatest) return
    const next = undo(h.histRef.current)
    h.histRef.current = next
    h.setHist(next)
  }
  const canUndoAll = !!mark.current && mark.current.owner === h.histRef.current.owner && mark.current.deck !== h.histRef.current.present
  /**
   * How many of the user's own changes "Undo everything" would also take back: the undo steps since Claude's first
   * change that are not Claude's. null when that cannot be counted (the history no longer reaches back that far).
   */
  const ownChanges = (): number | null => {
    const m = mark.current
    if (!m) return 0
    const hist = h.histRef.current
    const at = hist.past.lastIndexOf(m.deck)
    if (at < 0) return null
    return hist.pastLabels.slice(at).filter((l) => !(l ?? '').startsWith('Claude: ')).length
  }
  /** One step back to the deck from before Claude's first change, itself one undo step. */
  const undoAll = (): void => {
    const m = mark.current
    if (!m || !canUndoAll) return
    const next = commit(h.histRef.current, m.deck, null, Date.now(), 'Undo everything since Claude connected')
    h.histRef.current = next
    h.setHist(next)
  }
  return { consent, state, setState, activity: activity.filter((e) => e.owner === h.histRef.current.owner), editing, follow, setFollow, canUndoLatest, undoLatest, canUndoAll, undoAll, ownChanges }
}

export type Ai = ReturnType<typeof useAi>

// ---------------------------------------------------------------- "Claude wants to use a picture from your PC"

/** How long Claude still waits; counts down in the last 10 seconds. */
function WaitLine({ total, deadline }: { total: number; deadline: number }): React.JSX.Element {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [])
  return (
    <p className="ai-wait" aria-live={deadline - now <= 10_000 ? 'polite' : 'off'}>
      {waitText(total, deadline - now)}
    </p>
  )
}

/** Asked when Claude names a file in a folder the person has not allowed yet (spec M2, 1.2). Closing it is a no. */
export function AiConsentDialog({ ai }: { ai: Ai }): React.JSX.Element | null {
  const c = ai.consent
  if (!c) return null
  return (
    <Dialog
      title="Claude wants to use a picture from your PC"
      onClose={() => c.answer('no')}
      actions={
        <>
          <Button variant="primary" onClick={() => c.answer('once')}>
            Allow this time
          </Button>
          <Button variant="outline" onClick={() => c.answer('always')}>
            Always allow this folder
          </Button>
          <Button onClick={() => c.answer('no')}>Don’t allow</Button>
        </>
      }
    >
      <div className="ai-consent">
        <p className="ai-file">{c.name}</p>
        <p className="ai-folder">
          <Icon of={Folder} size={14} />
          <span>in {c.folder}</span>
        </p>
        <p className="ai-hint">SciStage copies the file into this presentation. Claude cannot see other files in the folder unless you choose “Always allow this folder”.</p>
        <WaitLine total={c.total} deadline={c.deadline} />
      </div>
    </Dialog>
  )
}

// ---------------------------------------------------------------- the chip in the title bar

export function AiChip({ ai, onActivity, onSettings }: { ai: Ai; onActivity: () => void; onSettings: () => void }): React.JSX.Element | null {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const s = ai.state
  if (!s || !s.enabled) return null
  const connected = s.clients > 0
  const text = s.stopped ? 'AI stopped' : ai.editing !== null ? (ai.editing === 0 ? 'Claude is editing the presentation' : `Claude is editing slide ${ai.editing}`) : connected ? 'Claude connected' : s.listening ? 'AI access on' : 'AI access off'
  const items: MenuItem[] = [
    { label: 'AI activity…', icon: <Icon of={Activity} />, onClick: onActivity },
    { label: ai.follow ? 'Follow Claude’s edits: on' : 'Follow Claude’s edits: off', icon: ai.follow ? <Icon of={Check} /> : undefined, onClick: () => ai.setFollow(!ai.follow) },
    s.stopped
      ? { label: 'Reconnect', separatorBefore: true, onClick: () => void window.scistage.mcpReconnect().then(ai.setState) }
      : { label: 'Stop', icon: <Icon of={Square} />, danger: true, separatorBefore: true, onClick: () => void window.scistage.mcpStop().then(ai.setState) },
    { label: 'Connection settings…', onClick: onSettings }
  ]
  return (
    <span className="chip-anchor">
      <button
        type="button"
        className={'chip-button ai-chip' + (ai.editing !== null ? ' busy' : '') + (connected && !s.stopped ? ' live' : '')}
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setMenu(menu ? null : { x: r.left, y: r.bottom + 4 })
        }}
      >
        <Chip tone={s.stopped || s.error ? 'warning' : connected ? 'success' : 'info'} icon={<Icon of={Bot} size={14} />} title={s.error ?? undefined}>
          {text}
        </Chip>
      </button>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={items} onClose={() => setMenu(null)} />}
    </span>
  )
}

// ---------------------------------------------------------------- View > AI Activity

const timeOf = (d: Date): string => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })

export function AiActivityDialog({ ai, onClose }: { ai: Ai; onClose: () => void }): React.JSX.Element {
  /** Set while asking whether to go on: "Undo everything" would also take back the user's own edits. */
  const [confirm, setConfirm] = useState<number | null | false>(false)
  const body = useRef<HTMLDivElement>(null)
  // The safe button gets the first focus, so that Enter never undoes anything by accident. After the dialog's own
  // focus (a parent's effect runs after its children's), hence the timeout.
  useEffect(() => {
    const t = setTimeout(() => body.current?.closest('.ui-dialog')?.querySelector<HTMLElement>('[data-safe]')?.focus(), 0)
    return () => clearTimeout(t)
  }, [confirm])
  const undoAll = (): void => {
    const own = ai.ownChanges()
    if (own === 0) return ai.undoAll()
    setConfirm(own)
  }
  if (confirm !== false)
    return (
      <Dialog
        title="Undo everything since Claude connected?"
        onClose={() => setConfirm(false)}
        actions={
          <>
            <Button variant="danger" onClick={() => (ai.undoAll(), setConfirm(false))}>
              Undo everything
            </Button>
            <Button variant="primary" data-safe onClick={() => setConfirm(false)}>
              Cancel
            </Button>
          </>
        }
      >
        <div ref={body} className="ai-confirm">
          <p>
            {confirm === null
              ? 'This also takes back changes you made yourself since then.'
              : `This also takes back ${confirm === 1 ? '1 change' : `${confirm} changes`} you made yourself since then.`}
          </p>
          <p className="ai-hint">It is one step: Ctrl+Z brings everything back.</p>
        </div>
      </Dialog>
    )
  return (
    <Dialog
      title="AI activity"
      onClose={onClose}
      actions={
        <>
          <Button icon={<Icon of={Undo2} />} disabled={!ai.canUndoAll} onClick={undoAll} tooltip="Goes back to how the presentation was before Claude’s first change since it connected. This is one step: Ctrl+Z brings it all back.">
            Undo everything since Claude connected
          </Button>
          <Button variant="primary" data-safe onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      <div ref={body}>
      {ai.activity.length === 0 ? (
        <p className="ai-empty">Claude has not changed this presentation yet. Each change it makes shows here, and is one step you can undo with Ctrl+Z.</p>
      ) : (
        <ol className="ai-activity" aria-label="Changes made by Claude">
          {ai.activity.map((e, i) => (
            <li key={e.key}>
              <span className="ai-time">{timeOf(e.time)}</span>
              <span className="ai-label">{e.label.replace(/^Claude: /, '')}</span>
              <span className="ai-slides">{e.slides.length === 0 ? 'Presentation' : e.slides.length === 1 ? `Slide ${e.slides[0]}` : `Slides ${e.slides.join(', ')}`}</span>
              {i === 0 && (
                <Button variant="outline" size={28} disabled={!ai.canUndoLatest} onClick={ai.undoLatest} tooltip={ai.canUndoLatest ? 'Take back this change' : 'Something changed after this, so use Ctrl+Z instead'}>
                  Undo this
                </Button>
              )}
            </li>
          ))}
        </ol>
      )}
      </div>
    </Dialog>
  )
}

// ---------------------------------------------------------------- Help > Connect an AI App…

export function AiConnectDialog({ onClose, onState }: { onClose: () => void; onState: (s: McpState) => void }): React.JSX.Element {
  const [info, setInfo] = useState<McpInfo | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [folders, setFolders] = useState<string[]>([])
  const refresh = (): void => {
    void window.scistage.mcpInfo().then(setInfo)
    void window.scistage.mcpFolders().then(setFolders)
  }
  useEffect(refresh, [])
  const on = !!info?.enabled
  return (
    <Dialog
      title="Connect an AI app"
      onClose={onClose}
      actions={
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      }
    >
      <div className="ai-connect">
        <Toggle
          checked={on}
          disabled={!info}
          onChange={(v) =>
            void window.scistage.mcpSetEnabled(v).then((s) => {
              onState(s)
              refresh()
            })
          }
        >
          Allow AI apps on this PC to edit my presentations
        </Toggle>
        <p className="ai-what">
          Claude can read and change the presentation you have open, look at its slides, and start new presentations. It can copy a picture or video from your PC into the presentation only after you allow its folder. It cannot open other files, use the internet through SciStage, or run code. Every change is one step you can undo.
        </p>
        {info?.error && <p className="ai-error">{info.error}</p>}
        <section className={'ai-way' + (on ? '' : ' off')}>
          <h3>Claude Desktop</h3>
          <p>Installs the SciStage extension. Claude Desktop shows what it does and asks you to confirm.</p>
          <Button
            variant="outline"
            disabled={!on || !info?.bundle}
            onClick={() => void window.scistage.mcpOpenBundle().then((r) => setNote(r.ok ? 'Claude Desktop should now show the install screen.' : r.error))}
          >
            Add to Claude Desktop
          </Button>
        </section>
        <section className={'ai-way' + (on ? '' : ' off')}>
          <h3>Claude Code</h3>
          <p>Paste this line into a terminal once:</p>
          <div className="ai-command">
            <code>{info?.claudeCode ?? ''}</code>
            <Button
              variant="outline"
              size={28}
              icon={<Icon of={copied ? Check : Copy} />}
              disabled={!on}
              onClick={() =>
                void window.scistage.mcpCopyCommand().then(() => {
                  setCopied(true)
                  setTimeout(() => setCopied(false), 1500)
                })
              }
            >
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
        </section>
        <section className="ai-way">
          <h3>Folders Claude may always use</h3>
          {folders.length === 0 ? (
            <p className="ai-folders-empty">None yet. Claude asks the first time it needs a picture from a folder.</p>
          ) : (
            <ul className="ai-folders" aria-label="Folders Claude may always use">
              {folders.map((f) => (
                <li key={f}>
                  <Icon of={Folder} size={14} />
                  <span className="ai-folder-path" title={f}>
                    {f}
                  </span>
                  <Button variant="outline" size={28} icon={<Icon of={X} />} onClick={() => void window.scistage.mcpRemoveFolder(f).then(setFolders)}>
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
        {note && <p className="ai-note">{note}</p>}
        {!on && <p className="ai-hint">Turn on the switch above first. While it is off, no AI app can reach SciStage.</p>}
      </div>
    </Dialog>
  )
}
