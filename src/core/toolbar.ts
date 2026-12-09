// The editor's toolbar when the window is too narrow for it (UI audit W6): whole tools move into More.

/** The order tools move into More when the toolbar is too narrow: from the right. Keys not listed never move. */
export type MoveOrder = readonly string[]

/**
 * Which tools move into More so the rest fit in `room` px. Each tool's width and the More button's are known.
 * Tools move in `order`; a separator stands between two neighbouring tools of different groups. Pure, for tests.
 */
export function toolsToMove(tools: { key: string; group: string; width: number; stays?: boolean }[], sepWidth: number, order: MoveOrder, room: number, moreWidth: number): string[] {
  const widthOf = (moved: Set<string>, more: boolean): number => {
    const left = tools.filter((t) => !moved.has(t.key))
    const seps = left.filter((t, i) => i > 0 && left[i - 1]!.group !== t.group).length
    return left.reduce((a, t) => a + t.width, 0) + seps * sepWidth + (more ? moreWidth : 0)
  }
  const moved = new Set<string>()
  if (widthOf(moved, false) <= room) return []
  for (const key of order) {
    const t = tools.find((x) => x.key === key)
    if (!t || t.stays) continue
    moved.add(key)
    if (widthOf(moved, true) <= room) break
  }
  return order.filter((k) => moved.has(k))
}
