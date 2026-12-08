import type { PanelDef, PropsCtx, TabId } from './types'
import { moduleUsePanel } from './panels/modules'
import { buildOrderPanel, clickTriggerPanel, objectMotionPanel, openTriggerPanel } from './panels/animation'
import { controlsPanel, customizeThemePanel, deckColorsPanel, exportButtonsPanel, presentationPanel, themePanel } from './panels/deck'
import { equationPanel } from './panels/equation'
import { canvasPanel, htmlCodePanel, htmlElementPanel, htmlStylePanel } from './panels/html'
import { classStylesPanel } from './panels/classes'
import { flowSizePanel, itemsSizePanel, layoutPanel, placementPanel } from './panels/flow'
import { imagePanel, videoPanel } from './panels/media'
import { arrangePanel, insideGroupPanel, transformPanel, visibilityPanel } from './panels/object'
import { slideBackgroundPanel, slideLayoutPanel, slideNotesPanel, slideSectionPanel } from './panels/slide'
import { borderPanel, cornersPanel, endsPanel, fillPanel, outlinePanel, shadowPanel, shapePanel } from './panels/style'
import { fontPanel, paragraphPanel, textBoxPanel } from './panels/text'

/**
 * Every panel of the Properties dock, in the order they are shown inside their tab.
 * A new feature adds a panel file and one line here. A new kind of object (a table, an HTML block)
 * brings its own panels the same way: panels say which kinds they are for, nothing here lists kinds.
 */
export const PANELS: PanelDef[] = [
  transformPanel,
  htmlElementPanel,
  layoutPanel,
  itemsSizePanel,
  flowSizePanel,
  placementPanel,
  htmlCodePanel,
  canvasPanel,
  insideGroupPanel,
  arrangePanel,
  visibilityPanel,
  shapePanel,
  fillPanel,
  outlinePanel,
  endsPanel,
  borderPanel,
  cornersPanel,
  shadowPanel,
  htmlStylePanel,
  classStylesPanel,
  fontPanel,
  paragraphPanel,
  textBoxPanel,
  imagePanel,
  videoPanel,
  equationPanel,
  objectMotionPanel,
  moduleUsePanel,
  clickTriggerPanel,
  buildOrderPanel,
  openTriggerPanel,
  slideLayoutPanel,
  slideSectionPanel,
  slideBackgroundPanel,
  slideNotesPanel,
  themePanel,
  deckColorsPanel,
  customizeThemePanel,
  controlsPanel,
  exportButtonsPanel,
  presentationPanel
]

/** Does the panel have anything to do with what is selected? */
export function panelApplies(p: PanelDef, ctx: PropsCtx): boolean {
  if (p.kinds && !ctx.items.some((c) => p.kinds!.includes(c.type))) return false
  return p.when?.(ctx) ?? true
}

/** The tabs that are about the page, not the selection: always there, and shown without a selection. */
export const PAGE_TABS: readonly TabId[] = ['slide', 'theme', 'show', 'deck']
export const isPageTab = (t: TabId): boolean => PAGE_TABS.includes(t)

/** The tabs to show for this selection, in rail order. The page tabs are always there. */
export function tabsFor(ctx: PropsCtx, panels: PanelDef[] = PANELS): TabId[] {
  const order: TabId[] = ['object', 'style', 'text', 'media', 'equation', 'animation', 'slide', 'theme', 'show', 'deck']
  return order.filter((t) => panels.some((p) => p.tab === t && panelApplies(p, ctx)))
}

/** The tab to show: the one the user was on if it still applies, else Object for a selection and Slide for none. */
export function tabToShow(wanted: TabId | null, tabs: TabId[], hasSelection: boolean): TabId {
  // Without a selection: the page tabs, and Animation while a click is selected (its build order).
  if (wanted && tabs.includes(wanted) && (hasSelection || isPageTab(wanted) || wanted === 'animation')) return wanted
  return hasSelection && tabs.includes('object') ? 'object' : 'slide'
}
