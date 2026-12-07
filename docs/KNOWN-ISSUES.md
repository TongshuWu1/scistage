# Known issues

Things that are known to be wrong or unfinished, with what was actually seen. Add the date and how it was found.

## A key typed right after the first one on a new shape can be lost

- **Seen:** 2026-12-07, once, in the automated test `e2e/lock.e2e.mjs`. The test drew an ellipse and typed "Beta" with no pause between keys. The shape ended up with the text "Bta": the second key was lost. In the other runs of the same test, with the same zero pause, all four letters arrived.
- **Not seen** at 40 ms between keys (the test now types at that pace). Where the limit lies between 0 and 40 ms has not been measured. Nobody has reported it from typing by hand.
- **Where it probably comes from (not confirmed):** typing on a selected shape starts its text editor with the first key (`startEdit(id, key)` in `App.tsx`). Until the editor has the keyboard, the window's key handler still sees the next key, treats it as "start typing" again and swallows it. Not confirmed by a test that reproduces it on purpose.
- **Possible fix:** collect keys that arrive between the first key and the editor taking the keyboard, and hand them to the editor when it opens.
