/**
 * Every keyboard shortcut of SciStage, in one table. The editor's key handler, the slide show's key handler,
 * the menu bar's shortcut labels and the shortcuts sheet (Help > Keyboard Shortcuts, F1) all read this table,
 * so the sheet can never list a key that does something else.
 *
 * Keys are written the way people read them: "Ctrl+Shift+]", "Shift+F5", "Left". Several entries in `keys` are
 * alternatives. Mouse gestures are listed too, for the sheet only.
 */

export type ShortcutGroup = 'File' | 'Edit' | 'Text' | 'Arrange' | 'Move and select' | 'Slides' | 'Slide show' | 'Mouse' | 'Help'

/**
 * Where a shortcut works.
 * - editor: in the editor, but not while typing in a text box or a field.
 * - anywhere: in the editor, also while typing.
 * - selection / noSelection: like editor, and only with (or without) something selected.
 * - slideshow: during a slide show.
 * - mouse: a gesture, shown in the sheet only.
 * - menu: the menu bar owns the key (Electron registers it); the page never matches it.
 */
export type ShortcutWhen = 'editor' | 'anywhere' | 'selection' | 'noSelection' | 'slideshow' | 'mouse' | 'menu'

export interface Shortcut {
  id: string
  label: string
  group: ShortcutGroup
  keys: string[]
  when: ShortcutWhen
}

const s = (id: string, label: string, group: ShortcutGroup, keys: string[], when: ShortcutWhen = 'editor'): Shortcut => ({ id, label, group, keys, when })

export const SHORTCUTS: readonly Shortcut[] = [
  // File
  s('new', 'New presentation', 'File', ['Ctrl+N'], 'menu'),
  s('open', 'Open a presentation', 'File', ['Ctrl+O'], 'menu'),
  s('home', 'Home', 'File', ['Ctrl+Shift+H'], 'menu'),
  s('saveVersion', 'Save a numbered version', 'File', ['Ctrl+S'], 'anywhere'),
  s('present', 'Start the slide show from the beginning', 'File', ['F5'], 'anywhere'),
  s('presentCurrent', 'Start the slide show from this slide', 'File', ['Shift+F5'], 'anywhere'),
  // Edit
  s('undo', 'Undo', 'Edit', ['Ctrl+Z']),
  s('redo', 'Redo', 'Edit', ['Ctrl+Y', 'Ctrl+Shift+Z']),
  s('cut', 'Cut', 'Edit', ['Ctrl+X']),
  s('copy', 'Copy', 'Edit', ['Ctrl+C']),
  s('paste', 'Paste (objects, a picture, or a picture or video file copied in Explorer)', 'Edit', ['Ctrl+V']),
  s('duplicate', 'Duplicate', 'Edit', ['Ctrl+D']),
  s('delete', 'Delete', 'Edit', ['Delete', 'Backspace']),
  s('selectAll', 'Select all', 'Edit', ['Ctrl+A']),
  s('toggleLock', 'Lock or unlock', 'Edit', ['Ctrl+Shift+L']),
  s('contextMenu', 'Open the right-click list', 'Edit', ['Shift+F10', 'ContextMenu']),
  // Text
  s('editText', 'Edit the text of the selected object', 'Text', ['Enter', 'F2'], 'selection'),
  s('bold', 'Bold', 'Text', ['Ctrl+B']),
  s('italic', 'Italic', 'Text', ['Ctrl+I']),
  // These three work while typing: the text editor handles them itself.
  s('underline', 'Underline', 'Text', ['Ctrl+U']),
  s('bulletList', 'Bulleted list', 'Text', ['Ctrl+Shift+8']),
  s('numberList', 'Numbered list', 'Text', ['Ctrl+Shift+7']),
  // Arrange
  s('group', 'Group', 'Arrange', ['Ctrl+G']),
  s('ungroup', 'Ungroup', 'Arrange', ['Ctrl+Shift+G']),
  s('bringFront', 'Bring to front', 'Arrange', ['Ctrl+Shift+]']),
  s('bringForward', 'Bring forward', 'Arrange', ['Ctrl+]']),
  s('sendBackward', 'Send backward', 'Arrange', ['Ctrl+[']),
  s('sendBack', 'Send to back', 'Arrange', ['Ctrl+Shift+[']),
  // Move and select
  s('nudgeLeft', 'Move left 10 px', 'Move and select', ['Left'], 'selection'),
  s('nudgeRight', 'Move right 10 px', 'Move and select', ['Right'], 'selection'),
  s('nudgeUp', 'Move up 10 px', 'Move and select', ['Up'], 'selection'),
  s('nudgeDown', 'Move down 10 px', 'Move and select', ['Down'], 'selection'),
  s('nudgeLeft1', 'Move left 1 px', 'Move and select', ['Shift+Left'], 'selection'),
  s('nudgeRight1', 'Move right 1 px', 'Move and select', ['Shift+Right'], 'selection'),
  s('nudgeUp1', 'Move up 1 px', 'Move and select', ['Shift+Up'], 'selection'),
  s('nudgeDown1', 'Move down 1 px', 'Move and select', ['Shift+Down'], 'selection'),
  s('escape', 'Leave a group (one level at a time), or clear the selection', 'Move and select', ['Esc']),
  // Slides
  s('addSlide', 'New slide', 'Slides', ['Ctrl+M'], 'anywhere'),
  s('duplicateSlide', 'Duplicate slide', 'Slides', ['Ctrl+Shift+D']),
  s('nextSlide', 'Next slide', 'Slides', ['PageDown']),
  s('prevSlide', 'Previous slide', 'Slides', ['PageUp']),
  s('nextSlideArrow', 'Next slide (nothing selected)', 'Slides', ['Down'], 'noSelection'),
  s('prevSlideArrow', 'Previous slide (nothing selected)', 'Slides', ['Up'], 'noSelection'),
  s('timeline', 'Open or close the timeline of the click (nothing selected)', 'Slides', ['T'], 'noSelection'),
  // Slide show
  s('show.next', 'Next step or slide', 'Slide show', ['Right', 'Down', 'PageDown', 'Space', 'Enter', 'N'], 'slideshow'),
  s('show.prev', 'Previous step or slide', 'Slide show', ['Left', 'Up', 'PageUp', 'Backspace', 'P'], 'slideshow'),
  s('show.first', 'First slide', 'Slide show', ['Home'], 'slideshow'),
  s('show.last', 'Last slide', 'Slide show', ['End'], 'slideshow'),
  s('show.goto', 'Go to slide number: type the number, then Enter', 'Slide show', ['1 … 9, Enter'], 'mouse'),
  s('show.black', 'Black screen (again to go back)', 'Slide show', ['B', '.'], 'slideshow'),
  s('show.white', 'White screen (again to go back)', 'Slide show', ['W'], 'slideshow'),
  s('show.keys', 'List these keys (presenter view)', 'Slide show', ['?'], 'mouse'),
  s('show.presenter', 'Swap presenter view and slides', 'Slide show', ['Alt+P'], 'slideshow'),
  s('show.exit', 'End the slide show', 'Slide show', ['Esc'], 'slideshow'),
  // Mouse
  s('mouse.enter', 'Go into a group (inside one, into the group within it)', 'Mouse', ['Double-click'], 'mouse'),
  s('mouse.add', 'Add to the selection, or take out of it', 'Mouse', ['Shift+Click', 'Ctrl+Click'], 'mouse'),
  s('mouse.free', 'Move without snapping to guides', 'Mouse', ['Alt+Drag'], 'mouse'),
  s('mouse.keep', 'Keep the shape while resizing (pictures and video keep it unless Shift is held)', 'Mouse', ['Shift+Drag a corner'], 'mouse'),
  s('mouse.rotate', 'Turn in 15° steps', 'Mouse', ['Shift+Drag the turn handle'], 'mouse'),
  s('mouse.wheel', 'Quick wheel', 'Mouse', ['Hold the right button', 'Right-drag'], 'mouse'),
  // Help
  s('shortcuts', 'Keyboard shortcuts (this list)', 'Help', ['F1'], 'anywhere')
]

export const GROUP_ORDER: readonly ShortcutGroup[] = ['File', 'Edit', 'Text', 'Arrange', 'Move and select', 'Slides', 'Slide show', 'Mouse', 'Help']

// ---- matching key presses -------------------------------------------------------

interface Combo {
  ctrl: boolean
  shift: boolean
  alt: boolean
  /** KeyboardEvent.key, lower case for one character; or a KeyboardEvent.code when `byCode`. */
  key: string
  byCode: boolean
}

const NAMED: Record<string, string> = { Left: 'ArrowLeft', Right: 'ArrowRight', Up: 'ArrowUp', Down: 'ArrowDown', Esc: 'Escape', Space: ' ', Del: 'Delete' }
/** Keys that change with Shift on some layouts are matched by their place on the keyboard. */
const BY_CODE: Record<string, string> = { '[': 'BracketLeft', ']': 'BracketRight' }

export function parseCombo(text: string): Combo | null {
  // "Ctrl+]" → ["Ctrl", "]"]. A gesture such as "Shift+Click" or "1 … 9, Enter" is not a key.
  const parts = text.split('+')
  const last = parts[parts.length - 1]!
  const mods = parts.slice(0, -1)
  if (mods.some((m) => m !== 'Ctrl' && m !== 'Shift' && m !== 'Alt')) return null
  const named = NAMED[last] ?? last
  if (BY_CODE[named]) return { ctrl: mods.includes('Ctrl'), shift: mods.includes('Shift'), alt: mods.includes('Alt'), key: BY_CODE[named]!, byCode: true }
  if (named.length !== 1 && !/^(F\d{1,2}|Arrow\w+|Escape|Enter|Delete|Backspace|PageUp|PageDown|Home|End|Tab|ContextMenu)$/.test(named)) return null
  return { ctrl: mods.includes('Ctrl'), shift: mods.includes('Shift'), alt: mods.includes('Alt'), key: named.length === 1 ? named.toLowerCase() : named, byCode: false }
}

export interface KeyLike {
  key: string
  code?: string
  ctrlKey?: boolean
  metaKey?: boolean
  shiftKey?: boolean
  altKey?: boolean
}

function matches(c: Combo, e: KeyLike): boolean {
  const ctrl = !!(e.ctrlKey || e.metaKey)
  if (ctrl !== c.ctrl || !!e.altKey !== c.alt) return false
  if (c.byCode) return e.code === c.key && !!e.shiftKey === c.shift
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
  if (k !== c.key) return false
  // A character typed with Shift (such as "." on some layouts) is the character itself; Shift counts only where it is written.
  return !!e.shiftKey === c.shift
}

/** Parsed once. */
const COMBOS: { sc: Shortcut; combos: Combo[] }[] = SHORTCUTS.map((sc) => ({ sc, combos: sc.keys.map(parseCombo).filter((c): c is Combo => c !== null) }))

export interface KeyContext {
  /** A slide show is running. */
  slideshow: boolean
  /** The keyboard is in a text box or a field. */
  typing: boolean
  /** Something is selected on the slide. */
  selection: boolean
}

/** The shortcut a key press means here, or null. */
export function matchShortcut(e: KeyLike, ctx: KeyContext): Shortcut | null {
  for (const { sc, combos } of COMBOS) {
    if (!applies(sc.when, ctx)) continue
    if (combos.some((c) => matches(c, e))) return sc
  }
  return null
}

function applies(when: ShortcutWhen, ctx: KeyContext): boolean {
  if (when === 'mouse' || when === 'menu') return false
  if (when === 'slideshow') return ctx.slideshow
  if (ctx.slideshow) return false
  if (when === 'anywhere') return true
  if (ctx.typing) return false
  if (when === 'selection') return ctx.selection
  if (when === 'noSelection') return !ctx.selection
  return true
}

export const shortcutById = (id: string): Shortcut | undefined => SHORTCUTS.find((x) => x.id === id)

/** The key a tooltip shows for a command: the first of its keys, from this one table. */
export const keyOf = (id: string): string | undefined => shortcutById(id)?.keys[0]

/** The first key of a shortcut as an Electron menu accelerator ("CmdOrCtrl+Shift+]"), for the menu bar's labels. */
export function acceleratorFor(id: string): string {
  const sc = shortcutById(id)
  if (!sc) throw new Error(`No shortcut "${id}"`)
  const key = sc.keys[0]!
  return key.replace(/^Ctrl\+/, 'CmdOrCtrl+').replace(/\bDel$/, 'Delete').replace(/\bEsc$/, 'Escape')
}

/** Shortcuts whose words or keys contain the search text, grouped in sheet order. */
export function searchShortcuts(query: string): { group: ShortcutGroup; items: Shortcut[] }[] {
  const q = query.trim().toLowerCase()
  const hit = (sc: Shortcut): boolean => q === '' || sc.label.toLowerCase().includes(q) || sc.keys.some((k) => k.toLowerCase().includes(q)) || sc.group.toLowerCase().includes(q)
  return GROUP_ORDER.map((group) => ({ group, items: SHORTCUTS.filter((sc) => sc.group === group && hit(sc)) })).filter((g) => g.items.length > 0)
}
