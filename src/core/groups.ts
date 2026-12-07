import type { Component, GroupComponent, Slide } from './schema'

/**
 * The groups from the slide down to the group with this id, outermost first; empty if there is none.
 * Groups can sit inside groups, and the user can work inside any of them (double-click goes one level deeper).
 */
export function groupPath(slide: Pick<Slide, 'components'>, groupId: string | null): GroupComponent[] {
  if (groupId === null) return []
  const walk = (list: Component[], trail: GroupComponent[]): GroupComponent[] | null => {
    for (const c of list) {
      if (c.type !== 'group') continue
      if (c.id === groupId) return [...trail, c]
      const deeper = walk(c.children, [...trail, c])
      if (deeper) return deeper
    }
    return null
  }
  return walk(slide.components, []) ?? []
}

