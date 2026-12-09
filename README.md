# SciStage

A desktop app for Windows and Linux for building interactive scientific presentations: editable LaTeX equations, click-by-click reveals and, later, experiment video and data plots that play on one shared clock.

**Status: early preview (v0.1).** Expect breaking changes.

## Install (Windows)

1. Open the [latest release](https://github.com/TongshuWu1/scistage/releases/latest).
2. Download **SciStage-Setup-x.y.z.exe** and run it. A setup wizard installs the app and adds Start menu and desktop shortcuts.
3. The installer is not code-signed yet, so Windows SmartScreen warns on first run: choose **More info**, then **Run anyway**.

When a newer version is released, the installed app shows a reminder bar with a **Download update** button. Nothing installs until you click it. You can also use **Help → Check for Updates…**.

A portable **.zip** is attached to each release too. It runs without installing, but does not update itself.

## Install (Linux, x64)

Each release also has two Linux downloads. Both update themselves the same way as on Windows.

- **SciStage-x.y.z-linux-amd64.deb** for Ubuntu, Debian and their relatives: `sudo apt install ./SciStage-x.y.z-linux-amd64.deb`. It adds SciStage to the app menu and opens `.scistage` files. Installing an update asks for your password.
- **SciStage-x.y.z-linux-x86_64.AppImage** for any distribution: make it executable (`chmod +x SciStage-*.AppImage`) and run it. It needs the FUSE 2 library, which Ubuntu 22.04 and later leave out: without it the AppImage only prints a FUSE error. Install it with `sudo apt install libfuse2` (on Ubuntu 24.04 and later the package is `libfuse2t64`). Keep it in one place: the Claude connection remembers where the file is. On Ubuntu 24.04 and later, AppImages of Chromium-based apps are blocked by the system's sandbox rules unless started with `--no-sandbox`, so the .deb is the better choice there.

Claude Desktop has no official Linux version, so on Linux SciStage connects to Claude Code (**Help → Connect an AI app…** gives the command). The tray icon needs a desktop with a system tray (on GNOME, the AppIndicator extension); without one, start SciStage again to bring back a window you closed while AI access was on.

## What works today

The editor follows the habits of PowerPoint, Google Slides and Canva, so there is little to learn:

- **Layout:** slides on the left, the slide in the middle, a Format panel on the right, and a text formatting row that appears while text is selected
- **Direct editing:** click to select, drag to move, drag a handle to resize, double-click text to type. Objects snap to the slide centre and to each other, with guide lines (hold **Alt** to move freely).
- **Text and equations:** format single words or whole boxes (font, size, bold, italic, underline, strikethrough, superscript, subscript, colour, highlight); bulleted and numbered lists with Tab to indent; alignment, line spacing and vertical position; inline math by typing `$...$`; links to web pages or to another slide; text that shrinks to fit or boxes that grow with the text; pasted text keeps paragraphs, lists, bold and italic and drops other styling. Standalone LaTeX equations are rendered with KaTeX
- **Images and video:** insert from the Insert menu or toolbar, drag files in from Explorer, or paste a screenshot with Ctrl+V. Double-click a picture to crop it; drag a corner to resize in proportion (hold **Shift** to change the shape). Video (mp4, webm) can autoplay, loop, be trimmed to a start and stop time, and is played or paused with a click while presenting.
- **Shapes and lines:** rectangles, rounded rectangles, ellipses, triangles, diamonds and chevrons with fill, outline and text inside (select a shape and type); lines and arrows with draggable ends. Pick one from Insert or the toolbar, then drag on the slide. **Shift** draws a square or circle, or keeps a line at 45° steps.
- **Several objects at once:** Shift- or Ctrl-click, drag a box around objects, or Ctrl+A. Move, nudge, copy, delete and format them together; align them, space them evenly, group them (Ctrl+G) and change their stacking order from the Arrange menu. Double-click a group to edit inside it, Esc to leave.
- **Themes and backgrounds:** four built-in themes (Clean Light, Clean Dark, Warm Paper, High Contrast) under **Design**, each editable; colours picked from the theme follow it when you switch; one colour picker everywhere with theme colours, recent colours and any colour; slide backgrounds as a colour, gradient or picture, with "Apply to all slides". Source Sans 3, Source Serif 4 and Source Code Pro ship inside the app ([licences](licenses/README.md)), and common Windows fonts can be chosen too
- **Slides:** Title, Title and content, and Blank layouts; duplicate, reorder and delete from the right-click menu; sections (right-click a slide, **Start a section here…**) that can be folded in the slide list; a footer with your own text and the slide number, which can be hidden on any slide
- **Animation:** the strip under the slide lists its clicks: **Start**, 1, 2, 3… Pick a click and whatever you draw then appears on that click; move or recolour something that is already there and it moves or changes colour on that click, animated in the slide show and in the exported web page. The **Animation** tab says when an object appears and leaves and with which effect (fade, fly, zoom, wipe, draw), adds a pulse, flash, spin or shake on a click, and lists the build order of the selected click: drag to reorder, start with or after the one before, pick a curve, stagger. A text box can show its paragraphs one by one. The same effects play on the objects of an imported HTML slide: a move there is a shift, so the page's own layout stays as it is. **Play click** previews it on the slide. **Timeline** (or **T** with a click picked) opens a drawer under the slide with one block per animation of the click: drag a block to start it earlier or later, drag its right edge to make it longer or shorter (edges settle on a 50 ms grid and on other blocks' edges; hold **Alt** to place them freely), select several to stagger them, align their starts or give them the same length, and drag the playhead on the ruler to see any moment of the click on the slide (**Space** plays on from there, **Esc** goes back to the end of the click). A move made on a click shows its way on the slide as a dotted line when the object is selected: drag the line to bend it, drag the two round handles to shape the bend, and right-click it to straighten it or to make the object turn along it. **Edit curve…** next to the curves opens a small graph with two handles for a rhythm of your own; **Save as…** keeps it under a name in the presentation, for every animation to pick; right-click a saved curve to rename or delete it. Objects that are not on the slide at the picked click are drawn faint. Any object can also be set to appear with the slide or on a click in the Animation tab.
- **Undo and redo** for everything, plus cut, copy, paste and duplicate
- **Speaker notes:** a notes box under each slide; drag its top edge to resize
- **Presenting:** fullscreen, with click, arrow keys, Space, Page Up/Down (so clickers work), Home/End, a slide number then Enter, and B or W for a black or white screen. With a second screen, the slides fill that screen and the SciStage window becomes a presenter view with the current slide, the next step, your notes, a timer and the clock. With one screen, Alt+P opens the presenter view in a window. Videos play on the audience screen only, and a video can keep one of its frames as a poster. **Presentation → Controls while presenting** picks how the on-screen controls look: Minimal (a small pill), Bar (a bar with progress per slide or per section, like a lecture deck), Line (a thin progress line) or None, or **Custom…** to write your own in HTML and CSS (no scripts: buttons use `data-action="next"` and texts `data-show="count"`, and anything that could run code or load from the web is removed and reported); they show when the mouse moves and are never printed
- **Export to a web page:** **File → Export → Single HTML File…** writes one `.html` file with the slides, pictures, video and fonts inside. It opens in any modern browser with a double-click, with no internet and without SciStage, and can be emailed or put on a website. Arrow keys, Space or a click move through it, **F** is full screen, **N** shows the notes, and adding `#7` to the address opens slide 7. A presentation that would be larger than about 100 MB can be exported as a folder instead
- **Export to PDF and pictures:** **File → Export → PDF…** makes one page per slide, or one page per click for slides that build up, at the slide's exact shape with the fonts inside. **File → Export → PNG Images…** writes one 1920 × 1080 picture per slide (`talk-01.png`, `talk-02.png`…). A video appears as its poster or its first frame
- **Dark interface:** the app itself is always dark. Slides always look the way their own theme says
- **Presentations:** a Home screen with your recent presentations. A new presentation gets its own folder in `Documents\SciStage` right away, and every change is saved by itself a moment later (there is no Save command). Renaming the title renames the folder. If the file is changed by another program, SciStage asks which version to keep and keeps the other one too. Files are validated on open and written atomically.
- **Opening from Explorer:** the installer registers `.scistage` files, so a double-click opens the presentation. Only one SciStage window runs: opening another file switches to it, after the open one has been saved.
- **Versions:** Ctrl+S keeps a numbered version (V1, V2, …) with an optional description, and a version can be marked as a named milestone. SciStage also keeps automatic versions while you work and thins the old ones. The Versions panel (click the saved state in the top bar) lets you look at any version read-only, restore it, or save it as a new presentation. Restoring never deletes anything: it adds a new version on top.
- **Update reminders** from GitHub Releases
- **Claude inside SciStage (MCP):** **Help → Connect an AI App…** lets Claude Desktop or Claude Code edit the open presentation while you watch. It is off until you turn it on. Claude reads the slides, looks at pictures of them, checks them for problems (text that does not fit, objects off the slide, small or hard-to-read text) and changes them through the same commands as the menus: each change is one step you can undo, listed under **View → AI Activity** with "Undo everything since Claude connected". The chip in the top bar shows when Claude is connected and has **Stop**. Claude can add pictures it makes (such as an SVG diagram), and pictures or videos from your PC once you allow their folder (asked per folder, "Allow this time" or "Always allow this folder"; the allowed folders are listed in the Connect dialog). Files are always copied into the presentation. Claude cannot open other files or run code. The connection is a local pipe with a secret that is new at every start; nothing goes through the internet except what the AI app itself sends.

Not yet: plots, zoom.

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
| Ctrl+B / Ctrl+I / Ctrl+U | Bold / italic / underline |
| Ctrl+Shift+8 / Ctrl+Shift+7 | Bulleted / numbered list (while typing) |
| Tab / Shift+Tab | Indent / outdent a list item (while typing) |
| Page Up / Page Down | Previous / next slide |
| F5 / Shift+F5 | Present from the beginning / from the current slide |
| Esc | Deselect, or leave the presentation |
| While presenting: number, Enter | Go to that slide |
| While presenting: B or . / W | Black / white screen |
| While presenting: Alt+P | Presenter view in a window (one screen) |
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
| `npm run check:colors` | Fails if an interface colour is written outside `src/renderer/src/theme/` (the app's look is defined by the tokens there) |
| `npm run build` | Builds the app and the player used by HTML export into `out/` |
| `npm run e2e` | End-to-end tests in `e2e/`: they start the built app and drive it like a user (run `npm run build` first; on Linux without a screen use `xvfb-run -a npm run e2e`). Set `CHROMIUM_PATH` to an installed Chrome or Edge for the checks that open exported files in a browser |
| `node e2e/mcpcompat.e2e.mjs` | Opt-in: the AI connection across versions, since Claude Desktop keeps its own copy of the bridge. Build an older release in a second checkout (`git worktree add ../old v0.23.22`, `npm ci`, `npm run build` there). Old bridge with this app: `SCISTAGE_COMPAT=old-bridge SCISTAGE_BRIDGE=../old/resources/mcp/scistage-mcp.js xvfb-run -a node e2e/mcpcompat.e2e.mjs`. This bridge with the old app: copy the file into `../old/e2e/`, then run it there with `SCISTAGE_COMPAT=old-app SCISTAGE_BRIDGE=<this checkout>/resources/mcp/scistage-mcp.js`. Without the two variables it is skipped |
| `npm run e2e:smoke` | The smoke set of end-to-end tests that pull requests run on CI (about 3 minutes). Pushes to `main` and releases run every test. Not in the smoke set: animation, commands, controls, curves, flowedit, hardening, home, importDialog, importWalks, interactions, large-deck, layouts, lock, mcp, motion, objects, paths, properties, roundtrip, timeline, versions |
| `npm run e2e:decks` | Opt-in tests on real HTML decks that are not in the repository: the release gate on the RL deck, re-import round trip, import walks, import honesty. Set `SCISTAGE_RL_DECK` to the deck's .html and `SCISTAGE_SAMPLE_DECKS` to a folder of sample decks; a test whose deck is not set is skipped with a message. Takes about 15 minutes |
| `npm run e2e:strict` | Opt-in, by hand before a release bundle (not on CI): every end-to-end test (or the ones named, as with `npm run e2e`) on React's development build, where StrictMode mounts the page twice and runs each effect twice. A test that fails only here points at an effect that does not clean up after itself. It builds first and rebuilds normally at the end, so `out/` never keeps the development build. On Linux without a screen: `xvfb-run -a npm run e2e:strict`. Takes about as long as `npm run e2e` |
| `npm run dist:win` | Builds the installer and zip into `dist/` without publishing (run on Windows) |
| `npm run dist:linux` | Builds the AppImage and .deb into `dist/` without publishing (run on Linux) |

### Before opening a pull request

CI runs only the smoke set on a pull request, so it does not cover every area. Before you open one, run the end-to-end tests of the area you changed, for example `npm run e2e -- flowedit` after changing how flow layouts drag, `npm run e2e -- motion timeline triggers` after changing playback or animations, or `npm run e2e -- htmlImport importWalks roundtrip` after changing the importer. Say in the pull request which ones you ran. Changes to import or export also run `npm run e2e:decks` when the decks are at hand.

## Releasing a new version

Change `"version"` in `package.json` (for example to `0.2.2`), commit and push to `main`.

The **Release installers** workflow runs on every push to `main`. When the version in `package.json` has no GitHub Release yet, it builds the setup wizard, the zip and `latest.yml`, and publishes them; then a Linux job adds the AppImage, the .deb and `latest-linux.yml` to the same release. Installed copies see the new version the next time they start. Pushes that do not change the version publish nothing.

## Presentation file format

A presentation is a folder:

```
My talk/
  My talk.scistage   slides and objects (JSON, schemaVersion 6)
  assets/            images and video, copied in when you insert them
  .scistage/         SciStage's own files (thumbnail, automatic versions); hidden on Windows
```

Media files are copied into `assets/` and named by a short content hash plus the original name (for example `assets/3f9a1c2e-robot.png`), so the same file is stored once and a presentation folder can be moved or zipped as a whole. The app only ever shows files from that folder. Saving never deletes files from `assets/`.

The `.scistage` file is plain JSON, so you can write or edit it by hand or with a coding agent; the app checks it against the schema in `src/core/schema.ts` when it opens. If it changes while the presentation is open in SciStage, the app notices before its next save and asks which version to keep.

Older projects kept the deck in `project.json`. Opening one (File > Open, file type "Older projects") converts it: the deck moves to `<folder name>.scistage` and the old file is kept as `project.json.old`.

## Layout

```
src/core/      file format (Zod schema), click steps, editing helpers, undo history, snapping; no Electron or DOM code
               commands.ts: every change to a presentation is a named, checked command (objects.update, slides.add, …);
               the app's menus, shortcuts and mouse edits all go through them
src/main/      Electron main process: window, menus, native dialogs, file I/O, updater
src/preload/   the small API the page is allowed to call
src/renderer/  React UI: editor, slide stage, presenter
tests/         Vitest unit tests for src/core
build/         app icon
```

Security defaults: context isolation and the renderer sandbox are on, Node integration is off, the page cannot pass file paths to the main process, and navigation away from the app is blocked.

## License

[Apache License 2.0](LICENSE). Copyright 2026 Tongshu Wu.
