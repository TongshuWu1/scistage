// Pixel comparison for the deck suite, done in a browser page (no image library needed): the share of pixels
// whose difference is clearly visible (luminance of the difference above 40 of 255), after scaling b to a's size.
import { readFileSync } from 'node:fs'

export async function comparer(context) {
  const page = await context.newPage()
  await page.setContent('<canvas id="a"></canvas><canvas id="b"></canvas>')
  return async (fileA, fileB) => {
    const a = `data:image/png;base64,${readFileSync(fileA).toString('base64')}`
    const b = `data:image/png;base64,${readFileSync(fileB).toString('base64')}`
    return page.evaluate(async ([a, b]) => {
      const load = (src) => new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = src })
      const [ia, ib] = await Promise.all([load(a), load(b)])
      const w = ia.naturalWidth, h = ia.naturalHeight
      const pixels = (img) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.drawImage(img, 0, 0, w, h); return x.getImageData(0, 0, w, h).data }
      const pa = pixels(ia), pb = pixels(ib)
      let n = 0
      for (let i = 0; i < pa.length; i += 4) {
        const l = 0.299 * Math.abs(pa[i] - pb[i]) + 0.587 * Math.abs(pa[i + 1] - pb[i + 1]) + 0.114 * Math.abs(pa[i + 2] - pb[i + 2])
        if (l > 40) n++
      }
      return Math.round((10000 * n) / (w * h)) / 100
    }, [a, b])
  }
}
