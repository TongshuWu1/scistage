# SciStage

A Windows desktop app for building interactive scientific presentations: editable LaTeX equations, click-by-click reveals and, later, experiment video and data plots that play on one shared clock.

**Status: early skeleton (v0.0.1).** Expect breaking changes.

## What works today

- One or more slides on a fixed 1920 × 1080 canvas that scales to the window
- Text boxes and LaTeX equations (rendered with KaTeX), edited in the right-hand panel
- "Appears on click" per object, with a presenter mode: **F5** to start, **→ / Space / click** for next, **←** for back, **Esc** to exit
- Save and open a project folder (`project.json` plus `assets/`). Files are validated on open, and saves are atomic.

Not yet: drag and resize on the canvas, undo/redo, images, video, plots, export.

## Run it on Windows

You need [Node.js 22 LTS](https://nodejs.org/) and Git.

```powershell
git clone https://github.com/TongshuWu1/scistage.git
cd scistage
npm install
npm run dev
```

`npm run dev` opens the app with live reload. To try the example project, choose **Open…** and select `examples/drone-cable`.

Other commands:

| Command | What it does |
| --- | --- |
| `npm test` | Unit tests for the file format, click steps and editing helpers |
| `npm run typecheck` | TypeScript check |
| `npm run dist:win` | Builds a Windows installer (`dist/SciStage Setup <version>.exe`) |

The installer is unsigned, so Windows SmartScreen will warn on first run: choose **More info**, then **Run anyway**.

## Releasing

Push a tag such as `v0.1.0`. The `Release Windows installer` workflow builds the `.exe` and attaches it to a GitHub Release.

## Project file format

A project is a folder:

```
my-talk/
  project.json   slides and objects (schemaVersion 1)
  assets/        images and media (used from a later version)
```

`project.json` is plain JSON, so you can write or edit it by hand or with a coding agent; the app checks it against the schema in `src/core/schema.ts` when it opens.

## Layout

```
src/core/      file format (Zod schema), click-step logic, editing helpers; no Electron or DOM code
src/main/      Electron main process: window, native dialogs, file I/O
src/preload/   the small API the page is allowed to call (open/save)
src/renderer/  React UI: editor, slide stage, presenter
tests/         Vitest unit tests for src/core
```

Security defaults: context isolation and the renderer sandbox are on, Node integration is off, the page cannot pass file paths to the main process, and navigation away from the app is blocked.

## License

Not chosen yet (planned: Apache 2.0 before the repository goes public).
