// "Download updates automatically" (setupUpdater in src/main/updater.ts) with a faked electron-updater.
import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const fake = vi.hoisted(() => ({ updater: null as unknown as FakeUpdater }))
type FakeUpdater = EventEmitter & { autoDownload: boolean; autoInstallOnAppQuit: boolean; checkForUpdates: ReturnType<typeof vi.fn>; downloadUpdate: ReturnType<typeof vi.fn>; quitAndInstall: ReturnType<typeof vi.fn> }

vi.mock('electron', () => ({ app: { isPackaged: true } }))
vi.mock('electron-updater', () => ({
  default: {
    get autoUpdater() {
      return fake.updater
    }
  }
}))


function newFake(): FakeUpdater {
  const u = new EventEmitter() as FakeUpdater
  u.autoDownload = true
  u.autoInstallOnAppQuit = false
  u.checkForUpdates = vi.fn(() => Promise.resolve({}))
  u.downloadUpdate = vi.fn(() => Promise.resolve([]))
  u.quitAndInstall = vi.fn()
  return u
}

function setup(auto: boolean) {
  const sent: unknown[] = []
  const win = { webContents: { send: (_c: string, s: unknown) => sent.push(s) } }
  const onReady = vi.fn()
  const up = setupUpdater(() => win as never, onReady, () => auto)
  return { up, sent, onReady }
}

// updater.ts takes electron-updater's autoUpdater once, when it loads: one fake, reset before each test.
fake.updater = newFake()
const { setupUpdater } = await import('../src/main/updater')

describe('setupUpdater', () => {
  beforeEach(() => {
    const u = fake.updater
    u.removeAllListeners()
    Object.assign(u, { autoDownload: true, autoInstallOnAppQuit: false, checkForUpdates: vi.fn(() => Promise.resolve({})), downloadUpdate: vi.fn(() => Promise.resolve([])), quitAndInstall: vi.fn() })
  })

  it('never downloads by itself through electron-updater, and installs at quit', () => {
    setup(true)
    expect(fake.updater.autoDownload).toBe(false)
    expect(fake.updater.autoInstallOnAppQuit).toBe(true)
  })

  it('on: a background check that finds a version downloads it, and the ready update does not bring the window back', () => {
    const { up, sent, onReady } = setup(true)
    up.check(false)
    fake.updater.emit('update-available', { version: '9.9.9' })
    expect(fake.updater.downloadUpdate).toHaveBeenCalledTimes(1)
    fake.updater.emit('update-downloaded', {})
    expect(sent.at(-1)).toEqual({ state: 'ready', version: '9.9.9' })
    expect(onReady).not.toHaveBeenCalled()
  })

  it('on: a check by hand also downloads, and the ready update brings the window back', () => {
    const { up, onReady } = setup(true)
    up.check(true)
    fake.updater.emit('update-available', { version: '9.9.9' })
    expect(fake.updater.downloadUpdate).toHaveBeenCalledTimes(1)
    fake.updater.emit('update-downloaded', {})
    expect(onReady).toHaveBeenCalledTimes(1)
  })

  it('off: a background check only says a version is there, as before', () => {
    const { up, sent, onReady } = setup(false)
    up.check(false)
    fake.updater.emit('update-available', { version: '9.9.9' })
    expect(sent.at(-1)).toEqual({ state: 'available', version: '9.9.9' })
    expect(fake.updater.downloadUpdate).not.toHaveBeenCalled()
    // The person clicks Download: when it is ready, the window comes back for "Restart and install".
    up.download()
    expect(fake.updater.downloadUpdate).toHaveBeenCalledTimes(1)
    fake.updater.emit('update-downloaded', {})
    expect(onReady).toHaveBeenCalledTimes(1)
  })
})

describe('autoUpdateSetting', async () => {
  const { autoUpdateSetting } = await import('../src/core/appearance')
  it('is on unless turned off', () => {
    expect(autoUpdateSetting(null)).toBe(true)
    expect(autoUpdateSetting('{}')).toBe(true)
    expect(autoUpdateSetting('not json')).toBe(true)
    expect(autoUpdateSetting('{"autoUpdate":true}')).toBe(true)
    expect(autoUpdateSetting('{"autoUpdate":false}')).toBe(false)
  })
})
