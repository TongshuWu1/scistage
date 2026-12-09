import { describe, expect, it } from 'vitest'
import { autoVersionName, damagedFileName, DECK_EXT, deckArg, changedOutside, isInside, matchesQuery, rebase, MAX_RECENT, moveRecent, parseRecent, pinRecent, removeRecent, retryDelayMs, safeFileName, timeAgo, touchRecent, uniqueName, type RecentEntry } from '../src/core/library'

describe('names on disk', () => {
  it('removes what Windows does not allow', () => {
    expect(safeFileName('RL: intro / part 1?')).toBe('RL intro part 1')
    expect(safeFileName('  trailing dots... ')).toBe('trailing dots')
    expect(safeFileName('')).toBe('presentation')
    expect(safeFileName('CON')).toBe('presentation')
    expect(safeFileName('x'.repeat(200)).length).toBe(80)
  })

  it('adds 2, 3… when a name is taken, ignoring case', () => {
    expect(uniqueName('Talk', [])).toBe('Talk')
    expect(uniqueName('Talk', ['talk'])).toBe('Talk 2')
    expect(uniqueName('Talk', ['Talk', 'Talk 2', 'TALK 3'])).toBe('Talk 4')
    expect(uniqueName('Untitled presentation', ['Untitled presentation'])).toBe('Untitled presentation 2')
  })
})

describe('recent list', () => {
  const e = (path: string, pinned = false): RecentEntry => ({ path, name: path, openedAt: '2026-12-01T00:00:00Z', pinned })

  it('reads a good file and survives a bad one', () => {
    expect(parseRecent(null)).toEqual([])
    expect(parseRecent('not json')).toEqual([])
    expect(parseRecent('{"a":1}')).toEqual([])
    expect(parseRecent(JSON.stringify([e('C:\\a.scistage'), { path: 5 }, null, e('c:\\A.scistage'), { path: 'b', name: 'B' }]))).toEqual([e('C:\\a.scistage'), { path: 'b', name: 'B', openedAt: '', pinned: false }])
  })

  it('puts an opened presentation on top once, keeping its pin', () => {
    const list = touchRecent([e('a'), e('b', true)], 'B', 'Bee', 'now')
    expect(list.map((x) => x.path)).toEqual(['B', 'a'])
    expect(list[0]).toEqual({ path: 'B', name: 'Bee', openedAt: 'now', pinned: true })
  })

  it('remembers at most 50, and drops unpinned ones first', () => {
    let list: RecentEntry[] = [e('pinned-old', true)]
    for (let i = 0; i < 60; i++) list = touchRecent(list, `p${i}`, `p${i}`, 'now')
    expect(list.length).toBe(MAX_RECENT)
    expect(list[0]!.path).toBe('p59')
    expect(list.some((x) => x.path === 'pinned-old')).toBe(true)
    expect(list.some((x) => x.path === 'p0')).toBe(false)
  })

  it('removes, moves and pins', () => {
    expect(removeRecent([e('a'), e('b')], 'A').map((x) => x.path)).toEqual(['b'])
    expect(moveRecent([e('a'), e('b')], 'a', 'c', 'See')).toEqual([{ ...e('a'), path: 'c', name: 'See' }, e('b')])
    expect(pinRecent([e('a')], 'a', true)[0]!.pinned).toBe(true)
  })
})

describe('changed outside SciStage', () => {
  const stamp = { mtimeMs: 1000, size: 50 }
  it('is quiet when the file is as we left it, or before our first write', () => {
    expect(changedOutside(stamp, { ...stamp })).toBe(false)
    expect(changedOutside(null, stamp)).toBe(false)
  })
  it('notices another size, another time, or a missing file', () => {
    expect(changedOutside(stamp, { mtimeMs: 1000, size: 51 })).toBe(true)
    expect(changedOutside(stamp, { mtimeMs: 2500, size: 50 })).toBe(true)
    expect(changedOutside(stamp, null)).toBe(true)
  })
})

describe('small helpers', () => {
  it('says how long ago', () => {
    const now = new Date('2026-12-07T12:00:00Z')
    expect(timeAgo('2026-12-07T11:59:40Z', now)).toBe('just now')
    expect(timeAgo('2026-12-07T11:59:00Z', now)).toBe('1 minute ago')
    expect(timeAgo('2026-12-07T10:00:00Z', now)).toBe('2 hours ago')
    expect(timeAgo('2026-12-06T10:00:00Z', now)).toBe('yesterday')
    expect(timeAgo('2026-12-03T10:00:00Z', now)).toBe('4 days ago')
    expect(timeAgo('2026-11-05T12:00:00Z', now)).toBe('Nov 5')
    expect(timeAgo('', now)).toBe('')
  })
  it('waits 1, 2, 5, then 10 seconds between save attempts', () => {
    expect([0, 1, 2, 3, 9].map(retryDelayMs)).toEqual([1000, 2000, 5000, 10000, 10000])
  })
})

describe('automatic version files', () => {
  it('are named by the time, in UTC, and never collide', () => {
    const at = new Date('2026-12-07T19:00:05.123Z')
    expect(autoVersionName(at)).toBe('a-20261207T190005.json')
    expect(autoVersionName(at, 2)).toBe('a-20261207T190005-2.json')
  })
})

describe('the library folder', () => {
  it('knows what is inside it', () => {
    expect(isInside('C:\\Docs\\SciStage', 'C:\\Docs\\SciStage', '\\')).toBe(true)
    expect(isInside('C:\\Docs\\SciStage', 'c:\\docs\\scistage\\Teaching\\a.scistage', '\\')).toBe(true)
    expect(isInside('C:\\Docs\\SciStage', 'C:\\Docs\\SciStage2\\a.scistage', '\\')).toBe(false)
    expect(isInside('C:\\Docs\\SciStage', 'C:\\Docs', '\\')).toBe(false)
    expect(isInside('/lib/', '/lib/x', '/')).toBe(true)
  })
  it('searches by every word, any case', () => {
    expect(matchesQuery('RL guest lecture', 'lect rl')).toBe(true)
    expect(matchesQuery('RL guest lecture', 'lecture 2')).toBe(false)
    expect(matchesQuery('anything', '  ')).toBe(true)
  })
  it('moves recent paths along with a renamed folder', () => {
    expect(rebase('/lib/Old/Talk/Talk.scistage', '/lib/Old', '/lib/New', '/')).toBe('/lib/New/Talk/Talk.scistage')
    expect(rebase('/lib/Older/Talk/Talk.scistage', '/lib/Old', '/lib/New', '/')).toBe(null)
    expect(rebase('/lib/Old', '/lib/Old', '/lib/New', '/')).toBe(null)
  })
  it('finds the presentation on a command line', () => {
    expect(deckArg(['C:\\Program Files\\SciStage\\SciStage.exe', 'C:\\Talks\\RL\\RL.scistage'])).toBe('C:\\Talks\\RL\\RL.scistage')
    expect(deckArg(['electron', '/repo/scistage', '--no-sandbox', '--user-data-dir=/tmp/x.scistage', '/t/A.SciStage', '--allow-file-access-from-files'])).toBe('/t/A.SciStage')
    expect(deckArg(['SciStage.exe'])).toBe(null)
    expect(deckArg(['SciStage.exe', '--flag', 'notes.txt', '.scistage'])).toBe(null)
    // The program itself is never taken for a file.
    expect(deckArg(['/apps/my.scistage'])).toBe(null)
  })
})

describe('the name a damaged presentation file is kept under (W9.4)', () => {
  it('says which file, when, and that it is damaged; it does not end in .scistage', () => {
    const at = new Date('2026-12-08T17:15:00.123Z')
    expect(damagedFileName('My talk.scistage', at)).toBe('My talk.scistage.20261208T171500.damaged')
    expect(damagedFileName('My talk.scistage', at, 2)).toBe('My talk.scistage.20261208T171500-2.damaged')
    expect(damagedFileName('My talk.scistage', at).toLowerCase().endsWith(DECK_EXT)).toBe(false)
  })
})
