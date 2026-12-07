import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseDeck, type Deck } from '@core/schema'
import { sampleDeck } from '@core/sample'
import { buildPlayerHtml, deckAssets, fontFaceCss, jsonForScript, mimeOf, selfContainedProblems, type FontFile } from '@core/exportHtml'

const FAKE_TEMPLATE = '<!doctype html><html><head><title>x</title><!--scistage:head--><script type="module">console.log("player")</script><style>.a{color:red}</style></head><body><div id="root"></div><!--scistage:data--></body></html>'
const FONTS: FontFile[] = [
  { family: 'Source Sans 3 Variable', style: 'normal', weight: '200 900', format: 'woff2-variations', unicodeRange: 'U+0000-00FF', file: 'sans-latin.woff2' },
  { family: 'KaTeX_Main', style: 'normal', weight: '400', format: 'woff2', file: 'KaTeX_Main-Regular.woff2' }
]
const dataUri = (file: string): string => `data:font/woff2;base64,${Buffer.from(file).toString('base64')}`

const parsed = parseDeck(
  JSON.stringify({
    schemaVersion: 1,
    title: 'Talk <b>&</b> "quotes"',
    theme: { ...sampleDeck.theme, background: { kind: 'image', src: 'assets/theme-bg.png' } },
    slides: [
      {
        id: 's1',
        background: { kind: 'image', src: 'assets/bg.jpg' },
        notes: 'Closing tag test: </script><script>alert(1)</script> and <!-- a comment',
        components: [
          { id: 'i1', type: 'image', layout: { x: 0, y: 0, w: 9, h: 9 }, props: { src: 'assets/a.png' } },
          { id: 'v1', type: 'video', layout: { x: 0, y: 0, w: 9, h: 9 }, props: { src: 'assets/clip.mp4', poster: 'assets/poster.png' } },
          { id: 'g1', type: 'group', layout: { x: 0, y: 0, w: 9, h: 9 }, children: [{ id: 'i2', type: 'image', layout: { x: 0, y: 0, w: 9, h: 9 }, props: { src: 'assets/a.png' } }, { id: 'i3', type: 'image', layout: { x: 0, y: 0, w: 9, h: 9 }, props: { src: 'assets/inner.webp' } }] },
          { id: 't1', type: 'text', layout: { x: 0, y: 0, w: 9, h: 9 }, props: { content: [{ type: 'p', runs: [{ text: 'See https://example.org/paper and $& $1', link: 'https://example.org/paper' }] }] } }
        ]
      }
    ]
  })
)
if (!parsed.ok) throw new Error(parsed.error)
const deck: Deck = parsed.deck

const build = (template: string, singleFile: boolean): string =>
  buildPlayerHtml({
    template,
    deck,
    fontCss: fontFaceCss(FONTS, singleFile ? dataUri : (f) => `fonts/${f}`),
    katexCss: '.katex{font:normal 1.21em KaTeX_Main}',
    assets: singleFile ? deckAssets(deck).map((src) => ({ src, base64: Buffer.from(src).toString('base64') })) : [],
    singleFile
  })

describe('export to HTML', () => {
  it('finds every file the deck shows, once', () => {
    expect(deckAssets(deck).sort()).toEqual(['assets/a.png', 'assets/bg.jpg', 'assets/clip.mp4', 'assets/inner.webp', 'assets/poster.png', 'assets/theme-bg.png'])
    expect(deckAssets(sampleDeck)).toEqual([])
    expect(mimeOf('assets/clip.mp4')).toBe('video/mp4')
    expect(mimeOf('assets/a.png')).toBe('image/png')
  })

  it('keeps the deck intact and cannot be broken out of by its text', () => {
    const html = build(FAKE_TEMPLATE, true)
    // The notes contain "</script>": the page must still have exactly the script elements we wrote.
    expect(html.match(/<\/script>/g)!.length).toBe(1 + 1 + deckAssets(deck).length)
    expect(html).not.toContain('<script>alert(1)')
    const json = html.match(/<script type="application\/json" id="deck">([\s\S]*?)<\/script>/)![1]!
    const back = parseDeck(json)
    expect(back.ok).toBe(true)
    if (back.ok) expect(back.deck).toEqual(deck)
    expect(jsonForScript('{"a":"</script><!--"}')).not.toContain('<')
    expect(JSON.parse(jsonForScript('{"a":"</script><!--"}'))).toEqual({ a: '</script><!--' })
  })

  it('escapes the title and embeds each asset with its type', () => {
    const html = build(FAKE_TEMPLATE, true)
    expect(html).toContain('<title>Talk &lt;b&gt;&amp;&lt;/b&gt; &quot;quotes&quot;</title>')
    expect(html).toContain(`<script type="application/octet-stream" data-asset="assets/clip.mp4" data-mime="video/mp4">${Buffer.from('assets/clip.mp4').toString('base64')}</script>`)
    expect(html).toContain("font-family:'Source Sans 3 Variable'")
    expect(html).toContain('unicode-range:U+0000-00FF')
    expect(html).toContain('Content-Security-Policy')
  })

  it('refuses a template without markers and assets that are not base64', () => {
    expect(() => buildPlayerHtml({ template: '<html></html>', deck, fontCss: '', katexCss: '', assets: [], singleFile: true })).toThrow()
    expect(() => buildPlayerHtml({ template: FAKE_TEMPLATE, deck, fontCss: '', katexCss: '', assets: [{ src: 'assets/a.png', base64: '"><script>' }], singleFile: true })).toThrow()
  })

  it('leaves no asset:// address and nothing to fetch in a single file', () => {
    expect(selfContainedProblems(build(FAKE_TEMPLATE, true), { singleFile: true })).toEqual([])
  })

  it('uses only relative fonts/ and no embedded data in a folder export', () => {
    const html = build(FAKE_TEMPLATE, false)
    expect(selfContainedProblems(html, { singleFile: false })).toEqual([])
    expect(html).toContain('url(fonts/sans-latin.woff2)')
    expect(html).not.toContain('data-asset=')
    expect(html).not.toContain('Content-Security-Policy')
    // The same page would not pass as a single file.
    expect(selfContainedProblems(html, { singleFile: true })).not.toEqual([])
  })

  it('notices what must not be in an exported page', () => {
    const bad = (extra: string): string[] => selfContainedProblems(FAKE_TEMPLATE.replace('<!--scistage:head-->', extra), { singleFile: true })
    expect(bad('<img src="asset://local/assets/a.png">').length).toBeGreaterThan(0)
    expect(bad('<link rel="stylesheet" href="https://fonts.googleapis.com/css">').length).toBeGreaterThan(0)
    expect(bad('<style>@font-face{src:url(https://example.org/f.woff2)}</style>').length).toBeGreaterThan(0)
    expect(bad('<style>@import "x.css";</style>').length).toBeGreaterThan(0)
    expect(bad('<script src="player.js"></script>').length).toBeGreaterThan(0)
    expect(bad('<script>fetch("https://example.org/track")</script>').length).toBeGreaterThan(0)
    // XML namespaces inside the libraries are names, not requests.
    expect(bad('<script>const ns="http://www.w3.org/2000/svg"</script>')).toEqual([])
  })

  // The real player, when it has been built (npm run build). This is the check that matters for a release.
  const real = join(__dirname, '..', 'out', 'player')
  it.skipIf(!existsSync(join(real, 'player.html')))('the built player is self-contained and has no editor in it', () => {
    const template = readFileSync(join(real, 'player.html'), 'utf8')
    const fonts = JSON.parse(readFileSync(join(real, 'fonts.json'), 'utf8')) as FontFile[]
    const katexCss = readFileSync(join(real, 'katex.css'), 'utf8')
    const b64 = (f: string): string => `data:font/woff2;base64,${readFileSync(join(real, 'fonts', f)).toString('base64')}`
    const html = buildPlayerHtml({ template, deck, fontCss: fontFaceCss(fonts, b64), katexCss, assets: deckAssets(deck).map((src) => ({ src, base64: 'AAAA' })), singleFile: true })
    expect(selfContainedProblems(html, { singleFile: true })).toEqual([])
    // No text editor, no Electron bridge.
    expect(template).not.toMatch(/tiptap|ProseMirror expects|window\.scistage|ipcRenderer|contextBridge/)
    // The player is about 0.6 MB; with the text editor in it, it would be well over twice that.
    expect(template.length).toBeLessThan(900_000)
    // Latin, latin-ext and Greek for the three slide fonts, upright and italic, plus KaTeX's fonts.
    expect(fonts.filter((f) => f.family.startsWith('Source ')).length).toBe(18)
    expect(fonts.filter((f) => f.family.startsWith('KaTeX_')).length).toBe(20)
    expect(fonts.some((f) => f.unicodeRange?.includes('U+0370'))).toBe(true)
    const folder = buildPlayerHtml({ template, deck, fontCss: fontFaceCss(fonts, (f) => `fonts/${f}`), katexCss, assets: [], singleFile: false })
    expect(selfContainedProblems(folder, { singleFile: false })).toEqual([])
  })
})
