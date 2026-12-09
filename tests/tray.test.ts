import { describe, expect, it } from 'vitest'
import { appKind, changesLine, closeAction, keepInTraySetting, trayChanges, trayMenu, trayModeActive, trayNoticeShownSetting, trayStatus, trayToast } from '../src/core/tray'

describe('tray mode (spec M4, R1)', () => {
  it('is on only when AI access AND the tray setting are on', () => {
    expect(trayModeActive({ aiAccess: true, keepInTray: true })).toBe(true)
    expect(trayModeActive({ aiAccess: true, keepInTray: false })).toBe(false)
    expect(trayModeActive({ aiAccess: false, keepInTray: true })).toBe(false)
    expect(trayModeActive({ aiAccess: false, keepInTray: false })).toBe(false)
  })
})

describe('what X does (R2, R6, R7)', () => {
  const all = [true, false]
  it('hides only in tray mode, when not quitting and not presenting', () => {
    for (const trayMode of all)
      for (const quitting of all)
        for (const presenting of all) {
          const want = trayMode && !quitting && !presenting ? 'hide' : 'close'
          expect(closeAction({ trayMode, quitting, presenting }), JSON.stringify({ trayMode, quitting, presenting })).toBe(want)
        }
  })
})

describe('the setting', () => {
  it('keepInTray is on by default on Windows and off only when switched off', () => {
    expect(keepInTraySetting(null, 'win32')).toBe(true)
    expect(keepInTraySetting('{not json', 'win32')).toBe(true)
    expect(keepInTraySetting('{"aiAccess":true}', 'win32')).toBe(true)
    expect(keepInTraySetting('{"keepInTray":true}', 'win32')).toBe(true)
    expect(keepInTraySetting('{"keepInTray":false}', 'win32')).toBe(false)
  })
  it('keepInTray is off by default on Linux (many desktops show no tray), but a stored choice wins', () => {
    expect(keepInTraySetting(null, 'linux')).toBe(false)
    expect(keepInTraySetting('{not json', 'linux')).toBe(false)
    expect(keepInTraySetting('{"aiAccess":true}', 'linux')).toBe(false)
    expect(keepInTraySetting('{"keepInTray":true}', 'linux')).toBe(true)
    expect(keepInTraySetting('{"keepInTray":false}', 'linux')).toBe(false)
  })
  it('the first-hide notice is remembered (R10)', () => {
    expect(trayNoticeShownSetting(null)).toBe(false)
    expect(trayNoticeShownSetting('{"trayNoticeShown":true}')).toBe(true)
    expect(trayNoticeShownSetting('{"trayNoticeShown":"yes"}')).toBe(false)
  })
})

describe('changes while in the tray (R9)', () => {
  it('counts AI changes between hide and show, and resets', () => {
    let s = { hidden: false, count: 0 }
    s = trayChanges(s, { type: 'change' })
    expect(s.count).toBe(0) // not hidden: not counted
    s = trayChanges(s, { type: 'hide' })
    s = trayChanges(s, { type: 'change' })
    s = trayChanges(s, { type: 'change' })
    expect(s).toEqual({ hidden: true, count: 2 })
    s = trayChanges(s, { type: 'show' })
    expect(s).toEqual({ hidden: false, count: 0 })
    s = trayChanges(s, { type: 'hide' })
    expect(s.count).toBe(0) // a new hide starts again
  })
  it('words', () => {
    expect(trayToast(1, 'Claude')).toBe('Claude made 1 change while SciStage was in the tray')
    expect(trayToast(3, 'Claude')).toBe('Claude made 3 changes while SciStage was in the tray')
    expect(changesLine(1)).toBe('1 change while in the tray')
  })
})

describe('tray menu (section 2)', () => {
  it('open, status, separator, quit; the changes line only while hidden with changes', () => {
    expect(trayMenu({ kinds: [], hidden: false, changes: 0 }).map((i) => i.label)).toEqual(['Open SciStage', 'No AI app connected', '', 'Quit SciStage'])
    expect(trayMenu({ kinds: ['desktop'], hidden: true, changes: 2 }).map((i) => i.label)).toEqual(['Open SciStage', 'Claude Desktop is connected', '2 changes while in the tray', '', 'Quit SciStage'])
    expect(trayMenu({ kinds: ['code'], hidden: false, changes: 2 }).map((i) => i.label)).toEqual(['Open SciStage', 'Claude Code is connected', '', 'Quit SciStage'])
    const m = trayMenu({ kinds: [], hidden: true, changes: 1 })
    expect(m.filter((i) => i.enabled).map((i) => i.kind)).toEqual(['open', 'quit'])
  })
  it('status: Claude Desktop wins over Claude Code, then any app', () => {
    expect(trayStatus(['code', 'desktop'])).toBe('Claude Desktop is connected')
    expect(trayStatus(['other'])).toBe('An AI app is connected')
  })
  it('app kind from the hello', () => {
    const isDesktop = (n: string | undefined): boolean => n === 'claude-ai'
    expect(appKind({ route: 'claude-desktop-config' }, 'claude-desktop-config', isDesktop)).toBe('desktop')
    expect(appKind({ mcpClient: 'claude-ai' }, 'x', isDesktop)).toBe('desktop')
    expect(appKind({ mcpClient: 'claude-code' }, 'x', isDesktop)).toBe('code')
    expect(appKind({ mcpClient: 'scistage-e2e' }, 'x', isDesktop)).toBe('other')
  })
})
