// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// The import's page script (spec I 6.3) runs inside the deck being imported: here it runs in a test page.
const PAGE = readFileSync(join(__dirname, '../src/main/htmlImport/page.js'), 'utf8')

describe('page script: removedIds (spec I 7.4)', () => {
  it('lists the ids outside the slides and their frame chain, and nothing inside them', () => {
    document.body.innerHTML = `
      <div id="app"><nav id="nav"><button id="prev"></button><button id="next"></button></nav>
        <div id="deck"><section class="slide" id="s1"><h1 id="t1">A</h1></section><section class="slide"><p id="p2">B</p></section></div>
        <div id="progress"><div id="bar"></div></div><script id="data"></script></div>`
    new Function(PAGE)()
    const ss = (window as unknown as { __ss: { els: Element[]; removedIds: () => string[] } }).__ss
    ss.els = [...document.querySelectorAll('section.slide')]
    expect(ss.removedIds()).toEqual(['nav', 'prev', 'next', 'progress', 'bar'])
  })
})
