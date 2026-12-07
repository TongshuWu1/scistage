// Colour maths for the colour wheel: "#rrggbb" to and from hue, saturation and brightness.

/** h: 0 to 360 degrees; s and v: 0 to 1. */
export interface Hsv {
  h: number
  s: number
  v: number
}

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n))

/** "#rrggbb" (either case) as hue, saturation and brightness. Null when the text is not such a colour. */
export function hexToHsv(hex: string): Hsv | null {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  if (!m) return null
  const [r, g, b] = [m[1]!, m[2]!, m[3]!].map((x) => parseInt(x, 16) / 255) as [number, number, number]
  const max = Math.max(r, g, b)
  const d = max - Math.min(r, g, b)
  let h = 0
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h = (h * 60 + 360) % 360
  }
  return { h, s: max === 0 ? 0 : d / max, v: max }
}

/** Hue, saturation and brightness as "#rrggbb" in lower case. */
export function hsvToHex({ h, s, v }: Hsv): string {
  const hue = (((h % 360) + 360) % 360) / 60
  const sat = clamp01(s)
  const val = clamp01(v)
  const c = val * sat
  const x = c * (1 - Math.abs((hue % 2) - 1))
  const [r, g, b] = hue < 1 ? [c, x, 0] : hue < 2 ? [x, c, 0] : hue < 3 ? [0, c, x] : hue < 4 ? [0, x, c] : hue < 5 ? [x, 0, c] : [c, 0, x]
  const m = val - c
  return '#' + [r, g, b].map((n) => Math.round((n + m) * 255).toString(16).padStart(2, '0')).join('')
}

/** The hue (degrees, 0 at the top, clockwise) of a point seen from the middle of the ring. */
export function hueAt(dx: number, dy: number): number {
  return (Math.atan2(dx, -dy) * 180) / Math.PI + (dx < 0 ? 360 : 0)
}

/**
 * The items whose colours can be told apart, in their order: an item is left out when an earlier
 * one has a colour within `tolerance` of it on every channel (0 to 255). Colours that are not
 * "#rrggbb" are only compared as text.
 */
export function distinctColors<T>(items: readonly T[], colorOf: (item: T) => string, tolerance = 8): T[] {
  const rgb = (hex: string): [number, number, number] | null => {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
    return m ? [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)] : null
  }
  const kept: T[] = []
  for (const item of items) {
    const c = colorOf(item)
    const a = rgb(c)
    const same = kept.some((k) => {
      const other = colorOf(k)
      const b = rgb(other)
      return a && b ? a.every((v, i) => Math.abs(v - b[i]!) <= tolerance) : other.toLowerCase() === c.toLowerCase()
    })
    if (!same) kept.push(item)
  }
  return kept
}
