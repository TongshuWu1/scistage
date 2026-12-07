import { useEffect, useState } from 'react'
import type { HtmlIdentity } from '@core/html'

/**
 * What an imported object's style really is (spec I 3.1): the Properties panel shows the **computed** value,
 * read from the drawn element, because the value may come from the deck's stylesheet, from a class, or from
 * an override on the object. A property the object sets itself is the override, marked in the panel.
 *
 * The slide being edited registers its shadow root here, so the panel can read from it without the Stage
 * and the dock having to know about each other.
 */

let host: HTMLElement | null = null
const listeners = new Set<() => void>()

/** The slide being edited tells the panel where its elements are. */
export function setEditedHost(el: HTMLElement | null): void {
  if (host === el) return
  host = el
  listeners.forEach((l) => l())
}

/** The drawn element of an object; ":root" is the slide's own element. */
export const editedElement = (id: string): HTMLElement | null => host?.shadowRoot?.querySelector<HTMLElement>(id === ':root' ? '[data-ss-root]' : `[data-ss-id="${CSS.escape(id)}"]`) ?? null

/** The computed value of a CSS property on the drawn object, or null when it is not drawn here. */
export function computedStyle(id: string, prop: string): string | null {
  const el = editedElement(id)
  if (!el) return null
  const v = getComputedStyle(el).getPropertyValue(prop)
  return v === '' ? null : v.trim()
}

/**
 * The computed values of these properties for one object, kept fresh: fonts arrive, the stylesheet is
 * edited, text reflows. Read a few times a second, which is often enough for a panel and costs little.
 */
export function useComputed(id: string | null, props: string[], watch: unknown): Record<string, string | null> {
  const key = props.join(',')
  const [values, setValues] = useState<Record<string, string | null>>({})
  useEffect(() => {
    const read = (): void => {
      const next: Record<string, string | null> = {}
      for (const p of key.split(',').filter(Boolean)) next[p] = id === null ? null : computedStyle(id, p)
      setValues((old) => (Object.keys(next).every((k) => old[k] === next[k]) && Object.keys(old).length === Object.keys(next).length ? old : next))
    }
    read()
    const timer = setInterval(read, 250)
    listeners.add(read)
    return () => {
      clearInterval(timer)
      listeners.delete(read)
    }
  }, [id, key, watch])
  return values
}

/** Does the object set this property itself (an override), rather than taking it from its classes? */
export const isOverride = (h: HtmlIdentity | undefined, prop: string): boolean => h?.style?.[prop] !== undefined
