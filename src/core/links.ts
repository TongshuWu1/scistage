/**
 * A link the app hands to the system's default app (browser, mail): web pages and e-mail only. Anything else
 * (file:, javascript:, custom schemes) is never opened from a slide or a page of the app.
 */
export function isExternalLink(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'mailto:'
  } catch {
    return false
  }
}
