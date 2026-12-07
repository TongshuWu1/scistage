# The exported page's load order

An exported HTML deck (spec I 9) is the deck itself: its markup, its CSS in the author's form, and its own
scripts, plus SciStage's player. The same page runs in the app's slide show, in a sandboxed frame (spec I 7.4).
This is the order in which it comes to life. It is enforced in one place, `boot()` in `src/player/doc.tsx`,
and checked by `e2e/codeloader.e2e.mjs` (every run) and `e2e/decks/loadorder.e2e.mjs` (Tony's RL deck, opt-in).
Each step is recorded in `window.__ssBoot` with what it found, so a test can tell a step that ran out of order.

## While the page is parsed

What the page holds, top to bottom: the deck CSS, the slides (light DOM, one frame chain), the deck as JSON
(`script#ss-deck`), the element hashes, the embedded files of a one-file export, the player
(`script#ss-player`, a module), the deck runtime (`script#ss-runtime`), then the deck's own scripts.

- The deck runtime runs. It keeps key, wheel, touch and click listeners that deck code adds to window,
  document and body from being called (SciStage owns navigation), adds lazy stubs for frame ids the import
  removed, and offers `window.scistage`. In the app's show its text posts to the app (`deckRuntimeScript`);
  in an exported file it reports to the console (`deckPageRuntimeScript`).
- The deck's running scripts do **not** run: they are written `type="text/x-ss-code"`, their real type in
  `data-ss-type`. Data blocks (such as `application/json`) are written as they are.
- The player module waits for the end of parsing, as every module does, then boots.

## The boot

1. **css**: the deck CSS to its container form, embedded files pointed at, the frame classes on, the fit to
   the window, the colour of the clickable ring.
2. **indent**: the line breaks the export added for reading are taken out of the slides.
3. **fonts**: the deck's own `@font-face` families (from its CSS) are loaded, for at most 1.5 s.
4. **made-by-code**: the kept copies of what the deck's code makes (`data-ss-made-by-code`, written so the
   file reads well) are taken out. Until here they show.
5. **code**: the deck's scripts run (`core/codeLoader.ts`), as a browser runs them:
   - plain scripts first, in the order written, each external file after the one before has run; then
     modules, in the order written. (The importer keeps no `defer` or `async`, so a deck's external scripts
     all run as plain ones; the loader would run such scripts with the modules.)
   - `document.currentScript` is the running script (null in a module, as in a browser).
   - `document.write` puts its markup right after the running script, as during parsing; a script in that
     markup does not run, and that is reported on the console. The page is never wiped.
   - Opened from disk (file://), external scripts lose `crossorigin`, which file:// would refuse.
   - An external file that neither loads nor fails within 10 s is reported and skipped, so the show still
     starts (a browser would wait for it for good). Inline modules get 3 s; fonts (step 3) 1.5 s.
6. **load-listeners**: listeners for `DOMContentLoaded` and `load` that the scripts added (to document or
   window), and `window.onload`, are called: DOMContentLoaded first, then load, then onload.
7. **posters**: a canvas still blank after the code ran gets its poster, filling its pixels whatever
   transform the code set on its context. A canvas the code drew keeps its drawing. The poster is awaited
   through its load event, at most 1.5 s, never `img.decode()` (that can stay pending in the app's show frame).
8. **show**: the first position (from the address, else slide 1): the slide root gets `data-ss-current`,
   its click state is drawn, and the runtime fires `ss:enter` for the deck's code.
9. **ready**: window gets `ss:code-ran` (also on a deck without code). The deck's controls are drawn.

**Code off.** A page with `<html data-ss-code="off">` or `?code=off` in its address (the presenter's Next
picture, spec I3) goes through the same nine steps but skips what belongs to the code: the kept copies stay
(4), no deck script runs (5), there are no load listeners (6). Posters, the show position and the steps
work as usual, so the picture shows the slide as the import kept it, and no second live copy of the code runs.

## Why this order

- The code runs after the CSS is in its final form (1) and the fonts are in (3), so what it measures and
  draws at load is what the show will look like (RL's demos draw text on canvases once, at load).
- The kept copies go (4) only right before the code makes them again (5), so a footer or page number made
  by code never disappears while the fonts load.
- Posters (7) come after the code, so they never cover what it drew.
- The first position (8) comes after the code, so code that listens with `scistage.onEnter` hears slide 1.
