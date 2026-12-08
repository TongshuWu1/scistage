import { INSTRUCTIONS, mcpTool, TOOLS, type ToolsAnswer } from './tools'

/**
 * What Claude is offered only while an imported HTML deck is open (design, after Tony's 19:04 UTC Dec 7
 * direction: decks made in SciStage are the main path, so their tool list stays small and clear). The tools,
 * the commands and the guide's section about imported decks. Decks made in SciStage have no stylesheet
 * (deck.styles), and none of these apply to them: the commands already refuse objects without an HTML identity.
 */
export const IMPORTED_ONLY_TOOLS = ['get_styles'] as const

/** html.*, css.*, and the two that only work inside a flow layout (only imported decks have one). */
export const importedOnlyCommand = (id: string): boolean => id.startsWith('html.') || id.startsWith('css.') || id === 'objects.moveInFlow' || id === 'objects.setArrange'

const SECTION = '## Presentations imported from HTML'

/** The guide without its section about imported decks (up to the next section). */
export function guideFor(guide: string, imported: boolean): string {
  if (imported) return guide
  const at = guide.indexOf(SECTION)
  if (at < 0) return guide
  const next = guide.indexOf('\n## ', at + SECTION.length)
  return guide.slice(0, at) + (next < 0 ? '' : guide.slice(next + 1))
}

/** The internal call with which the bridge asks for the tools to list and the instructions. Not a tool: never listed. */
export const TOOLS_QUERY = '__tools'

/** The tools to offer now, as the app sends them to the bridge (TOOLS_QUERY). `studio`: the Studio switch is on. */
export const toolsFor = (imported: boolean, studio = false): ToolsAnswer => ({
  tools: TOOLS.filter((t) => (imported || !(IMPORTED_ONLY_TOOLS as readonly string[]).includes(t.name)) && (studio || !(STUDIO_ONLY_TOOLS as readonly string[]).includes(t.name))).map(mcpTool),
  instructions: INSTRUCTIONS
})

/**
 * What Claude is offered only with the Studio switch on (SCISTAGE_STUDIO_IN_EDITOR=1, spec A4a): animation modules
 * are not shown to people yet, so Claude does not make them either. Their animations play in every SciStage.
 */
export const STUDIO_ONLY_TOOLS = ['get_blocks'] as const
export const studioOnlyCommand = (id: string): boolean => id.startsWith('modules.')
const STUDIO_SECTION = '## Animation modules'

/** The guide as Claude gets it: without the imported-deck section unless one is open, without modules unless the Studio switch is on. */
export function guideNow(guide: string, imported: boolean, studio: boolean): string {
  return cut(guideFor(guide, imported), studio ? null : STUDIO_SECTION)
}
function cut(guide: string, section: string | null): string {
  if (section === null) return guide
  const at = guide.indexOf(section)
  if (at < 0) return guide
  const next = guide.indexOf('\n## ', at + section.length)
  return guide.slice(0, at) + (next < 0 ? '' : guide.slice(next + 1))
}
/** The line SciStage sends a bridge when the list changes (another kind of deck was opened). */
export const TOOLS_CHANGED = 'tools-changed'
