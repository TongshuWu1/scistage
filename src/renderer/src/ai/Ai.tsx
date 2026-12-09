import { useCallback, useEffect, useRef, useState } from 'react'
import { Activity, Bot, Check, ChevronRight, Copy, Folder, GripVertical, Square, Undo2, X } from 'lucide-react'
import { commit, undo, type History } from '@core/history'
import { removedUses } from '@core/modules'
import { serializeDeck, type Deck } from '@core/schema'
import { sanitizeSvg, type Removed } from '@core/skin'
import { measureMedia } from '../mediaTools'
import { batchLabel, changedObjects, runBatch, touchedSlides, type BatchCommand } from '../../../mcp/batch'
import type { DesktopInfo, McpInfo, McpState } from '../../../mcp/protocol'
import { consentRefusal, waitText } from '../../../mcp/consent'
import { claudeUndo } from '../../../mcp/undo'
import { guardBatch, noteOwn, noteSeen, noteShown, type Seen } from '../../../mcp/seen'
import { trayChanges, trayToast, type TrayChanges } from '@core/tray'
import { Button, Chip, ContextMenu, Dialog, Icon, Toggle, type MenuItem } from '../ui'
import { activeEditor } from '../components/RichEditor'
import { isTextField } from '../app/shared'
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
  /** Write the open presentation to disk now (before Claude copies it). */
  flush: () => Promise<boolean>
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
  /** Claude's undo of an earlier change: shown, but nothing to take back ("Undo this" stays off). */
  undid?: true
  /** Claude made this presentation as a copy of another (duplicate_presentation): nothing to take back either. */
  copied?: true
}

/** Writes wait this long for the user to finish typing or dragging, then give up (spec M1, section 3). */
const BUSY_WAIT_MS = 2000
const EDITING_NOW = 'The user is editing right now, try again in a moment.'
/** Claude changes nothing while a slide show runs: with one screen the audience would watch it happen (W15.2). */
const SHOW_RUNNING = 'A slide show is running. Try again when it has ended.'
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
  /** The deck after each change Claude made in this connection, oldest first: what its `undo` tool may take back. */
  const mine = useRef<{ decks: Deck[]; owner: number | null }>({ decks: [], owner: null })
  /** What Claude has seen of the open presentation in this connection (mcp/seen.ts): it may change only that. */
  const seen = useRef<{ map: Seen; owner: number | null }>({ map: new Map(), owner: null })
  /** The seen map of the presentation now open; another presentation starts empty. */
  const seenOf = (owner: number | null): Seen => {
    if (seen.current.owner !== owner) seen.current = { map: new Map(), owner }
    return seen.current.map
  }
  const editTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const nextKey = useRef(1)
  /** "Claude wants to use a picture from your PC" (spec M2, 1.2), while it waits for the person. */
  const [consent, setConsent] = useState<{ name: string; folder: string; total: number; deadline: number; answer: (a: 'once' | 'always' | 'no') => void } | null>(null)
  const consentOpen = useRef(false)
  /**
   * Spec M4, R9: the deck when the window went to the tray, and the changes AI apps made since. A second mark beside
   * "since Claude connected", which it never touches. `titles` names every presentation that changed.
   */
  const tray = useRef<{ deck: Deck; owner: number | null; changes: TrayChanges; titles: string[] } | null>(null)
  /** Shown on return from the tray when something changed: "Claude made N changes while SciStage was in the tray". */
  const [trayReturn, setTrayReturn] = useState<{ count: number; deck: Deck; owner: number | null; titles: string[]; after: Deck } | null>(null)

  useEffect(() => {
    void window.scistage.mcpInfo().then(setState)
    return window.scistage.onMcpState((s) => {
      setState((old) => {
        // A new connection starts a new "since Claude connected".
        if ((old?.clients ?? 0) === 0 && s.clients > 0) {
          mark.current = null
          mine.current = { decks: [], owner: null }
          seen.current = { map: new Map(), owner: null }
        }
        return s
      })
    })
  }, [])

  useEffect(
    () =>
      window.scistage.onTray((e) => {
        const h = hostRef.current
        if (e === 'hidden') {
          tray.current = { deck: h.histRef.current.present, owner: h.histRef.current.owner, changes: trayChanges({ hidden: false, count: 0 }, { type: 'hide' }), titles: [] }
          setTrayReturn(null)
          return
        }
        const t = tray.current
        tray.current = null
        window.scistage.trayChanges(0)
        if (!t || t.changes.count === 0) return
        setTrayReturn({ count: t.changes.count, deck: t.deck, owner: t.owner, titles: t.titles, after: h.histRef.current.present })
      }),
    []
  )

  /**
   * Never fight the user. Why Claude's change cannot happen now, or null when it can: never during a slide show
   * (the audience would see it happen); while the person types or drags it waits a little, then gives up.
   * `swap`: for a tool that puts another presentation on screen, typing in any field counts (notes, the title,
   * a number in Properties), not only in a text box on the slide. Only while this window has the keyboard: a caret
   * left in the notes while the person is in their AI app is not typing.
   */
  const quiet = useCallback(async (swap = false): Promise<string | null> => {
    const typing = (): boolean => swap && hostRef.current.view === 'editor' && document.hasFocus() && isTextField(document.activeElement)
    const start = Date.now()
    for (;;) {
      if (hostRef.current.presenting) return SHOW_RUNNING
      if (!hostRef.current.busy && !activeEditor() && !typing()) return null
      if (Date.now() - start > BUSY_WAIT_MS) return EDITING_NOW
      await sleep(100)
    }
  }, [])

  const run = useCallback(async (args: { label?: unknown; commands?: unknown }): Promise<unknown> => {
    const refused = await quiet()
    if (refused) return { ok: false, error: refused }
    const h = hostRef.current
    if (h.view !== 'editor') return { ok: false, error: 'No presentation is open in SciStage.' }
    if (h.viewingMessage) return { ok: false, error: `${h.viewingMessage} (The user is looking at an old version; ask them to go back to the current one.)` }
    if (h.readOnly) return { ok: false, error: 'This presentation is read-only here, so changes could not be saved. Ask the user to save a copy first (File > Save a Copy).' }
    const before = h.histRef.current
    const r = runBatch(before.present, (args.commands ?? []) as BatchCommand[])
    if (!r.ok) return { ok: false, error: `Nothing was changed. Command ${r.index} failed: ${r.error.replace(/\s*Nothing was changed\.$/, '')}` }
    const touched = touchedSlides(before.present, r.deck)
    // A batch that changed nothing (moving by 0, say) is not worth an undo step.
    if (r.deck === before.present) return { ok: true, deckJson: serializeDeck(r.deck), results: r.results, touched }
    // Never overwrite what Claude has not seen: the person may have changed it since Claude read it. Refused as a
    // whole; the answer shows those objects as they are now, so from here on Claude has seen them.
    const known = seenOf(before.owner)
    const { stale, next: seenAfter } = guardBatch(known, r.steps)
    if (stale.length > 0) {
      noteShown(known, before.present, stale)
      return { ok: false, stale, deckJson: serializeDeck(before.present), error: 'Nothing was changed: some objects changed since you last read them.' }
    }
    if (!mark.current || mark.current.owner !== before.owner) mark.current = { deck: before.present, owner: before.owner }
    const label = batchLabel(args.label)
    const next = commit(before, r.deck, null, Date.now(), label)
    h.histRef.current = next
    h.setHist(next)
    if (mine.current.owner !== before.owner) mine.current = { decks: [], owner: before.owner }
    mine.current.decks.push(r.deck)
    seen.current = { map: seenAfter, owner: before.owner }
    const t = tray.current
    if (t) {
      t.changes = trayChanges(t.changes, { type: 'change' })
      if (!t.titles.includes(r.deck.title)) t.titles.push(r.deck.title)
      window.scistage.trayChanges(t.changes.count)
    }
    // Back from the tray with the note still up: Claude's next change joins it (Undo all takes that back too).
    setTrayReturn((n) => (n && n.owner === before.owner && n.after === before.present ? { ...n, count: n.count + 1, after: r.deck } : n))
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
    // Animation modules the batch took away with it (spec A4 M3), so that Claude can say so.
    const removed = removedUses(before.present, r.deck)
    return { ok: true, deckJson: serializeDeck(r.deck), results: r.results, touched, ...(removed.length > 0 ? { removedUses: removed } : {}) }
  }, [])

  /** The `undo` tool: Claude's own latest change in this connection, through the history (claudeUndo). */
  const undoMine = useCallback(async (): Promise<unknown> => {
    const refused = await quiet()
    if (refused) return { ok: false, error: refused }
    const h = hostRef.current
    if (h.view !== 'editor') return { ok: false, error: 'No presentation is open in SciStage.' }
    if (h.viewingMessage) return { ok: false, error: `${h.viewingMessage} (The user is looking at an old version; ask them to go back to the current one.)` }
    if (h.readOnly) return { ok: false, error: 'This presentation is read-only here, so nothing can be undone.' }
    const before = h.histRef.current
    const decks = mine.current.owner === before.owner ? mine.current.decks : []
    const r = claudeUndo(before, decks)
    if (!r.ok) return r
    mine.current = { decks: r.mine, owner: before.owner }
    // Back to the versions Claude saw before its change.
    noteOwn(seenOf(before.owner), before.present, r.history.present)
    h.histRef.current = r.history
    h.setHist(r.history)
    // In the tray, an undo is one more change by Claude: it goes back through the history, so undoing everything
    // done while hidden ends on the very deck from hide time, and the note says the presentation is as before.
    const t = tray.current
    if (t) {
      t.changes = trayChanges(t.changes, { type: 'change' })
      window.scistage.trayChanges(t.changes.count)
    }
    setTrayReturn((n) => (n && n.owner === before.owner && n.after === before.present ? { ...n, count: n.count + 1, after: r.history.present } : n))
    const touched = touchedSlides(before.present, r.history.present)
    const numbers = touched.map((id) => r.history.present.slides.findIndex((s) => s.id === id) + 1 || before.present.slides.findIndex((s) => s.id === id) + 1)
    // In the Activity list, where the person sees Claude's changes: the undo is a change of its own.
    setActivity((a) => [{ key: nextKey.current++, time: new Date(), label: `Undid: ${r.label}`, slides: numbers, after: r.history.present, owner: before.owner, undid: true as const }, ...a].slice(0, 100))
    h.notify(`Claude undid: ${r.label}`)
    return { ok: true, undone: r.label, deckJson: serializeDeck(r.history.present), touched }
  }, [])

  useEffect(
    () =>
      window.scistage.onMcpRequest((rid, kind, args) => {
        const h = hostRef.current
        const reply = (v: unknown): void => window.scistage.mcpReply(rid, v)
        if (kind === 'snapshot') {
          if (h.view !== 'editor' || !h.folder) return reply({ open: false })
          // A read that shows Claude slides (get_slide; a new presentation it made): from now on it has seen them.
          const want = (args as { seen?: unknown } | null)?.seen
          if (want === 'all' || Array.isArray(want)) noteSeen(seenOf(h.histRef.current.owner), h.histRef.current.present, want === 'all' ? 'all' : want.filter((x): x is string => typeof x === 'string'))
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
        // create_presentation, before anything is made: it would take the open presentation away (W15.1, W15.2).
        if (kind === 'swap') return void quiet(true).then((refused) => reply(refused ? { ok: false, error: refused } : { ok: true }))
        if (kind === 'run') return void run((args ?? {}) as { label?: unknown; commands?: unknown }).then(reply)
        // duplicate_presentation, before: the presentation as it is now, written to disk first.
        if (kind === 'duplicate') {
          return void (async () => {
            const refused = await quiet(true)
            if (refused) return { ok: false, error: refused }
            const host = hostRef.current
            if (host.view !== 'editor' || !host.folder) return { ok: false, error: 'No presentation is open in SciStage.' }
            if (host.viewingMessage) return { ok: false, error: `${host.viewingMessage} (The user is looking at an old version; ask them to go back to the current one.)` }
            await host.flush()
            return { ok: true, deckJson: serializeDeck(host.histRef.current.present) }
          })().then(reply)
        }
        // …and after, once the copy is open: the person sees what happened.
        if (kind === 'copied') {
          const a = (args ?? {}) as { from?: unknown; title?: unknown }
          const hist = h.histRef.current
          h.notify(`Claude made a copy and opened it: ${String(a.title ?? '')}`)
          setActivity((list) => [{ key: nextKey.current++, time: new Date(), label: `Made this copy of “${String(a.from ?? '')}”`, slides: [], after: hist.present, owner: hist.owner, copied: true as const }, ...list].slice(0, 100))
          return reply(true)
        }
        if (kind === 'undo') return void undoMine().then(reply)
        if (kind === 'select') {
          const a = (args ?? {}) as { slideId?: unknown; ids?: unknown }
          if (h.view !== 'editor') return reply({ ok: false, error: 'No presentation is open in SciStage.' })
          if (h.presenting) return reply({ ok: false, error: SHOW_RUNNING })
          if (h.busy || activeEditor()) return reply({ ok: false, error: EDITING_NOW })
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
    [run, undoMine]
  )

  const h = host
  const latest = activity[0]
  // An entry for Claude's own undo has nothing to take back: Ctrl+Y (redo) brings the change back.
  const canUndoLatest = !!latest && !latest.undid && !latest.copied && h.histRef.current.present === latest.after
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
  /**
   * R9 "Undo all": back to the deck from when the window went to the tray, in ONE history step (so Redo brings the
   * changes back). Only for the same presentation, and only while nothing changed since the return.
   */
  const canUndoTray = !!trayReturn && trayReturn.owner === h.histRef.current.owner && trayReturn.after === h.histRef.current.present && trayReturn.deck !== trayReturn.after
  const undoTray = (): void => {
    if (!trayReturn || !canUndoTray) return
    const next = commit(h.histRef.current, trayReturn.deck, null, Date.now(), 'Undo all changes made while SciStage was in the tray')
    h.histRef.current = next
    h.setHist(next)
    setTrayReturn(null)
  }
  const keepTray = (): void => setTrayReturn(null)
  const trayReturnSame = !!trayReturn && trayReturn.owner === h.histRef.current.owner && trayReturn.deck === trayReturn.after
  // The person's own first change to the same presentation closes the note: from then on "Undo all" would also take
  // back their work. Claude's changes stay listed in Activity. (Claude's own changes move `after` along in run().)
  const present = h.histRef.current.present
  const owner = h.histRef.current.owner
  useEffect(() => {
    if (trayReturn && trayReturn.owner === owner && trayReturn.after !== present) setTrayReturn(null)
  }, [trayReturn, owner, present])
  return { consent, trayReturn, canUndoTray, trayReturnSame, undoTray, keepTray, state, setState, activity: activity.filter((e) => e.owner === h.histRef.current.owner), editing, follow, setFollow, canUndoLatest, undoLatest, canUndoAll, undoAll, ownChanges }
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
                <Button variant="outline" size={28} disabled={!ai.canUndoLatest} onClick={ai.undoLatest} tooltip={ai.canUndoLatest ? 'Take back this change' : e.copied ? 'Nothing to take back: the original presentation is unchanged' : e.undid ? 'Claude already took this change back; Ctrl+Y brings it back' : 'Something changed after this, so use Ctrl+Z instead'}>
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

// ---------------------------------------------------------------- back from the tray (spec M4, R9)

/** "Claude made N changes while SciStage was in the tray", with Undo all and Keep. */
export function AiTrayReturn({ ai }: { ai: Ai }): React.JSX.Element | null {
  const r = ai.trayReturn
  if (!r) return null
  // Undo all works on the presentation that is open now, as it was at the hide. Otherwise say which ones changed, or,
  // when Claude ended where it started (it undid its own changes), that nothing is different.
  const where = ai.canUndoTray ? '' : ai.trayReturnSame ? '. The presentation is as it was before.' : r.titles.length > 0 ? ` (in ${r.titles.map((t) => `“${t}”`).join(', ')})` : ''
  return (
    <div className="ai-tray-return" role="status">
      <Icon of={Bot} size={16} />
      <span>
        {trayToast(r.count, 'Claude')}
        {where}
      </span>
      {ai.canUndoTray && (
        <Button size={28} variant="outline" icon={<Icon of={Undo2} />} onClick={ai.undoTray}>
          Undo all
        </Button>
      )}
      <Button size={28} variant="default" onClick={ai.keepTray}>
        {ai.canUndoTray ? 'Keep' : 'OK'}
      </Button>
    </div>
  )
}

// ---------------------------------------------------------------- Help > Connect an AI App…

export function AiConnectDialog({ onClose, onState }: { onClose: () => void; onState: (s: McpState) => void }): React.JSX.Element {
  const [info, setInfo] = useState<McpInfo | null>(null)
  const [copied, setCopied] = useState(false)
  const [folders, setFolders] = useState<string[]>([])
  const [open, setOpen] = useState<{ code: boolean; folders: boolean }>({ code: false, folders: false })
  const refresh = (): void => {
    void window.scistage.mcpInfo().then(setInfo)
    void window.scistage.mcpFolders().then(setFolders)
  }
  useEffect(refresh, [])
  // The Claude Desktop card turns green when Claude Desktop actually connects, so follow the connection here too.
  useEffect(() => window.scistage.onMcpState((s) => setInfo((i) => (i ? { ...i, ...s } : i))), [])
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
        {/* Right under the switch it is about (UI audit U7). */}
        {!on && <p className="ai-hint">Turn on the switch above first. While it is off, no AI app can reach SciStage.</p>}
        {on && (
          <div className="ai-tray">
            <Toggle
              checked={info?.keepInTray ?? !navigator.userAgent.includes('Linux')}
              onChange={(v) =>
                void window.scistage.mcpSetKeepInTray(v).then((s) => {
                  onState(s)
                  setInfo((i) => (i ? { ...i, ...s } : i))
                })
              }
            >
              Keep SciStage in the tray when I close the window
            </Toggle>
            <p className="ai-hint">So Claude can keep working. Quit from the tray icon.{navigator.userAgent.includes('Linux') ? ' Needs a desktop that shows tray icons.' : ''}</p>
          </div>
        )}
        <p className="ai-what">
          Claude can read and change the presentation you have open, look at its slides, and start new presentations. It can copy a picture or video from your PC into the presentation only after you allow its folder. It cannot open other files, use the internet through SciStage, or run code. Every change is one step you can undo.
        </p>
        {info?.error && <p className="ai-error">{info.error}</p>}
        <DesktopCard on={on} live={info?.desktop ?? null} bundle={!!info?.bundle} old={!!info?.desktopOld} />
        <section className={'ai-row' + (on ? '' : ' off') + (open.code ? ' open' : '')}>
          <button type="button" className="ai-row-head" aria-expanded={open.code} onClick={() => setOpen((o) => ({ ...o, code: !o.code }))}>
            <b>Claude Code</b>
            <span>One line to paste in a terminal</span>
            <Icon of={ChevronRight} size={14} />
          </button>
          {open.code && (
            <div className="ai-row-body">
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
            </div>
          )}
        </section>
        <section className={'ai-row' + (open.folders ? ' open' : '')}>
          <button type="button" className="ai-row-head" aria-expanded={open.folders} onClick={() => setOpen((o) => ({ ...o, folders: !o.folders }))}>
            <b>Folders Claude may always use</b>
            <span>{folders.length === 0 ? 'None yet' : folders.length === 1 ? '1 folder' : `${folders.length} folders`}</span>
            <Icon of={ChevronRight} size={14} />
          </button>
          {open.folders && (
            <div className="ai-row-body">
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
            </div>
          )}
        </section>
      </div>
    </Dialog>
  )
}

/** How often the card looks for Claude Desktop's processes while it waits (a check takes about a second on Windows). */
const RUNNING_EVERY_MS = 5000

type Phase = 'ready' | 'none' | 'waiting' | 'connected' | 'extension' | 'fallback'

/** The extension file, ready to drag into Claude Desktop (spec M3). */
function BundleChip({ bundle }: { bundle: boolean }): React.JSX.Element {
  return (
    <div
      className="ai-chip-file"
      draggable={bundle}
      aria-disabled={!bundle}
      onDragStart={(e) => {
        e.preventDefault()
        window.scistage.mcpDragBundle()
      }}
    >
      <Icon of={GripVertical} size={14} />
      <span className="ai-file-badge">MCPB</span>
      <span>
        <b>SciStage extension</b>
        <small>Drag me onto Claude Desktop&apos;s Extensions page</small>
      </span>
    </div>
  )
}

/**
 * The Claude Desktop card (spec M3). SciStage adds itself to Claude Desktop's settings, then waits until Claude
 * Desktop really connects; if it doesn't, it offers the extension file to drag in.
 */
function DesktopCard({ on, live, bundle, old }: { on: boolean; live: McpState['desktop']; bundle: boolean; old: boolean }): React.JSX.Element {
  const [d, setD] = useState<DesktopInfo | null>(null)
  const [failed, setFailed] = useState<'invalid' | 'failed' | null>(null)
  const [busy, setBusy] = useState(false)
  /** Claude Desktop's processes when the wait began: still running means it hasn't been restarted. */
  const before = useRef<number[] | null>(null)
  const [stale, setStale] = useState(false)
  /** When the wait began (the click, or the first look after the card opened again), and when Claude Desktop was seen starting again. */
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [restartedAt, setRestartedAt] = useState<number | null>(null)
  const [timedOut, setTimedOut] = useState(false)
  /** Claude Desktop was seen using a settings file SciStage did not write. */
  const [missedLive, setMissedLive] = useState(false)
  const load = useCallback(async (): Promise<DesktopInfo> => {
    const i = await window.scistage.mcpDesktop()
    setD(i)
    return i
  }, [])
  useEffect(() => void load(), [load])

  const connected = live ?? d?.connected ?? null
  const phase: Phase | null = !d
    ? null
    : (connected === 'settings' && d.added) || connected === 'extension'
      ? 'connected'
      : d.extension
        ? 'extension'
        : failed || timedOut
        ? 'fallback'
        : d.added
          ? 'waiting'
          : d.install === 'none'
            ? 'none'
            : 'ready'

  // While waiting: is Claude Desktop still the one from before? Once it starts again, give it a while to connect.
  useEffect(() => {
    if (phase !== 'waiting' || !on) return
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const look = async (): Promise<void> => {
      const pids = await window.scistage.mcpDesktopRunning()
      if (!alive) return
      if (before.current === null) before.current = pids
      const old = pids.some((p) => before.current!.includes(p))
      setStale(old)
      setStartedAt((t) => t ?? Date.now())
      if (!old && pids.length > 0) setRestartedAt((t) => t ?? Date.now())
      timer = setTimeout(() => void look(), RUNNING_EVERY_MS)
    }
    void look()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [phase, on])
  // The wait always ends: two minutes from the click, or from Claude Desktop starting again if that is later.
  // (If the running check can't see Claude Desktop, the click's clock still runs.)
  useEffect(() => {
    if (startedAt === null || phase !== 'waiting' || !d) return
    const from = Math.max(startedAt, restartedAt ?? 0)
    const timer = setTimeout(() => setTimedOut(true), Math.max(0, from + d.waitMs - Date.now()))
    return () => clearTimeout(timer)
  }, [startedAt, restartedAt, phase, d])

  const restartWait = (): void => {
    before.current = null
    setStale(false)
    setStartedAt(null)
    setRestartedAt(null)
    setTimedOut(false)
    setMissedLive(false)
  }
  const connect = async (anyway: boolean): Promise<void> => {
    setBusy(true)
    restartWait()
    const r = await window.scistage.mcpDesktopConnect(anyway)
    setStartedAt(Date.now())
    setFailed(r.ok || r.error === 'extension' ? null : r.error === 'invalid' ? 'invalid' : 'failed')
    setMissedLive(r.ok && !!r.missedLive)
    await load()
    setBusy(false)
  }
  const remove = async (): Promise<void> => {
    setBusy(true)
    await window.scistage.mcpDesktopRemove()
    restartWait()
    setFailed(null)
    await load()
    setBusy(false)
  }
  const checkAgain = async (): Promise<void> => {
    restartWait()
    setFailed(null)
    await load()
  }

  const status: Record<Phase, [string, string]> = {
    ready: ['Found on this PC', 'found'],
    none: ['Not found on this PC', 'none'],
    waiting: ['Waiting for it to connect', 'wait'],
    connected: ['Connected', 'ok'],
    extension: ['Extension installed', 'wait'],
    fallback: ['Not connected yet', 'wait']
  }
  return (
    <section className={'ai-desktop' + (on ? '' : ' off')} data-phase={phase ?? 'loading'} aria-label="Claude Desktop">
      <header>
        <span className="ai-desktop-icon">
          <Icon of={Bot} size={16} />
        </span>
        <h3>Claude Desktop</h3>
        {phase && (
          <span className={'ai-status ' + status[phase][1]}>
            <i />
            {status[phase][0]}
          </span>
        )}
      </header>
      {phase === 'ready' && (
        <>
          <p>SciStage adds itself to Claude Desktop&apos;s settings. Nothing else in Claude Desktop changes, and you can remove it here any time.</p>
          <div className="ai-actions">
            <Button variant="primary" disabled={!on || busy} onClick={() => void connect(false)}>
              Connect Claude Desktop
            </Button>
          </div>
        </>
      )}
      {phase === 'none' && (
        <>
          <p>Install Claude Desktop first, then come back here and click Connect.</p>
          <div className="ai-actions">
            <Button variant="primary" onClick={() => void window.scistage.mcpGetDesktop()}>
              Get Claude Desktop
            </Button>
            <Button variant="outline" onClick={() => void checkAgain()}>
              Check again
            </Button>
            <button type="button" className="ai-link" disabled={!on || busy} onClick={() => void connect(true)}>
              I have it, connect anyway
            </button>
          </div>
        </>
      )}
      {phase === 'waiting' && (
        <>
          <ol className="ai-steps">
            <li className="done">
              <span className="ai-step-mark">
                <Icon of={Check} size={12} />
              </span>
              <div>
                <b>SciStage wrote its entry for Claude Desktop.</b>
                <small>After the restart it is listed under Local MCP servers in Claude Desktop&apos;s Settings › Desktop app › Extensions › Manage.</small>
              </div>
            </li>
            <li className="now">
              <span className="ai-step-mark">2</span>
              <div>
                <b>Quit Claude Desktop completely, then open it again.</b>
                <small>Closing its window is not enough: right-click the Claude icon next to the clock and choose Quit.</small>
              </div>
            </li>
            <li className="wait">
              <span className="ai-step-mark spin" />
              <div>
                <span>Waiting for Claude Desktop to connect…</span>
                <small>This turns green on its own.</small>
              </div>
            </li>
          </ol>
          {missedLive && (
            <p className="ai-warn">
              <i />
              Claude Desktop seems to read its settings from another place on this PC. The extension below is the surer way.
            </p>
          )}
          {stale && !missedLive && (
            <p className="ai-warn">
              <i />
              Claude Desktop is still running. Quit it from the icon next to the clock, then open it again.
            </p>
          )}
          <div className="ai-alt">
            <span>Or drag this onto Claude Desktop&apos;s Extensions page:</span>
            <BundleChip bundle={bundle} />
            <button type="button" className="ai-link quiet" disabled={!bundle} onClick={() => void window.scistage.mcpShowBundle()}>
              Show the file
            </button>
            <span className="ai-where">In Claude Desktop: Settings › Desktop app › Extensions</span>
          </div>
          <button type="button" className="ai-link quiet" disabled={busy} onClick={() => void remove()}>
            Undo: remove SciStage from Claude Desktop
          </button>
        </>
      )}
      {phase === 'extension' && (
        <>
          <p>The SciStage extension is installed in Claude Desktop, so nothing else is needed here. Open Claude Desktop: this turns green on its own; it can take a minute.</p>
          <p className="ai-where">To remove it: in Claude Desktop open Settings › Desktop app › Extensions, then SciStage&apos;s ⋯ menu › Uninstall.</p>
        </>
      )}
      {phase === 'connected' && (
        <>
          <div className="ai-ok">
            <span className="ai-step-mark">
              <Icon of={Check} size={14} />
            </span>
            <div>
              <b>Claude Desktop is connected to SciStage.</b>
              <small>Try asking Claude in a new chat:</small>
            </div>
          </div>
          <code className="ai-try">What is on slide 1 of my open SciStage presentation?</code>
          {connected === 'settings' && d?.added ? (
            <div className="ai-actions">
              <Button variant="outline" disabled={busy} onClick={() => void remove()}>
                Remove from Claude Desktop
              </Button>
            </div>
          ) : (
            <>
              <p>It connected through the SciStage extension. To remove it: in Claude Desktop open Settings › Desktop app › Extensions, then SciStage&apos;s ⋯ menu › Uninstall.</p>
              {/* An extension from before the bridge took its tools from the app keeps an old tool list (McpState.desktopOld). */}
              {old && (
                <>
                  <p className="ai-old-extension">Your SciStage extension in Claude Desktop is from an older version. Drag this in again to update it.</p>
                  <BundleChip bundle={bundle} />
                </>
              )}
            </>
          )}
        </>
      )}
      {phase === 'fallback' && (
        <>
          {failed === 'invalid' && <p className="ai-warn-text">Claude Desktop&apos;s settings file has an error SciStage won&apos;t touch.</p>}
          {failed === 'failed' && <p className="ai-warn-text">SciStage couldn&apos;t change Claude Desktop&apos;s settings file.</p>}
          <p>Claude Desktop didn&apos;t pick up SciStage. Add it as an extension instead:</p>
          <BundleChip bundle={bundle} />
          <p className="ai-where">In Claude Desktop: Settings › Desktop app › Extensions</p>
          <ol className="ai-steps numbered">
            <li>
              <span className="ai-step-mark">1</span>
              <div>
                Open that page, drag the chip onto it, then click <b>Install</b>. This turns green on its own; it can take a minute.
              </div>
            </li>
            <li>
              <span className="ai-step-mark">2</span>
              <div>
                If dragging does nothing: on that page choose <b>Advanced settings › Install Extension…</b> and pick the file.
                <div className="ai-actions">
                  <Button variant="outline" disabled={!bundle} onClick={() => void window.scistage.mcpShowBundle()}>
                    Show the file
                  </Button>
                </div>
              </div>
            </li>
          </ol>
          <div className="ai-actions ai-foot">
            <Button variant="outline" onClick={() => void checkAgain()}>
              Check again
            </Button>
            <button type="button" className="ai-link" onClick={() => window.scistage.openLogFolder()}>
              What went wrong? (opens the log)
            </button>
          </div>
        </>
      )}
    </section>
  )
}
