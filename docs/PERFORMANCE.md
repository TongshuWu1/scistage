# Performance of large presentations

Spec H4.5 asks that a large presentation stays smooth: scrolling the slide list, switching slides, dragging, and
typing in a text box. `e2e/large-deck.e2e.mjs` checks this on every CI run and prints what it measured.

## The test presentation

60 slides. Every slide has a title, a paragraph, an equation and a shape. 30 slides have a different
1600 × 1000 picture (generated, about 3 MB each), and 3 slides have a video. It is written to disk as a
`.scistage` folder and opened through File > Open, the same way a person opens it.

## What is measured

| Number | How |
| --- | --- |
| Open | From File > Open until the first slide is drawn, and until all 60 thumbnails exist. |
| Switching slides | Page Down, then the time until the second frame after it (so at least one full frame). 30 times. |
| Scrolling thumbnails | Frame times while the slide list is scrolled down and up with the mouse wheel. |
| Dragging | Frame times while a picture is dragged across a slide for 60 pointer moves. |
| Typing | For each key typed in a text box, the time from the key press to the next frame. |

## Results

Measured 2026-12-07 in the cloud build machine: 4 cores, Linux, a virtual screen (xvfb) and **no graphics card**
(Chromium draws in software). Two runs:

| | Run 1 | Run 2 |
| --- | --- | --- |
| Open, first slide | 775 ms | 739 ms |
| Open, all 60 thumbnails | 907 ms | 795 ms |
| Switching slides, median / p95 / max | 31 / 44 / 44 ms | 32 / 113 / 149 ms |
| Scrolling thumbnails, frame median / p95 / max | 16.7 / 16.7 / 16.8 ms | 16.7 / 16.8 / 16.8 ms |
| Dragging, frame median / p95 / max | 16.7 / 16.8 / 50 ms | 16.7 / 16.7 / 50 ms |
| Typing, key to frame median / p95 / max | 5 / 14 / 15 ms | 7 / 15 / 16 ms |
| Elements on the page | 7,411 | 7,411 |
| JavaScript memory | 47 MB | 77 MB |

16.7 ms is one frame at 60 frames a second, so scrolling, dragging and typing kept up with the screen. The one
slow switch in run 2 (149 ms) is a slide whose picture had not been decoded yet.

**Decision:** thumbnails are not lazy-rendered. With these numbers it is not needed, and it would add a flash of
empty thumbnails while scrolling. Revisit if a real deck is slower (decks over about 150 slides, or many 4K pictures).

## Not measured here

- Windows on a real PC, with a graphics card and display scaling. Expected to be faster than these numbers, but
  only Tony's machine can show it. A rough check: open a large real deck, scroll the slide list, drag a picture.
- Playing video in the slide show (the audience window), and exporting large decks to PDF.
