import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import type { AlignMode } from '@core/arrange'
import type { CommandId, CommandOutcome, ParamsOf, ResultOf } from '@core/commands'
import type { NumberRules } from '@core/numberField'
import type { Component, Deck, Slide } from '@core/schema'

/** The tabs on the rail of the Properties dock, in order. */
export const TAB_IDS = ['object', 'style', 'text', 'media', 'equation', 'animation', 'slide', 'theme', 'show', 'deck'] as const
export type TabId = (typeof TAB_IDS)[number]

/** Actions for pictures and video that need the rest of the app (file dialogs, crop mode, preview). */
export interface MediaActions {
  cropping: boolean
  startCrop: () => void
  replace: () => void
  resetCrop: () => void
  resetSize: () => void
  previewing: boolean
  togglePreview: () => void
  /** Keep the frame the video shows right now as its still picture. */
  setPoster: () => void
  clearPoster: () => void
}

export type Execute = <K extends CommandId>(id: K, params: ParamsOf<K>, opts?: { label?: string; key?: string | null }) => CommandOutcome<ResultOf<K>>

/**
 * A trigger the editor is looking at (spec A3): the slide's open trigger (the Opens chip under the slide),
 * or an object's click trigger, drawn as it is once clicked when `open` ("Show as: open").
 */
export type TriggerView = { kind: 'open' } | { kind: 'click'; objectId: string; open: boolean }

/** Everything a panel may read or do. Panels never touch the deck themselves: they call commands. */
export interface PropsCtx {
  deck: Deck
  slide: Slide
  slideIndex: number
  /** The selected objects. Empty when nothing is selected. */
  items: Component[]
  /** An equation whose LaTeX was emptied and then left: it goes, folded into the edit that emptied it, so one undo brings it back (audit E1). */
  dropEmptied?: (id: string) => void
  /** The selection is inside a group the user has entered: positions are measured from the group's corner. */
  inGroup: boolean
  /** Nothing can be changed: an old version is being looked at, or the file is read-only. */
  disabled: boolean
  /** A text box is open for typing. Its words belong to the editor until it closes. */
  editingText: boolean
  /** The click being edited under the slide. 0 = Start. */
  click: number
  /** Select these objects of the slide (top level), as a click on them would. */
  select(ids: string[]): void
  /** Play one click on the slide in the editor. */
  playClick(click: number): void
  /** The trigger the editor is looking at, on this slide. */
  trigger: TriggerView | null
  setTrigger(v: TriggerView | null): void
  /** Play a trigger of this slide on the editor's slide. */
  playTrigger(triggerId: string): void
  /** What kind of object this is, in words and as an icon. */
  kind(c: Component): { label: string; icon: LucideIcon }
  /** Set properties by path on these objects (the `objects.update` command). One undo step per key. */
  update(targets: Component[], patch: { path: string; value: unknown }[], key: string, label?: string): void
  /** Swap in changed objects, for changes a path cannot say (the `objects.replace` command). */
  replace(changed: Component[], key: string): void
  execute: Execute
  act: {
    reorder(to: 'front' | 'back' | 'forward' | 'backward'): void
    align(mode: AlignMode): void
    distribute(axis: 'horizontal' | 'vertical'): void
    group(): void
    ungroup(): void
    duplicate(): void
    remove(): void
    openNotes(): void
    /** Start the slide show from the open slide. */
    presentHere(): void
    /** Open the custom controls (HTML and CSS) editor. */
    editSkin(): void
  }
  media: MediaActions
  /** Ask for a picture file and add it to the presentation. Resolves to its "assets/…" name, or null. */
  pickImage(): Promise<string | null>
  /** Changes when the user double-clicks an equation, to move the keyboard to the LaTeX box. */
  focusToken: number
  /** Open the drop card on a module's use of this slide ("Change objects…", spec A4b). */
  editUse?: (useId: string) => void
  /** Open a module's use in the Animation Studio ("Edit in Studio", spec A4c 2a). Left out while the Studio is switched off. */
  studioUse?: (useId: string) => void
}

interface RowBase {
  label: string
  /** Other words the search box should find this row by. */
  keywords?: string
  /** Which of the selected objects the row is for. Default: every object that has the property. */
  applies?: (c: Component) => boolean
  /** The value "Reset to default" puts back. Without one, the row has no reset. */
  reset?: unknown
  /**
   * Reserved: whether a change is for "this object" or for "all with this style" (named styles of imported decks).
   * Nothing reads it yet.
   */
  scope?: 'object' | 'style'
}

export type RowDef =
  | (RowBase & { widget: 'number'; path: string; unit?: string; rules?: NumberRules; inner?: string })
  | (RowBase & { widget: 'vec2'; paths: [string, string]; inner: [string, string]; rules?: (targets: Component[], canvas: { width: number; height: number }) => NumberRules; lockAspect?: boolean; /** The pair "Reset to default" puts back, which may depend on the kind of object. */ resetTo?: (c: Component) => [number, number] })
  | (RowBase & { widget: 'slider'; path: string })
  | (RowBase & { widget: 'color'; path: string; none?: { value: string; back: string }; first?: { label: string; value: string } })
  | (RowBase & { widget: 'segmented'; path: string; options: { value: string; icon: LucideIcon; title: string }[] })
  | (RowBase & { widget: 'select'; path: string; options: { value: string; label: string }[] })
  | (RowBase & { widget: 'toggle'; path: string; /** What ON does, shown after the switch in both states (W4). */ text: string })
  | (RowBase & { widget: 'text'; path: string; placeholder?: string })

/**
 * One foldable panel. Most are plain data (`rows`); a panel with buttons or a gallery draws itself (`render`),
 * still with the shared widgets. Adding a feature later means adding a panel to registry.ts.
 */
export interface PanelDef {
  /** Also the key its open or closed state is remembered by. */
  id: string
  tab: TabId
  title: string | ((ctx: PropsCtx) => string)
  defaultOpen?: boolean
  /** Object kinds the panel is about. It shows when the selection holds at least one of them. Left out: any selection, or none for Slide and Deck. */
  kinds?: Component['type'][]
  /** A further condition. */
  when?: (ctx: PropsCtx) => boolean
  /** The rows cannot be changed right now (a locked object's position). They stay readable. */
  frozen?: (ctx: PropsCtx) => boolean
  rows?: RowDef[]
  /** Something at the right of the panel's header, such as an on/off switch. */
  extra?: (ctx: PropsCtx) => ReactNode
  render?: (ctx: PropsCtx) => ReactNode
}
