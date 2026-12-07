# Third-party licences

SciStage ships these fonts inside the app so slides look the same on every computer.
They are licensed under the SIL Open Font License 1.1, which allows bundling and embedding.

| Font | Licence text |
| --- | --- |
| Source Sans 3 | [source-sans-3-OFL.txt](source-sans-3-OFL.txt) |
| Source Serif 4 | [source-serif-4-OFL.txt](source-serif-4-OFL.txt) |
| Source Code Pro | [source-code-pro-OFL.txt](source-code-pro-OFL.txt) |

The font files come from the `@fontsource-variable` npm packages.

The app's own interface (not the slides) uses:

| What | Licence | Text |
| --- | --- | --- |
| Inter, the interface font | SIL Open Font License 1.1 | [inter-OFL.txt](inter-OFL.txt) |
| Space Grotesk, for the word "SciStage" | SIL Open Font License 1.1 | [space-grotesk-OFL.txt](space-grotesk-OFL.txt) |
| Lucide icons | ISC | [lucide-ISC.txt](lucide-ISC.txt) |

They come from the `@fontsource-variable/inter`, `@fontsource/space-grotesk` and `lucide-react` npm packages.

## Libraries

Every npm package whose code ships inside SciStage is listed in [libraries.json](libraries.json), with all their
licence texts in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt). Help > About shows both. They are written by
`node scripts/collect-licenses.mjs`: run it after adding or updating a dependency. Chromium's own notices ship with
Electron as `LICENSES.chromium.html` in the install folder.

The AI connector (Help > Connect an AI App…, a separate small program that Claude Desktop or Claude Code runs)
has these packages built into it: the MCP TypeScript SDK, Ajv, ajv-formats, Zod, fast-deep-equal and
json-schema-traverse (MIT) and fast-uri (BSD-3-Clause). Their licence texts are in [mcp-bridge-NOTICES.txt](mcp-bridge-NOTICES.txt).
