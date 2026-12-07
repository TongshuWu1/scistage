// Pixel comparison for the deck suite, done in a browser page (no image library needed): the share of pixels
// whose difference is clearly visible (luminance of the difference above 40 of 255), after scaling b to a's size.
// Boxes are given in slide units (a 1600 x 900 slide) and scaled to the picture:
//   mask: leave these boxes out (a live demo), the share is of the pixels left;
//   only: look inside this one box alone.
// blank(file, box) is the share of pixels in the box that differ visibly from the box's most common colour.
import { readFileSync } from 'node:fs'

const SLIDE_W = 1600

export async function comparer(context) {
  const page = await context.newPage()
  await page.setContent('<canvas id="a"></canvas><canvas id="b"></canvas>')
  const url = (f) => `data:image/png;base64,${readFileSync(f).toString('base64')}`
  const run = (a, b, opts) =>
    page.evaluate(
      async ([a, b, opts, SLIDE_W]) => {
        const load = (src) => new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = src })
        const ia = await load(a)
        const w = ia.naturalWidth, h = ia.naturalHeight, k = w / SLIDE_W
        const pixels = (img) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.drawImage(img, 0, 0, w, h); return x.getImageData(0, 0, w, h).data }
        const inBox = (r, x, y) => x >= r.x * k && x < (r.x + r.width) * k && y >= r.y * k && y < (r.y + r.height) * k
        const counted = (x, y) => (opts.only ? inBox(opts.only, x, y) : true) && !(opts.mask ?? []).some((r) => inBox(r, x, y))
        const pa = pixels(ia)
        let n = 0, all = 0
        if (b === null) {
          // blank: differences from the most common colour (in steps of 16 per channel)
          const seen = new Map()
          for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (counted(x, y)) { const i = 4 * (y * w + x); const key = (pa[i] >> 4) * 256 + (pa[i + 1] >> 4) * 16 + (pa[i + 2] >> 4); seen.set(key, (seen.get(key) ?? 0) + 1) }
          const top = [...seen].sort((p, q) => q[1] - p[1])[0][0]
          const base = [((top >> 8) & 15) * 16 + 8, ((top >> 4) & 15) * 16 + 8, (top & 15) * 16 + 8]
          for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            if (!counted(x, y)) continue
            const i = 4 * (y * w + x); all++
            if (0.299 * Math.abs(pa[i] - base[0]) + 0.587 * Math.abs(pa[i + 1] - base[1]) + 0.114 * Math.abs(pa[i + 2] - base[2]) > 40) n++
          }
        } else {
          const pb = pixels(await load(b))
          for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            if (!counted(x, y)) continue
            const i = 4 * (y * w + x); all++
            if (0.299 * Math.abs(pa[i] - pb[i]) + 0.587 * Math.abs(pa[i + 1] - pb[i + 1]) + 0.114 * Math.abs(pa[i + 2] - pb[i + 2]) > 40) n++
          }
        }
        return all ? Math.round((10000 * n) / all) / 100 : 0
      },
      [a, b, opts, SLIDE_W],
    )
  const diff = (fileA, fileB, opts = {}) => run(url(fileA), url(fileB), opts)
  diff.blank = (file, box) => run(url(file), null, { only: box })
  return diff
}
