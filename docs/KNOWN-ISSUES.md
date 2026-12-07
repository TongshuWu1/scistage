# Known issues and decisions

Gaps that are known and not fixed, each with the reason. See spec H ("Definition of done").

## Paste of files copied in Explorer (spec H4.1)

Ctrl+V on the slide reads files from the browser's paste event: Chromium hands the page the files copied in a
file manager, and the preload script looks up where they are on disk (as for files dragged in). Edit > Paste in the
menu bar has no paste event; there the main process reads the clipboard itself: `text/uri-list` (file addresses),
and on Windows the `FileNameW` format as a fallback, which holds the first file only.

- Tested on Linux (end-to-end test: both ways insert the picture).
- **Not tested on Windows** (the cloud has no Windows). If a file copied in Explorer does not paste there, the
  app says "To insert a file, drag it in or use Insert > Image."

## Groups inside groups (spec H4.3)

Double-click goes into a group, and inside a group into the group within it; Esc and a click on empty space go up
one level. The status bar shows where you are ("Slide 4 › Group 2 › Group 1"); each part can be clicked.
Group and Ungroup still work only on the slide itself (not inside a group), as before.

## Spell-check (spec H6)

English (US) only, the language spec H names. Words underlined in red get suggestions and "Add to Dictionary" on
right-click; the right button inside a text box being typed in belongs to the text, not to SciStage's own menu.
Not tested on Windows; the suggestions there come from the dictionary Electron uses on that system.

## Logs (spec H3)

`logs/main.log` in the app's settings folder (Help > Open Log Folder opens it), 1 MB per file, three files kept. It holds start-up
lines, warnings and errors of the app and its pages, and never what a presentation says, apart from what an error
message itself quotes; such messages are cut to 600 characters.

## Large presentations (spec H4.5)

See [PERFORMANCE.md](PERFORMANCE.md). Thumbnails are drawn all at once, not lazily; the numbers did not call for it.

## A key typed right after the first one on a new shape can be lost

- **Seen:** 2026-12-07, once, in the automated test `e2e/lock.e2e.mjs`. The test drew an ellipse and typed "Beta" with no pause between keys. The shape ended up with the text "Bta": the second key was lost. In the other runs of the same test, with the same zero pause, all four letters arrived.
- **Not seen** at 40 ms between keys (the test now types at that pace). Where the limit lies between 0 and 40 ms has not been measured. Nobody has reported it from typing by hand.
- **Where it probably comes from (not confirmed):** typing on a selected shape starts its text editor with the first key (`startEdit(id, key)` in `App.tsx`). Until the editor has the keyboard, the window's key handler still sees the next key, treats it as "start typing" again and swallows it. Not confirmed by a test that reproduces it on purpose.
- **Possible fix:** collect keys that arrive between the first key and the editor taking the keyboard, and hand them to the editor when it opens.
