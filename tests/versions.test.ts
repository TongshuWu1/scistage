import { describe, expect, it } from 'vitest'
import { addAuto, addManual, editVersion, emptyIndex, groupByDay, latestManual, manualFile, milestones, parseIndex, rebuildIndex, reconcile, thin, thumbFile, versionLabel } from '../src/core/versions'

const at = (d: number, h = 12): string => new Date(Date.UTC(2026, 11, d, h)).toISOString()

describe('version index', () => {
  it('numbers manual versions and keeps the newest first', () => {
    let i = emptyIndex()
    const a = addManual(i, at(1))
    i = addAuto(a.index, at(2), 'a-20261202T120000.json', 'opened')
    const b = addManual(i, at(3), { description: 'Tightened section 2' })
    expect([a.entry.n, a.entry.file, b.entry.n, b.entry.file]).toEqual([1, 'v0001.json', 2, 'v0002.json'])
    expect(b.index.next).toBe(3)
    expect(b.index.versions.map((v) => v.file)).toEqual(['v0002.json', 'a-20261202T120000.json', 'v0001.json'])
    expect(versionLabel(b.entry)).toBe('V2')
    expect(latestManual(b.index)?.n).toBe(2)
    expect(manualFile(12345)).toBe('v12345.json')
    expect(thumbFile('v0002.json')).toBe('v0002.png')
  })

  it('survives a round trip through JSON', () => {
    let i = addManual(emptyIndex(), at(1), { description: 'first' }).index
    i = editVersion(i, 'v0001.json', { milestone: { name: 'Sent to advisor' } })
    i = addManual(i, at(2), { restoredFrom: 1 }).index
    expect(parseIndex(JSON.stringify(i))).toEqual(i)
  })

  it('refuses a broken index so that it is rebuilt', () => {
    expect(parseIndex(null)).toBe(null)
    expect(parseIndex('{ not json')).toBe(null)
    expect(parseIndex('{"next":2}')).toBe(null)
    expect(parseIndex('{"next":2,"versions":[{"file":"../../x.json","at":"2026","kind":"manual","n":1}]}')).toBe(null)
    expect(parseIndex('{"next":2,"versions":[{"file":"v0001.json","at":"2026","kind":"manual"}]}')).toBe(null)
  })

  it('never hands out a number twice, whatever "next" says', () => {
    const i = parseIndex(JSON.stringify({ next: 1, versions: [{ n: 4, file: 'v0004.json', at: at(1), kind: 'manual' }] }))!
    expect(i.next).toBe(5)
  })

  it('is rebuilt from the files in the folder', () => {
    const i = rebuildIndex([
      { name: 'v0001.json', mtime: at(1) },
      { name: 'v0003.json', mtime: at(3) },
      { name: 'a-20261202T101500.json', mtime: at(9) },
      { name: 'a-20261202T101500-1.json', mtime: at(9) },
      { name: 'v0003.png', mtime: at(3) },
      { name: 'index.json', mtime: at(3) }
    ])
    expect(i.next).toBe(4)
    expect(i.versions.map((v) => [v.file, v.kind, v.n])).toEqual([
      ['v0003.json', 'manual', 3],
      ['a-20261202T101500.json', 'auto', 0],
      ['a-20261202T101500-1.json', 'auto', 0],
      ['v0001.json', 'manual', 1]
    ])
    expect(i.versions[1]!.at).toBe('2026-12-02T10:15:00.000Z')
  })

  it('follows the files: lost ones go, unlisted ones are added', () => {
    let i = addManual(emptyIndex(), at(1), { description: 'kept' }).index
    i = addManual(i, at(2)).index
    const r = reconcile(i, [
      { name: 'v0001.json', mtime: at(1) },
      { name: 'a-20261205T080000.json', mtime: at(5) }
    ])
    expect(r.versions.map((v) => v.file)).toEqual(['a-20261205T080000.json', 'v0001.json'])
    expect(r.versions[1]!.description).toBe('kept')
    expect(r.next).toBe(3)
  })

  it('edits descriptions and milestones', () => {
    let i = addManual(emptyIndex(), at(1)).index
    i = editVersion(i, 'v0001.json', { description: '  shorter intro ' })
    expect(i.versions[0]!.description).toBe('shorter intro')
    i = editVersion(i, 'v0001.json', { milestone: { name: ' Defense rehearsal ' } })
    expect(milestones(i).map((v) => v.milestone?.name)).toEqual(['Defense rehearsal'])
    expect(i.versions[0]!.description).toBe('shorter intro')
    i = editVersion(i, 'v0001.json', { milestone: null })
    expect(milestones(i)).toEqual([])
  })
})

describe('thinning automatic versions', () => {
  it('keeps the newest 20, one per day for 30 days, and everything manual', () => {
    let i = emptyIndex()
    // Three a day for 40 days, the newest on Dec 31.
    const now = new Date(Date.UTC(2026, 11, 31, 23))
    for (let d = 0; d < 40; d++) for (const h of [8, 12, 16]) {
      const t = new Date(now.getTime() - d * 86_400_000)
      t.setUTCHours(h)
      const iso = t.toISOString()
      i = addAuto(i, iso, `a-${iso.replace(/[-:]/g, '').slice(0, 15)}.json`, 'editing')
    }
    i = addManual(i, new Date(now.getTime() - 39 * 86_400_000).toISOString()).index
    // Only numbered versions can be milestones, so asking for one on an automatic version changes nothing.
    const old = i.versions.filter((v) => v.kind === 'auto').at(-1)!
    i = editVersion(i, old.file, { milestone: { name: 'not allowed' } })
    expect(i.versions.some((v) => v.milestone)).toBe(false)
    i = editVersion(i, i.versions.find((v) => v.kind === 'manual')!.file, { milestone: { name: 'kept on purpose' } })
    const r = thin(i, now)
    const autos = r.index.versions.filter((v) => v.kind === 'auto' && !v.milestone)
    // The 20 newest cover 6 full days and 2 of the 7th; then one per day, for the 30 days that end now.
    const days = new Set(autos.map((v) => v.at.slice(0, 10)))
    expect(days.size).toBe(30)
    expect(autos.length).toBe(20 + (30 - 7))
    expect(r.index.versions.some((v) => v.kind === 'manual')).toBe(true)
    expect(r.index.versions.some((v) => v.milestone?.name === 'kept on purpose')).toBe(true)
    expect(r.remove.length).toBe(120 - autos.length)
    expect(r.remove.every((f) => f.startsWith('a-'))).toBe(true)
    // Thinning again changes nothing.
    expect(thin(r.index, now).remove).toEqual([])
  })
})

describe('the panel', () => {
  it('groups versions by day', () => {
    let i = addManual(emptyIndex(), at(1, 9)).index
    i = addManual(i, at(1, 15)).index
    i = addManual(i, at(2, 9)).index
    expect(groupByDay(i.versions, (iso) => iso.slice(0, 10)).map((g) => [g.day, g.versions.map((v) => v.n)])).toEqual([
      ['2026-12-02', [3]],
      ['2026-12-01', [2, 1]]
    ])
  })
})

describe('hasContent', () => {
  it('tells an untouched blank presentation from one with work in it', async () => {
    const { hasContent } = await import('../src/core/versions')
    const { blankDeck, sampleDeck } = await import('../src/core/sample')
    expect(hasContent(blankDeck())).toBe(false)
    expect(hasContent(sampleDeck)).toBe(true)
    const noted = blankDeck()
    expect(hasContent({ ...noted, slides: [{ ...noted.slides[0]!, notes: 'remember this' }] })).toBe(true)
  })
})
