/*
 * Spec I 6.3: the code that runs INSIDE the deck being imported.
 *
 * It is plain JavaScript, loaded as text and evaluated in the hidden import window (spec I 6.1), which has
 * no Node and no preload. So nothing here may use anything from the app: it only reads the page.
 * Everything it returns is plain JSON for the main process, which does the files, the CSS rewrite and the
 * screenshots.
 *
 * Paths: an element inside a slide is named by its child indexes from the slide element, "0/3/1".
 * The slide element itself is "".
 */
;(() => {
  const MAX_ELEMENTS = 4000

  const ss = {
    /** The slides found by find(), in reading order. */
    els: [],
    how: 'none'
  }

  const vis = (el) => {
    const cs = getComputedStyle(el)
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.contentVisibility === 'hidden') return false
    if (Number(cs.opacity) < 0.05) return false
    const r = el.getBoundingClientRect()
    return r.width > 0 || r.height > 0 || el.childElementCount > 0
  }

  /** Reveal flattens vertical stacks: a stack's inner sections are the slides, in reading order. */
  const revealSlides = () => {
    const all = Reveal.getSlides()
    return all
  }

  /** Step 2: find the slides, by the first rule that works. */
  ss.find = () => {
    // A page SciStage exported (spec I 9): its slides say so.
    const own = [...document.querySelectorAll('[data-ss-root][data-ss-slide]')]
    if (own.length > 0) {
      ss.els = own
      ss.how = 'SciStage export'
      return { how: ss.how, n: own.length }
    }
    if (window.Reveal && typeof Reveal.getSlides === 'function') {
      ss.els = revealSlides()
      ss.how = 'reveal.js'
      return { how: ss.how, n: ss.els.length }
    }
    // The generic sibling-group rule from the import study: the biggest group of same-looking siblings
    // where (nearly) every member either fills the window or is hidden while another member shows.
    const all = [...document.body.querySelectorAll('*')].filter((e) => !['SCRIPT', 'STYLE', 'TEMPLATE', 'LINK'].includes(e.tagName) && !e.closest('svg'))
    const index = new Map(all.map((e, i) => [e, i]))
    const groups = new Map()
    for (const e of all) {
      if (!e.parentElement) continue
      const key = e.tagName + '.' + (e.classList[0] || '') + '|' + (index.get(e.parentElement) ?? -1)
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(e)
    }
    let best = null
    for (const [key, els] of groups) {
      if (els.length < 3) continue
      const big = els.filter((e) => {
        const r = e.getBoundingClientRect()
        const cs = getComputedStyle(e)
        return r.height >= innerHeight * 0.6 || cs.display === 'none' || cs.opacity === '0' || cs.visibility === 'hidden' || (cs.position === 'absolute' && r.width >= innerWidth * 0.6)
      }).length
      const score = big * 10 + els.filter((e) => e.textContent.trim().length > 0).length
      if (big >= els.length * 0.8 && (!best || score > best.score)) best = { key, els, score }
    }
    if (!best) {
      ss.els = []
      ss.how = 'none'
      return { how: ss.how, n: 0 }
    }
    ss.els = best.els
    ss.how = (typeof window.go === 'function' ? 'go(i), ' : '') + 'generic:' + best.key.split('|')[0]
    return { how: ss.how, n: ss.els.length }
  }

  /** The deck's own title and whether it drives itself with a function. */
  ss.info = () => ({
    title: (document.title || '').trim(),
    hasGo: typeof window.go === 'function',
    rem: parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  })

  /** Make the deck lay out for a bare slide: no margins, no framework chrome. */
  ss.prep = () => {
    if (window.Reveal && typeof Reveal.configure === 'function') {
      try {
        Reveal.configure({ margin: 0, controls: false, progress: false, slideNumber: false, transition: 'none', fragments: true })
        Reveal.layout()
      } catch {
        /* an old reveal: leave it as it is */
      }
    }
    return true
  }

  /** Step 6.2: the framework's own slide size, and the size the first slide is laid out at. */
  ss.size = () => {
    let framework = null
    if (window.Reveal && typeof Reveal.getConfig === 'function') {
      const c = Reveal.getConfig()
      if (typeof c.width === 'number' && typeof c.height === 'number') framework = { width: c.width, height: c.height }
    }
    const first = ss.els[0]
    // offsetWidth ignores transforms, so a scaled stage reports its own size.
    const layout = first ? { width: first.offsetWidth || innerWidth, height: first.offsetHeight || innerHeight } : { width: innerWidth, height: innerHeight }
    return { framework, layout }
  }

  /** Which slide shows now: the one with the largest visible area inside the window. */
  ss.current = () => {
    let bestI = -1
    let bestA = -1
    ss.els.forEach((e, i) => {
      if (!vis(e)) return
      const r = e.getBoundingClientRect()
      const w = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0))
      const h = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0))
      if (w * h > bestA) {
        bestA = w * h
        bestI = i
      }
    })
    return bestI
  }

  /** Go to the start of slide i, by the framework's API, the deck's own function, or class toggling. */
  ss.goto = (i) => {
    const el = ss.els[i]
    if (!el) return false
    if (ss.how === 'reveal.js') {
      const x = Reveal.getIndices(el)
      Reveal.slide(x.h, x.v, 0)
      return true
    }
    if (typeof window.go === 'function') {
      try {
        window.go(i)
        if (ss.current() === i) return true
      } catch {
        /* fall through to class toggling */
      }
    }
    // Generic: whichever slide shows now carries the "showing" classes; move them to slide i.
    const showing = ss.els.find((e) => vis(e)) || ss.els[0]
    const only = [...showing.classList].filter((c) => ss.els.filter((e) => e.classList.contains(c)).length === 1)
    const someHidden = ss.els.some((e) => !vis(e))
    if (someHidden && only.length > 0) {
      ss.els.forEach((e, j) => only.forEach((c) => e.classList.toggle(c, j === i)))
      // Step items of the slide we are leaving go back to their start.
      ss.els.forEach((e, j) => {
        if (j === i) return
        e.querySelectorAll('.visible,.shown,.on,.current-fragment').forEach((x) => x.classList.remove('visible', 'shown', 'on', 'current-fragment'))
      })
    }
    el.scrollIntoView({ block: 'start', inline: 'start', behavior: 'instant' })
    return true
  }

  /**
   * What the import dialog lists before an import: live demos, and whether build-ups are likely.
   * A build-up waits hidden, so only a hidden match counts: decks also use "step" as a plain layout class.
   */
  ss.probe = () => {
    let canvases = 0
    let videos = 0
    let clicks = false
    for (const el of ss.els) {
      canvases += el.querySelectorAll('canvas').length
      videos += el.querySelectorAll('video').length
      if (clicks) continue
      const slideHidden = getComputedStyle(el).visibility === 'hidden'
      for (const m of el.querySelectorAll('.fragment,[data-fragment-index],[data-step],[data-k],.step,.reveal-item,.hidden-until')) {
        const cs = getComputedStyle(m)
        if (Number(cs.opacity) < 0.05 || cs.display === 'none' || (cs.visibility === 'hidden' && !slideHidden)) { clicks = true; break }
      }
    }
    return { canvases, videos, clicks }
  }

  /**
   * How many slides have content outside their own box at this window size (the size cards of the import
   * dialog). A hidden slide is shown for a moment, the way the slide on screen is shown, to be measured.
   */
  ss.overflow = () => {
    const shown = ss.els.find((e) => vis(e))
    const display = shown ? getComputedStyle(shown).display : 'block'
    let count = 0
    for (const el of ss.els) {
      const hidden = !vis(el)
      const before = el.getAttribute('style')
      if (hidden) el.style.cssText += ';display:' + (display === 'none' ? 'block' : display) + ' !important;visibility:visible !important;opacity:1 !important;transition:none !important'
      const box = el.getBoundingClientRect()
      let out = el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2
      if (!out) {
        const all = el.querySelectorAll('*')
        for (let k = 0; k < all.length && k < 600; k++) {
          const r = all[k].getBoundingClientRect()
          if (r.width === 0 || r.height === 0) continue
          if (r.top < box.top - 2 || r.bottom > box.bottom + 2 || r.left < box.left - 2 || r.right > box.right + 2) {
            const cs = getComputedStyle(all[k])
            if (cs.position === 'fixed' || cs.visibility === 'hidden') continue
            out = true
            break
          }
        }
      }
      if (hidden) {
        if (before === null) el.removeAttribute('style')
        else el.setAttribute('style', before)
      }
      if (out) count++
    }
    return count
  }

  /** Last resort when keys do nothing: reveal every step item of slide i by hand. */
  ss.showAll = (i) => {
    const el = ss.els[i]
    if (!el) return false
    if (ss.how === 'reveal.js') {
      const x = Reveal.getIndices(el)
      Reveal.slide(x.h, x.v, 999)
      return true
    }
    el.querySelectorAll('[data-step],[data-k],[data-fragment-index],.fragment,.reveal-item,.hidden-until,.step').forEach((x) => x.classList.add('visible', 'shown', 'on'))
    return true
  }

  const pathOf = (slide, el) => {
    const parts = []
    for (let e = el; e && e !== slide; e = e.parentElement) parts.unshift([...e.parentElement.children].indexOf(e))
    return parts.join('/')
  }

  const walk = (slide) => {
    const out = []
    const visit = (el, path) => {
      if (out.length >= MAX_ELEMENTS) return
      out.push({ el, path })
      const kids = el.children
      for (let i = 0; i < kids.length; i++) visit(kids[i], path === '' ? String(i) : path + '/' + i)
    }
    const kids = slide.children
    for (let i = 0; i < kids.length; i++) visit(kids[i], String(i))
    return out
  }

  /** How big one CSS pixel of the slide is on screen (a scaled stage), and the slide's own stage box. */
  const stageOf = (slide, W, H) => {
    let stage = slide
    while (stage && !(Math.abs(stage.offsetWidth - W) < 3 && Math.abs(stage.offsetHeight - H) < 3)) stage = stage.parentElement
    stage = stage || slide
    const r = stage.getBoundingClientRect()
    const k = r.width > 0 && stage.offsetWidth > 0 ? r.width / stage.offsetWidth : 1
    return { stage, rect: r, k: k || 1 }
  }

  /**
   * Resolves once nothing is moving any more: no transition and no animation is running, except ones
   * that never end (a pulsing dot). Waiting for this instead of a fixed pause is both quicker on a
   * still deck and safer on one that fades its slides in.
   */
  ss.quiet = (maxMs) =>
    new Promise((resolve) => {
      const t0 = performance.now()
      // The scroll position now, so the first look can already find the page still.
      let was = Math.round(scrollY) + Math.round(document.documentElement.scrollTop)
      const look = () => {
        const running = document.getAnimations().filter((a) => {
          if (a.playState !== 'running') return false
          const t = a.effect && a.effect.getTiming ? a.effect.getTiming() : null
          return !t || t.iterations !== Infinity
        })
        // Scrolling is not an animation, and a deck of scroll-snapped pages moves on by scrolling.
        const at = Math.round(scrollY) + Math.round(document.documentElement.scrollTop)
        // A picture that is on screen but not loaded yet would be missing from the screenshot.
        // Same for a font: showing a slide can start loading a face (an italic, a weight) that no earlier
        // slide used, and until it arrives the text is drawn in a fallback.
        const loading =
          [...document.images].some((img) => !img.complete && img.getClientRects().length > 0) ||
          (document.fonts && document.fonts.status === 'loading')
        const still = running.length === 0 && at === was && !loading
        was = at
        if (still || performance.now() - t0 > maxMs) return resolve(Math.round(performance.now() - t0))
        setTimeout(look, 60)
      }
      setTimeout(look, 120)
    })

  /**
   * Spec I4: the CSS transitions running inside slide i right after a press, by element path, so the
   * importer can tell how an element came in (fade, rise). Looked at twice (next frames, then a moment
   * later, for decks that add their class from a timer); the first sight of an element wins.
   */
  ss.transitions = (i) =>
    new Promise((resolve) => {
      const slide = ss.els[i]
      const out = {}
      if (!slide) return resolve(out)
      const KEEP = ['opacity', 'transform', 'translate']
      const look = () => {
        const seen = {}
        for (const a of document.getAnimations()) {
          if (typeof CSSTransition === 'undefined' || !(a instanceof CSSTransition)) continue
          const el = a.effect && a.effect.target
          if (!el || !(el instanceof Element) || !slide.contains(el)) continue
          const path = el === slide ? '' : pathOf(slide, el)
          if (out[path]) continue
          const t = a.effect.getTiming()
          const ms = typeof t.duration === 'number' ? t.duration : 0
          const kf = a.effect.getKeyframes()
          const r = (seen[path] = seen[path] || { props: [], ms: 0, delay: 0, ease: 'ease', from: {}, to: {} })
          const prop = a.transitionProperty
          if (!r.props.includes(prop)) r.props.push(prop)
          if (ms >= r.ms) { r.ms = ms; r.delay = t.delay || 0; r.ease = t.easing || 'ease' }
          if (KEEP.includes(prop) && kf.length >= 2) {
            const first = kf[0][prop]
            const last = kf[kf.length - 1][prop]
            if (first !== undefined) r.from[prop] = String(first)
            if (last !== undefined) r.to[prop] = String(last)
          }
        }
        Object.assign(out, seen)
      }
      requestAnimationFrame(() => requestAnimationFrame(() => {
        look()
        setTimeout(() => { look(); resolve(out) }, 150)
      }))
    })

  /**
   * Spec I4, click interactions (recorded now, turned into A3 triggers later). pathIn names an element
   * the capture found a click listener on; poke clicks it without the click bubbling, so a deck that
   * moves on when the page is clicked does not move.
   */
  ss.pathIn = (i, el) => {
    const slide = ss.els[i]
    if (!slide || !(el instanceof Element) || !slide.contains(el)) return null
    return el === slide ? '' : pathOf(slide, el)
  }
  ss.poke = (i, path) => {
    const slide = ss.els[i]
    if (!slide) return false
    let el = slide
    if (path !== '') for (const k of path.split('/')) { el = el && el.children[+k]; if (!el) return false }
    el.dispatchEvent(new MouseEvent('click', { bubbles: false, cancelable: true, view: window }))
    return true
  }

  /**
   * For the screenshot only: hide what is fixed on the window outside slide i (counters, progress bars,
   * key hints), which an import turns into SciStage's own controls. showChrome() puts it back.
   */
  let hiddenChrome = []
  ss.hideChrome = (i) => {
    const slide = ss.els[i]
    if (!slide) return 0
    hiddenChrome = []
    for (const el of document.body.querySelectorAll('*')) {
      if (el.contains(slide) || slide.contains(el)) continue
      if (getComputedStyle(el).position !== 'fixed') continue
      if (ss.els.some((s) => el.contains(s))) continue
      hiddenChrome.push([el, el.style.getPropertyValue('visibility'), el.style.getPropertyPriority('visibility')])
      el.style.setProperty('visibility', 'hidden', 'important')
    }
    return hiddenChrome.length
  }
  ss.showChrome = () => {
    for (const [el, v, p] of hiddenChrome) {
      if (v) el.style.setProperty('visibility', v, p)
      else el.style.removeProperty('visibility')
    }
    hiddenChrome = []
    return true
  }

  /** Step 3: what the page shows on slide i right now, element by element, to diff after a press. */
  ss.states = (i, W, H) => {
    const slide = ss.els[i]
    if (!slide) return []
    const { rect, k } = stageOf(slide, W, H)
    const sr = slide.getBoundingClientRect()
    const out = [{ path: '', visible: vis(slide), classes: slide.getAttribute('class') || '', x: Math.round((sr.left - rect.left) / k), y: Math.round((sr.top - rect.top) / k), w: Math.round(sr.width / k), h: Math.round(sr.height / k) }]
    for (const { el, path } of walk(slide)) {
      const r = el.getBoundingClientRect()
      out.push({ path, visible: vis(el), classes: el.getAttribute('class') || '', x: Math.round((r.left - sr.left) / k), y: Math.round((r.top - sr.top) / k), w: Math.round(r.width / k), h: Math.round(r.height / k) })
    }
    return out
  }

  // ---- the source as parsed before scripts ran (step 4, "made by code") ----

  /**
   * Each slide as the file was written, so that what the deck's code added can be told apart.
   * Per slide: a path -> tag map (child indexes from the slide element, as everywhere else), and how
   * many elements of each tag sit at each depth. An element is "made by code" when the source slide has
   * nothing at its path AND no element of its tag left at its depth. Classes and text are left out,
   * because a deck changes those as it goes (.present, .visible) and code that rewrites text (KaTeX)
   * would otherwise make everything around it look new. It stays a good guess, not a proof: the report
   * says how many were flagged.
   */
  let sourceSlides = null

  /** The slides in the parsed source, in the same order as the live ones. */
  const sourceSlidesOf = (doc) => {
    if (ss.how === 'reveal.js') {
      const outer = [...doc.querySelectorAll('.slides > section')]
      // Reveal flattens a vertical stack: its inner sections are the slides.
      return outer.flatMap((s) => {
        const inner = [...s.children].filter((c) => c.tagName === 'SECTION')
        return inner.length > 0 ? inner : [s]
      })
    }
    if (ss.how === 'SciStage export') return [...doc.querySelectorAll('[data-ss-root][data-ss-slide]')]
    const m = /generic:([A-Z]+)\.(.*)$/.exec(ss.how)
    if (!m) return []
    const sel = m[2] ? `${m[1].toLowerCase()}.${CSS.escape(m[2])}` : m[1].toLowerCase()
    try {
      return [...doc.querySelectorAll(sel)]
    } catch {
      return []
    }
  }

  const structureOf = (slide) => {
    const paths = {}
    const perDepth = {}
    const visit = (el, path, depth) => {
      paths[path] = el.tagName
      const key = el.tagName + '@' + depth
      perDepth[key] = (perDepth[key] || 0) + 1
      const kids = el.children
      for (let i = 0; i < kids.length; i++) visit(kids[i], path === '' ? String(i) : path + '/' + i, depth + 1)
    }
    const kids = slide.children
    for (let i = 0; i < kids.length; i++) visit(kids[i], String(i), 1)
    return { paths, perDepth }
  }

  /**
   * Spec I 9: every element with data-ss-id in the page as written (parsed, no script run), as HTML text,
   * so a re-import can tell which objects are still what SciStage wrote.
   */
  ss.sourceElements = (text) => {
    const doc = new DOMParser().parseFromString(text, 'text/html')
    const out = {}
    for (const e of doc.querySelectorAll('[data-ss-id]')) out[e.getAttribute('data-ss-id')] = e.outerHTML
    const rootEls = [...doc.querySelectorAll('[data-ss-root][data-ss-slide]')]
    const slides = rootEls.map((e) => e.getAttribute('data-ss-slide'))
    // Each slide root's classes as written: the deck's code may move a class (such as "on") while the page plays.
    const roots = Object.fromEntries(rootEls.map((e) => [e.getAttribute('data-ss-slide'), [...e.classList]]))
    return { elements: out, slides, roots }
  }

  ss.readSource = async (given) => {
    try {
      // A SciStage export forbids fetch in its own policy, so the importer hands over the text it read.
      const text = typeof given === 'string' ? given : await (await fetch(location.href, { cache: 'force-cache' })).text()
      const doc = new DOMParser().parseFromString(text, 'text/html')
      // A SciStage export takes away what the deck's code made before the code runs again (spec I 9).
      for (const e of doc.querySelectorAll('[data-ss-made-by-code]')) e.remove()
      const found = sourceSlidesOf(doc)
      sourceSlides = found.map(structureOf)
      return { ok: true, slides: sourceSlides.length }
    } catch (err) {
      sourceSlides = null
      return { ok: false, error: String(err && err.message ? err.message : err) }
    }
  }

  // ---- all the CSS, after the scripts ran (3.3 rules 5 and 6) ----

  /**
   * The text the deck wrote, when the live sheet still says the same thing. Chromium writes a shorthand that
   * uses var() back as empty longhands (`font: 700 44px var(--f)` becomes `font-style: ; font-weight: ; ...`),
   * so the CSSOM text loses those rules. The CSSOM text is still used when a script changed the sheet.
   */
  const sourceIfSame = async (sh, live) => {
    let source = null
    try {
      if (sh.ownerNode && sh.ownerNode.nodeName === 'STYLE') source = sh.ownerNode.textContent
      else if (sh.href) source = await (await fetch(sh.href)).text()
    } catch {
      return null
    }
    if (source === null) return null
    try {
      const probe = new CSSStyleSheet()
      probe.replaceSync(source)
      const a = [...probe.cssRules].map((r) => r.cssText)
      return a.length === live.length && a.every((t, i) => t === live[i]) ? source : null
    } catch {
      return null
    }
  }

  ss.css = async () => {
    const sheets = []
    for (const sh of document.styleSheets) {
      const href = sh.href || ''
      const media = sh.media && sh.media.mediaText ? sh.media.mediaText : ''
      let text = null
      try {
        const live = [...sh.cssRules].map((r) => r.cssText)
        text = (await sourceIfSame(sh, live)) ?? live.join('\n')
      } catch {
        text = null // cross-origin: the main process fetches it instead
      }
      sheets.push({ href, media, text, owner: sh.ownerNode ? sh.ownerNode.nodeName : '' })
    }
    return { sheets, rem: parseFloat(getComputedStyle(document.documentElement).fontSize) || 16, base: document.baseURI }
  }

  /** Every script of the page, so the importer can say which ones it kept (I3) and copy their files. */
  // SciStage's own parts of an exported page (the deck JSON, the hashes, the player, the runtime) are not deck code.
  const SCISTAGE_SCRIPTS = new Set(['ss-deck', 'ss-hashes', 'ss-player', 'ss-runtime'])
  ss.scripts = () =>
    [...document.querySelectorAll('script')].filter((s) => !SCISTAGE_SCRIPTS.has(s.id) && s.type !== 'application/octet-stream').map((s) => ({
      src: s.src || null,
      id: s.id || null,
      // A SciStage export writes the deck's running code inert (text/x-ss-code) with its own type beside it.
      type: s.getAttribute('type') === 'text/x-ss-code' ? s.getAttribute('data-ss-type') || '' : s.getAttribute('type') || '',
      text: s.src ? null : (s.textContent || '').slice(0, 200000)
    }))

  /**
   * Ids of the elements the import leaves out: outside every slide and not on the frame chain around them
   * (nav buttons, a progress bar, a counter). The deck's code may still look them up, so the player gives
   * it hidden placeholders for these ids (spec I 7.4, deck.codeStubs). Read after the deck's scripts ran,
   * so ids its scripts made are in the list too; the player only fills in an id when the page has none.
   */
  ss.removedIds = () => {
    const ids = new Set()
    for (const el of document.body.querySelectorAll('[id]')) {
      if (!el.id || el.localName === 'script' || el.localName === 'style' || el.localName === 'template') continue
      if (ss.els.some((s) => s === el || s.contains(el) || el.contains(s))) continue
      ids.add(el.id)
      if (ids.size >= 500) break
    }
    return [...ids]
  }

  // ---- step 4: capture one slide ----

  const NOTE_SELECTOR = 'aside.notes, .notes, .note, [data-notes]'
  // The elements that only hold notes (not a [data-notes] attribute on content): their text goes to the slide's
  // notes, and they are neither objects nor in the slide's copy. Deck code that looks for them must cope with
  // none being there (RL's go() reads sl.querySelector('.note') with a null check, and SciStage never calls it).
  const NOTE_ELEMENTS = 'aside.notes, .notes, .note'
  const inNote = (slide, el) => { const n = el.closest(NOTE_ELEMENTS); return !!n && n !== slide && slide.contains(n) }
  const notesOf = (slide) => {
    const parts = []
    if (slide.dataset && slide.dataset.notes) parts.push(slide.dataset.notes)
    slide.querySelectorAll(NOTE_SELECTOR).forEach((n) => {
      if (n.dataset && n.dataset.notes) parts.push(n.dataset.notes)
      else parts.push((n.textContent || '').trim())
    })
    return parts.filter(Boolean).join('\n\n').trim()
  }

  const KEPT_ATTR = /^(data-|aria-)|^(role|title|lang|dir)$/
  const identityOf = (el) => {
    const attrs = {}
    for (const a of el.attributes) if (KEPT_ATTR.test(a.name)) attrs[a.name] = a.value
    return { tag: el.tagName.toLowerCase(), classes: [...el.classList], id: el.id || undefined, attrs, style: el.getAttribute('style') || undefined }
  }

  /** Make every address in the clone absolute, so the main process can copy the files. */
  const absolutize = (clone, urls) => {
    const attrs = ['src', 'href', 'poster', 'data', 'xlink:href']
    for (const el of [clone, ...clone.querySelectorAll('*')]) {
      for (const name of attrs) {
        const v = el.getAttribute && el.getAttribute(name)
        if (!v || v.startsWith('#') || v.startsWith('about:')) continue
        if (v.startsWith('data:')) {
          // A picture written into the page becomes a file too (so it can be a picture object); other data: stays.
          if (name === 'src' || name === 'poster') urls.push(v)
          continue
        }
        try {
          const abs = new URL(v, document.baseURI).href
          el.setAttribute(name, abs)
          urls.push(abs)
        } catch {
          /* leave it as written */
        }
      }
      const srcset = el.getAttribute && el.getAttribute('srcset')
      if (srcset) {
        const next = srcset
          .split(',')
          .map((part) => {
            const bits = part.trim().split(/\s+/)
            if (!bits[0]) return part
            try {
              const abs = new URL(bits[0], document.baseURI).href
              urls.push(abs)
              bits[0] = abs
            } catch {
              /* leave it */
            }
            return bits.join(' ')
          })
          .join(', ')
        el.setAttribute('srcset', next)
      }
      const style = el.getAttribute && el.getAttribute('style')
      if (style) for (const m of style.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) {
        if (m[1].startsWith('data:') || m[1].startsWith('#')) continue
        try {
          const abs = new URL(m[1], document.baseURI).href
          el.setAttribute('style', el.getAttribute('style').split(m[1]).join(abs))
          urls.push(abs)
        } catch {
          /* leave it */
        }
      }
    }
  }

  ss.capture = (i, W, H) => {
    const slide = ss.els[i]
    if (!slide) return null
    const { rect, k } = stageOf(slide, W, H)
    const sr = slide.getBoundingClientRect()
    const cs = getComputedStyle(slide)
    const box = { x: (sr.left - rect.left) / k, y: (sr.top - rect.top) / k, w: sr.width / k, h: sr.height / k }

    // Everything on the slide, with the computed styles that decide what it becomes (6.5).
    // The same slide in the source, if it could be read: what is not in it was made by the deck's code.
    const source = sourceSlides && sourceSlides[i] ? { paths: sourceSlides[i].paths, left: { ...sourceSlides[i].perDepth } } : null
    const elements = []
    /** Elements the source does not have at that path: checked again below, against what is left. */
    const later = []
    const posters = []
    const boxes = []
    for (const { el, path } of walk(slide)) {
      if (inNote(slide, el)) {
        // Not an object, but still the file's own: it uses up its place, or an element the deck's code adds
        // (RL's footer) would be taken for it and counted as the file's.
        const depth = path === '' ? 0 : path.split('/').length
        if (source && source.paths[path] === el.tagName) source.left[el.tagName + '@' + depth] = (source.left[el.tagName + '@' + depth] || 1) - 1
        continue
      }
      const c = getComputedStyle(el)
      const r = el.getBoundingClientRect()
      const item = {
        path,
        tag: el.tagName.toLowerCase(),
        display: c.display,
        position: c.position,
        visibility: c.visibility,
        opacity: Number(c.opacity),
        fontSize: parseFloat(c.fontSize) || 0,
        fontWeight: Number(c.fontWeight) || 400,
        color: c.color,
        x: (r.left - sr.left) / k,
        y: (r.top - sr.top) / k,
        w: r.width / k,
        h: r.height / k
      }
      elements.push(item)
      if (source) {
        const depth = path === '' ? 0 : path.split('/').length
        const key = el.tagName + '@' + depth
        if (source.paths[path] === el.tagName) {
          // The same tag at the same place: the file has it.
          source.left[key] = (source.left[key] || 1) - 1
        } else later.push({ item, key })
      }
      const tag = item.tag
      if (tag === 'canvas' || tag === 'video' || tag === 'iframe' || tag === 'embed' || tag === 'object') {
        let data = null
        if (tag === 'canvas') {
          try {
            data = el.toDataURL('image/png')
          } catch {
            data = null // a tainted canvas: the main process crops the screenshot instead
          }
        } else if (tag === 'video') {
          try {
            const cv = document.createElement('canvas')
            cv.width = el.videoWidth || Math.round(r.width) || 2
            cv.height = el.videoHeight || Math.round(r.height) || 2
            cv.getContext('2d').drawImage(el, 0, 0, cv.width, cv.height)
            data = cv.toDataURL('image/png')
          } catch {
            data = null
          }
        }
        posters.push({ path, kind: tag === 'canvas' ? 'canvas' : tag === 'video' ? 'video' : 'frame', data })
        // Where it is in the window, so the main process can cut it out of the screenshot.
        boxes.push({ path, screen: { x: r.left, y: r.top, w: r.width, h: r.height } })
      }
    }

    // Something at the same depth with the same tag is most likely the same element, moved along by
    // code that inserted a sibling before it. Only when nothing of its kind is left was it made by code.
    if (source) {
      for (const { item, key } of later) {
        if ((source.left[key] || 0) > 0) source.left[key]--
        else item.madeByCode = true
      }
    }

    // The slide's own HTML, with posters in place of canvases and videos, and without scripts or notes.
    const urls = []
    const clone = slide.cloneNode(true)
    // Each copied element remembers where it was in the live slide, so the tree below can be matched
    // with the computed styles above even after scripts and notes are taken out of the copy.
    const liveAll = [slide, ...slide.querySelectorAll('*')]
    const cloneAll = [clone, ...clone.querySelectorAll('*')]
    cloneAll.forEach((c, j) => {
      const live = liveAll[j]
      if (live) c.setAttribute('data-ss-p', live === slide ? '' : pathOf(slide, live))
    })
    const sources = [...slide.querySelectorAll('canvas,video')]
    const clones = [...clone.querySelectorAll('canvas,video')]
    sources.forEach((src, j) => {
      const target = clones[j]
      if (!target) return
      const r = src.getBoundingClientRect()
      const img = document.createElement('img')
      for (const a of src.attributes) if (a.name !== 'width' && a.name !== 'height' && a.name !== 'src') img.setAttribute(a.name, a.value)
      const path = pathOf(slide, src)
      img.setAttribute('data-ss-poster', src.tagName.toLowerCase())
      img.setAttribute('data-ss-path', path)
      img.setAttribute('data-ss-p', path)
      if (src.tagName === 'CANVAS') {
        // The drawing size, which the deck's code drew at (not the size on screen).
        img.setAttribute('data-ss-canvas', `${src.width}x${src.height}`)
      } else {
        // Where the video's file is, so the import can keep it as a video.
        const source = src.currentSrc || src.getAttribute('src') || (src.querySelector('source[src]') || {}).src || ''
        if (source) img.setAttribute('data-ss-src', new URL(source, document.baseURI).href)
        for (const flag of ['muted', 'loop', 'autoplay', 'controls']) if (src.hasAttribute(flag)) img.setAttribute(`data-ss-${flag}`, '')
      }
      // Its own display, not always block: an inline canvas sits on a text line, with the line's gap below it.
      const display = getComputedStyle(src).display
      img.setAttribute('style', (src.getAttribute('style') || '') + `;width:${r.width / k}px;height:${r.height / k}px;display:${display === 'inline' ? 'inline-block' : display}`)
      target.replaceWith(img)
    })
    clone.querySelectorAll(`script,${NOTE_ELEMENTS}`).forEach((e) => e.remove())
    absolutize(clone, urls)
    for (const el of [clone, ...clone.querySelectorAll('[data-ss-src]')]) {
      const src = el.getAttribute('data-ss-src')
      if (src) urls.push(src)
    }

    // The copy as a plain tree, for turning it into objects (6.5) where there is no DOM.
    const toTree = (el) => {
      const attrs = {}
      for (const a of el.attributes) if (a.name !== 'data-ss-p') attrs[a.name] = a.value
      const node = { tag: el.tagName.toLowerCase(), path: el.getAttribute('data-ss-p') ?? '', attrs, children: [] }
      if (node.tag === 'svg') {
        el.removeAttribute('data-ss-p')
        el.querySelectorAll('[data-ss-p]').forEach((x) => x.removeAttribute('data-ss-p'))
        node.outer = el.outerHTML
        return node
      }
      for (const c of el.childNodes) {
        if (c.nodeType === 3) node.children.push(c.textContent)
        else if (c.nodeType === 1) node.children.push(toTree(c))
      }
      return node
    }
    const tree = toTree(clone)
    clone.removeAttribute('data-ss-p')
    clone.querySelectorAll('[data-ss-p]').forEach((x) => x.removeAttribute('data-ss-p'))

    return {
      index: i,
      tag: slide.tagName.toLowerCase(),
      id: slide.id || undefined,
      display: cs.display === 'none' ? 'block' : cs.display,
      box,
      html: clone.outerHTML,
      tree,
      // html > body > … > the slide's parent (3.4). documentElement is the last ancestor the loop reaches.
      frame: (() => {
        const chain = []
        for (let a = slide.parentElement; a; a = a.parentElement) chain.unshift(identityOf(a))
        return chain
      })(),
      elements,
      posters,
      posterBoxes: boxes,
      notes: notesOf(slide),
      urls,
      /** Where the slide is in the window right now, for the screenshot. */
      screen: { x: sr.left, y: sr.top, w: sr.width, h: sr.height },
      /** Background set by the framework on this slide (reveal data-background-*). */
      background: {
        color: slide.getAttribute('data-background-color') || '',
        image: slide.getAttribute('data-background-image') || '',
        gradient: slide.getAttribute('data-background-gradient') || '',
        own: cs.backgroundColor
      }
    }
  }

  window.__ss = ss
  return true
})()
