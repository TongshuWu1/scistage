/**
 * Features behind a switch.
 *
 * MODULES_ON: the module library (spec A4b): the Animations tab, the drop card and drops on the click strip, a
 * module's section in the Animation tab, the Dimmed mark, and the two plain effects marked `withModules` (Rise in,
 * Pop in). On for everyone from 0.24.0; SCISTAGE_MODULES=0 turns it off (the main process then adds modules=0 to
 * the editor window's address). Decks with module uses play the same either way.
 *
 * STUDIO_IN_EDITOR: editing inside an animation (its lanes and keys, recording at the playhead, Make my own,
 * separate copies, knobs) belongs to the Animation Studio workspace, which is not built yet (cleanup C1.1).
 * The code is kept and tested, but nothing in the editor opens it unless the app was started with
 * SCISTAGE_STUDIO_IN_EDITOR=1 (the main process then adds studio=1 to the editor window's address).
 * The saved file and the commands Claude uses are the same either way.
 */
const query = typeof location !== 'undefined' ? new URLSearchParams(location.search) : null
export const MODULES_ON = query?.get('modules') !== '0'
export const STUDIO_IN_EDITOR = query?.get('studio') === '1'
