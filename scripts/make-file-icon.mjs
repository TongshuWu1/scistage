// Makes build/file-icon.ico (the icon of .scistage files in Explorer) from build/file-icon.svg.
// Run by hand after changing the drawing: CHROMIUM_PATH=... node scripts/make-file-icon.mjs
// An .ico file is a small table followed by one PNG per size.
import { readFileSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright-core'

const svg = readFileSync(new URL('../build/file-icon.svg', import.meta.url), 'utf8')
const sizes = [16, 24, 32, 48, 64, 128, 256]
const path = process.env.CHROMIUM_PATH
const browser = await chromium.launch(path ? { executablePath: path, args: ['--no-sandbox'] } : {})
const pngs = []
for (const size of sizes) {
  const page = await browser.newPage({ viewport: { width: size, height: size } })
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`)
  pngs.push(await page.screenshot({ omitBackground: true }))
  await page.close()
}
await browser.close()

const header = Buffer.alloc(6)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(sizes.length, 4)
const table = Buffer.alloc(16 * sizes.length)
let offset = header.length + table.length
sizes.forEach((size, i) => {
  const at = i * 16
  table.writeUInt8(size === 256 ? 0 : size, at)
  table.writeUInt8(size === 256 ? 0 : size, at + 1)
  table.writeUInt16LE(1, at + 4)
  table.writeUInt16LE(32, at + 6)
  table.writeUInt32LE(pngs[i].length, at + 8)
  table.writeUInt32LE(offset, at + 12)
  offset += pngs[i].length
})
writeFileSync(new URL('../build/file-icon.ico', import.meta.url), Buffer.concat([header, table, ...pngs]))
console.log(`build/file-icon.ico: ${sizes.join(', ')} px`)
