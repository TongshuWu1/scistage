# SciStage

A Windows desktop app for building interactive scientific presentations: editable LaTeX equations, click-by-click reveals and, later, experiment video and data plots that play on one shared clock.

**Status: early preview (v0.1).** Expect breaking changes.

## Install (Windows)

1. Open the [latest release](https://github.com/TongshuWu1/scistage/releases/latest).
2. Download **SciStage-Setup-x.y.z.exe** and run it. A setup wizard installs the app and adds Start menu and desktop shortcuts.
3. The installer is not code-signed yet, so Windows SmartScreen warns on first run: choose **More info**, then **Run anyway**.

When a newer version is released, the installed app shows a reminder bar with a **Download update** button. Nothing installs until you click it. You can also use **Help → Check for Updates…**.

A portable **.zip** is attached to each release too. It runs without installing, but does not update itself.

> Updates and downloads need the releases to be publicly readable. While this repository is private, only people with access can download, and the in-app update check finds nothing.

## What works today

The editor follows the habits of PowerPoint, Google Slides and Canva, so there is little to learn:

- **Layout:** slides on the left, the slide in the middle, a Format panel on the right, formatting in the toolbar
- **Direct editing:** click to select, drag to move, drag a handle to resize, double-click text to type. Objects snap to the slide centre and to each other, with guide lines (hold **Alt** to move freely).
- **Text and equations:** font, size, bold, italic, colour and alignment; LaTeX equations rendered with KaTeX
- **Slides:** Title, Title and content, and Blank layouts; duplicate, reorder and delete from the right-click menu; optional slide numbers
- **Animation:** set any object to appear with the slide or on click 1, 2, 3…
- **Undo and redo** for everything, plus cut, copy, paste and duplicate
- **Presenting:** fullscreen, with click, arrow keys, Space, Page Up/Down
- **Projects:** new, open and save a project folder (`project.json` plus `assets/`). Files are validated on open, saves are atomic, and closing with unsaved changes asks first.
- **Update reminders** from GitHub Releases

Not yet: images, video, plots, export to HTML/PDF, zoom, multi-select.

### Keyboard shortcuts

| Keys | Action |
| --- | --- |
| Ctrl+Z / Ctrl+Y | Undo / redo |
| Ctrl+X / C / V | Cut / copy / paste the selected object |
| Ctrl+D | Duplicate the selected object |
| Ctrl+Shift+D | Duplicate the slide |
| Ctrl+M | New slide |
| Delete | Delete the selected object |
| Arrow keys | Nudge the selected object by 10 px (Shift: 1 px) |
| Enter or F2 | Edit the selected text or equation |
| Ctrl+B / Ctrl+I | Bold / italic |
| Page Up / Page Down | Previous / next slide |
| F5 / Shift+F5 | Present from the beginning / from the current slide |
| Esc | Deselect, or leave the presentation |
| Ctrl+N / O / S | New / open / save |

## Develop

You need [Node.js 22 LTS](https://nodejs.org/) and Git.

```powershell
git clone https://github.com/TongshuWu1/scistage.git
cd scistage
npm install
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the app with live reload |
| `npm test` | Unit tests for the file format, click steps and editing helpers |
| `npm run typecheck` | TypeScript check |
| `npm run dist:win` | Builds the installer and zip into `dist/` without publishing (run on Windows) |

## Releasing a new version

1. Change `"version"` in `package.json` (for example to `0.1.1`), commit and push to `main`.
2. On GitHub, open **Actions → Release Windows installer → Run workflow**. (Pushing a tag such as `v0.1.1` starts it too.)

The **Release Windows installer** workflow then builds the setup wizard, the zip and `latest.yml`, and publishes them as a GitHub Release. Installed copies see the new version the next time they start.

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
src/core/      file format (Zod schema), click steps, editing helpers, undo history, snapping; no Electron or DOM code
src/main/      Electron main process: window, menus, native dialogs, file I/O, updater
src/preload/   the small API the page is allowed to call
src/renderer/  React UI: editor, slide stage, presenter
tests/         Vitest unit tests for src/core
build/         app icon
```

Security defaults: context isolation and the renderer sandbox are on, Node integration is off, the page cannot pass file paths to the main process, and navigation away from the app is blocked.

## License

Not chosen yet (planned: Apache 2.0 before the repository goes public).
