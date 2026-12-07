/**
 * Features that are built but not shown yet.
 *
 * STUDIO_IN_EDITOR: editing inside an animation (its lanes and keys, recording at the playhead, Make my own,
 * separate copies, knobs) belongs to the Animation Studio workspace, which is not built yet (cleanup C1.1).
 * The code is kept and tested, but nothing in the editor opens it unless the app was started with
 * SCISTAGE_STUDIO_IN_EDITOR=1 (the main process then adds ?studio=1 to the editor window's address).
 * The saved file and the commands Claude uses are the same either way.
 */
export const STUDIO_IN_EDITOR = typeof location !== 'undefined' && new URLSearchParams(location.search).get('studio') === '1'
