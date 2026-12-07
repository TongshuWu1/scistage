/**
 * Spec I 6.3 step 8, the check of an imported deck against the original: how many pixels of a slide
 * as SciStage draws it differ from the original's screenshot, and a side-by-side picture with the
 * differing areas outlined. Pure functions over raw BGRA bitmaps (Electron's nativeImage.toBitmap()).
 */

/** Pixels whose colour differs by more than this in any channel count as different (antialiasing stays under it). */
export const CHANNEL_TOLERANCE = 40
/** A slide differs when more than this share of its pixels does (spec I 6.3 step 8: 0.5 %). */
export const PIXEL_LIMIT = 0.005
/** Size of the squares differences are grouped in, for the outlines. */
const CELL = 16

export interface Bitmap {
  width: number
  height: number
  /** BGRA, 4 bytes per pixel, rows top to bottom. */
  data: Uint8Array
}

export interface PixelDiff {
  /** Share of pixels that differ, 0 to 1. */
  differs: number
  /** Areas of difference, in pixels, merged from neighbouring squares. */
  boxes: { x: number; y: number; w: number; h: number }[]
}

/** Compare two pictures of the same size. A size mismatch counts as completely different. */
export function comparePixels(a: Bitmap, b: Bitmap, tolerance = CHANNEL_TOLERANCE): PixelDiff {
  if (a.width !== b.width || a.height !== b.height) return { differs: 1, boxes: [{ x: 0, y: 0, w: a.width, h: a.height }] }
  const { width, height } = a
  const cols = Math.ceil(width / CELL)
  const rows = Math.ceil(height / CELL)
  const cells = new Uint8Array(cols * rows)
  let bad = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      if (Math.abs(a.data[i]! - b.data[i]!) > tolerance || Math.abs(a.data[i + 1]! - b.data[i + 1]!) > tolerance || Math.abs(a.data[i + 2]! - b.data[i + 2]!) > tolerance) {
        bad++
        cells[Math.floor(y / CELL) * cols + Math.floor(x / CELL)] = 1
      }
    }
  }
  return { differs: width * height === 0 ? 0 : bad / (width * height), boxes: groupCells(cells, cols, rows, width, height) }
}

/** Neighbouring squares with differences, joined into boxes. */
function groupCells(cells: Uint8Array, cols: number, rows: number, width: number, height: number): PixelDiff['boxes'] {
  const seen = new Uint8Array(cells.length)
  const boxes: PixelDiff['boxes'] = []
  for (let start = 0; start < cells.length; start++) {
    if (!cells[start] || seen[start]) continue
    let minX = cols
    let minY = rows
    let maxX = -1
    let maxY = -1
    const stack = [start]
    seen[start] = 1
    while (stack.length > 0) {
      const c = stack.pop()!
      const cx = c % cols
      const cy = Math.floor(c / cols)
      minX = Math.min(minX, cx)
      minY = Math.min(minY, cy)
      maxX = Math.max(maxX, cx)
      maxY = Math.max(maxY, cy)
      // Squares touching, also across one empty square, belong together.
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = cx + dx
          const ny = cy + dy
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue
          const n = ny * cols + nx
          if (cells[n] && !seen[n]) {
            seen[n] = 1
            stack.push(n)
          }
        }
      }
    }
    const x = minX * CELL
    const y = minY * CELL
    boxes.push({ x, y, w: Math.min(width, (maxX + 1) * CELL) - x, h: Math.min(height, (maxY + 1) * CELL) - y })
  }
  return boxes
}

/** The original on the left, SciStage's drawing on the right, with the differing areas outlined on both. */
export function sideBySide(original: Bitmap, ours: Bitmap, boxes: PixelDiff['boxes']): Bitmap {
  const gap = 16
  const width = original.width + gap + ours.width
  const height = Math.max(original.height, ours.height)
  const data = new Uint8Array(width * height * 4)
  // A neutral grey behind everything.
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 0x80
    data[i + 1] = 0x80
    data[i + 2] = 0x80
    data[i + 3] = 0xff
  }
  const paste = (src: Bitmap, left: number): void => {
    for (let y = 0; y < src.height; y++) {
      const from = y * src.width * 4
      data.set(src.data.subarray(from, from + src.width * 4), (y * width + left) * 4)
    }
  }
  paste(original, 0)
  paste(ours, original.width + gap)
  const red = (x: number, y: number): void => {
    if (x < 0 || y < 0 || x >= width || y >= height) return
    const i = (y * width + x) * 4
    data[i] = 0x20 // B
    data[i + 1] = 0x20 // G
    data[i + 2] = 0xe0 // R
    data[i + 3] = 0xff
  }
  for (const left of [0, original.width + gap]) {
    for (const b of boxes) {
      for (let t = 0; t < 3; t++) {
        for (let x = b.x - t; x < b.x + b.w + t; x++) {
          red(left + x, b.y - t)
          red(left + x, b.y + b.h - 1 + t)
        }
        for (let y = b.y - t; y < b.y + b.h + t; y++) {
          red(left + b.x - t, y)
          red(left + b.x + b.w - 1 + t, y)
        }
      }
    }
  }
  return { width, height, data }
}
