import { describe, expect, it } from 'vitest'
import { isExternalLink } from '@core/links'

describe('links opened in the system default app (W13 C5)', () => {
  it('opens web pages and e-mail', () => {
    for (const u of ['https://example.org/a?b#c', 'http://example.org', 'mailto:someone@example.org', 'MAILTO:x@y.z']) expect(isExternalLink(u)).toBe(true)
  })
  it('never opens anything else', () => {
    for (const u of ['file:///C:/Windows/system32/calc.exe', 'javascript:alert(1)', 'ms-settings:', 'vscode://x', 'data:text/html,hi', '#slide-2', '', 'not a url']) expect(isExternalLink(u)).toBe(false)
  })
})
