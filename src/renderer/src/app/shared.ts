import { type Component } from '@core/schema'
import { boundsOf, setBounds } from '@core/geometry'
import { type Committed } from '../components/RichEditor'

/**
 * A line in the status bar. One that reports a one-off result clears on the next change to the deck, of slide or
 * of selection, or after STATUS_MS, whichever is first (useAppState). `lasting` marks a line that describes a state
 * that lasts (a keyboard hint, a tool waiting for a drag, an export running, a version being viewed, read-only):
 * it stays until its own code changes it.
 */
export type Status = { kind: 'info' | 'error'; text: string; lasting?: boolean } | null
/** How long a one-off status line stays at most. */
export const STATUS_MS = 10000

/** A day and a time for a sentence: "Dec 8, 5:14 PM", with the year when it is not this year ("Dec 1, 2025, 10:15 AM"). */
export const dateAndTime = (iso: string, now: Date = new Date()): string => {
  const at = new Date(iso)
  return at.toLocaleString('en-US', { month: 'short', day: 'numeric', ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }), hour: 'numeric', minute: '2-digit' })
}

export const isTextField = (el: Element | null): boolean =>
  el instanceof HTMLTextAreaElement ||
  (el instanceof HTMLInputElement && !['checkbox', 'color', 'button'].includes(el.type)) ||
  (el instanceof HTMLElement && el.isContentEditable)

/** Anything that takes keys of its own: Space and Enter press it, letters type into it. */
const CONTROL = 'button, input, select, textarea, a[href], summary, [contenteditable="true"], [role=button], [role=switch], [role=checkbox], [role=radio], [role=tab], [role=menuitem], [role=option], [role=slider], [role=spinbutton], [role=combobox], [role=textbox]'

/**
 * Whether keys that act on the selection itself (typing starts a shape's text, Enter or F2 opens a text box) may act:
 * only when the focus is on the slide area or on nothing (the page body), never on a control such as a switch or
 * button in Properties, which then gets its own Space and Enter (W11).
 */
export const keysReachSelection = (el: Element | null): boolean =>
  !el || el === document.body || el === document.documentElement || (el.closest('main.canvas') !== null && el.closest(CONTROL) === null)

/** The slide list and the Objects list: lists whose own keys (arrows, Delete, Enter) act on slides or objects. */
const KEY_LISTS = '.slides[role=listbox], .objects-list'

/**
 * Whether keys that delete, duplicate, group or move the selected objects (Delete, Backspace, Ctrl+X, Ctrl+D, Ctrl+G,
 * Ctrl+Shift+G, arrows) may act: not while a control in Properties has the keyboard (audit J2 on PR 94). A mouse click
 * there from the slide leaves the keys on the slide (keepKeysOnPress), so this only holds a control the keyboard
 * reached, or one clicked while typing elsewhere (notes). Toolbar and step-strip buttons are left as they were.
 * Undo, redo, copy and Save stay global; text fields are handled as typing.
 */
export const keysActOnObjects = (el: Element | null): boolean => !(el?.closest('.props') && el.closest(CONTROL)) && !el?.closest(ANIMATION_LISTS)

/**
 * The timeline drawer and the click's list of animations: while they have the keyboard, Delete and the other object
 * keys act on the animations there or nowhere, never on the objects (design, Dec 10: Delete on a block deleted it).
 */
const ANIMATION_LISTS = 'section.timeline, .ord-list'

/**
 * A mouse press on a control in Properties that is not for typing (a button, switch, choice, or one that opens a menu;
 * the colour swatch already does this itself) leaves the keyboard where it was, when that was the slide, the page, or
 * the slide or Objects list:
 * arrows, Delete and type-to-edit then still act on the object, as before W11. Menus close on Esc without letting it
 * through. Text and number fields and lists take the focus as usual; so does the keyboard (W11).
 */
export function keepKeysOnPress(e: { button: number; target: EventTarget | null; preventDefault: () => void }): void {
  const t = e.target
  if (e.button !== 0 || !(t instanceof Element)) return
  if (!t.closest('button, label, [role=switch], [role=radio], [role=checkbox], [role=tab], input[type=checkbox], input[type=radio]')) return
  if (t.closest('input:not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable="true"]')) return
  const before = document.activeElement
  // Keys on the slide, the page, or the slide or Objects list stay there (audit J1 on PR 94).
  if (!keysReachSelection(before) && !before?.closest(KEY_LISTS)) return
  e.preventDefault()
  // A label hands its click to its switch, which may take the focus: give it back once the click is done.
  const at = performance.now()
  window.addEventListener(
    'click',
    () =>
      setTimeout(() => {
        if (performance.now() - at > 1500) return
        const now = document.activeElement
        // Only a focus the control itself took is given back; a menu or popover the click opened keeps its own.
        if (now === before || !(now instanceof HTMLElement) || isTextField(now) || !now.closest('.props')) return
        if (before instanceof HTMLElement && before !== document.body && before.isConnected) before.focus({ preventScroll: true })
        else now.blur()
      }, 0),
    { once: true, capture: true }
  )
}

/** What the breadcrumb calls a group: its name, or "Group 2" for the id group-2. */
export const groupLabel = (g: Component): string => g.name ?? (/^group-(\d+)$/.test(g.id) ? `Group ${g.id.slice(6)}` : 'Group')

/** A text box or shape with the text from its editor. */
export function withText(c: Component, r: Committed): Component {
  if (c.type !== 'text' && c.type !== 'shape') return c
  const next = { ...c, props: { ...c.props, content: r.content, bold: r.bold, italic: r.italic } } as Component
  // "Resize box to fit text": the box becomes as tall as its text.
  return c.type === 'text' && c.props.autofit === 'grow' && r.height > 0 ? setBounds(next, { ...boundsOf(c), h: Math.max(20, Math.ceil(r.height + c.props.padding.t + c.props.padding.b)) }) : next
}

/** Set once the note "Text and style edits apply to every click" has been shown. */
export const EVERY_CLICK_KEY = 'scistage.everyClickTold'
export const MINI_KEY = 'scistage.miniToolbar'
export const LEFT_TAB_KEY = 'scistage.leftTab'
export const TIMELINE_KEY = 'scistage.timeline'
/** How often the quick wheel was used on this computer. The right-click list stops pointing to it after three times. */
export const WHEEL_KEY = 'scistage.wheel.uses'
/** Holding the right button still on an object this long opens the quick wheel; the ring that shows the hold starts earlier. */
export const WHEEL_HOLD_MS = 350
export const WHEEL_HOLD_RING_MS = 150
export const wheelUses = (): number => Number(localStorage.getItem(WHEEL_KEY)) || 0
/** How often the quick wheel has opened: its first three times bring a one-line hint (spec V8). */
export const WHEEL_OPENS_KEY = 'scistage.wheel.opens'
export const WHEEL_HINT = 'Let go, then pick'

/**
 * Full screen that the app itself is leaving at the end of a slide show. Leaving takes a moment; a show started in
 * that moment must not be ended by the late "left full screen" event, and asks for full screen again once it is out.
 */
export const showFullscreen = { leaving: false }
