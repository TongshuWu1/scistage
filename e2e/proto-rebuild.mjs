// Spec M1 prototype check (not part of the e2e suite: its name does not end in .e2e.mjs).
// Rebuilds slides 2-6 of Tony's RL lecture through the MCP tools only, the way an AI app would:
// create_presentation, get_guide, run_commands batches, then screenshot_slide and check_slide on each slide.
//   npm run build && xvfb-run -a node e2e/proto-rebuild.mjs <folder for the pictures>
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApp, root } from './helpers.mjs'

const outDir = process.argv[2] ?? join(root, 'e2e', 'output', 'proto')
mkdirSync(outDir, { recursive: true })
const userData = mkdtempSync(join(tmpdir(), 'scistage-userdata-'))
writeFileSync(join(userData, 'settings.json'), JSON.stringify({ aiAccess: true }))
const s = await launchApp({}, { userData, home: true })
const transport = new StdioClientTransport({ command: createRequire(import.meta.url)('electron'), args: [join(root, 'resources', 'mcp', 'scistage-mcp.js')], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SCISTAGE_MCP_DIR: join(userData, 'mcp') }, stderr: 'inherit' })
const client = new Client({ name: 'proto', version: '1' })
await client.connect(transport)
const log = []
async function call(name, args = {}) {
  const r = await client.callTool({ name, arguments: args })
  const text = r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n')
  log.push(`> ${name} ${name === 'run_commands' ? args.label : JSON.stringify(args).slice(0, 80)}\n${r.isError ? 'ERROR ' : ''}${text.slice(0, 1500)}`)
  if (r.isError) throw new Error(`${name}: ${text}`)
  return r
}
const json = (r) => JSON.parse(r.content[0].text)

// ---------------------------------------------------------------- building blocks, in slide pixels (1920 x 1080)
// The lecture is 1600 x 900; everything is 1.2 times bigger here.
const L = 101, R = 1819, W = R - L
const run = (text, m = {}) => ({ text, ...m })
const math = (m) => ({ math: m })
const p = (runs, o = {}) => ({ type: 'p', list: o.list ?? null, level: 0, runs: typeof runs === 'string' ? [run(runs)] : runs, ...(o.after ? { spaceAfter: o.after } : {}), ...(o.align ? { align: o.align } : {}), ...(o.lineSpacing ? { lineSpacing: o.lineSpacing } : {}) })
const text = (x, y, w, h, content, o = {}) => ({ type: 'text', layout: { x, y, w, h }, props: { content: typeof content === 'string' ? [p(content)] : content, fontSize: o.size ?? 32, color: o.color ?? 'theme:text', font: o.font ?? 'sans', bold: o.bold ?? false, italic: o.italic ?? false, align: o.align ?? 'left', valign: o.valign ?? 'top', ...(o.autofit ? { autofit: o.autofit } : {}) }, ...(o.name ? { name: o.name } : {}) })
const box = (x, y, w, h, fill, o = {}) => ({ type: 'shape', layout: { x, y, w, h }, props: { shape: o.shape ?? 'roundRect', radius: o.radius ?? 12, fill, stroke: { color: fill, width: 0, dash: 'solid' }, ...(o.shadow ? { shadow: { color: '#502d0e', opacity: 0.08, blur: 22, x: 0, y: 5 } } : {}), ...(o.content ? { content: o.content, fontSize: o.size ?? 32, color: o.color ?? 'theme:text', align: o.align ?? 'center', valign: 'middle', font: o.font ?? 'sans', bold: o.bold ?? false } : {}) }, ...(o.name ? { name: o.name } : {}) })
const line = (x1, y1, x2, y2, color, width = 3, o = {}) => ({ type: 'line', props: { points: [[x1, y1], [x2, y2]], stroke: { color, width, dash: o.dash ?? 'solid' }, startCap: 'none', endCap: o.arrow ? 'arrow' : 'none' } })
/** Eyebrow, title and the underline every lecture slide has. */
const header = (num, part, title) => [
  text(L, 58, W, 36, [p([run(num, { bold: true, color: 'theme:heading' }), run(`   ${part}`)])], { size: 26, color: 'theme:muted', name: 'Eyebrow' }),
  { ...text(L, 96, W, 84, title, { size: 64, font: 'heading', color: 'theme:heading', bold: true }), name: 'Title' },
  line(L, 196, R, 196, '#e2d5c1', 3),
  line(L, 196, L + 144, 196, 'theme:accent4', 3)
]
/** A "key takeaway" box: panel with an accent bar on the left. */
const key = (x, y, w, h, content, size = 32) => [box(x, y, w, h, 'theme:surface', { radius: 10, name: 'Key takeaway' }), box(x, y, 8, h, 'theme:accent4', { shape: 'rect', name: 'Key bar' }), text(x + 34, y + 20, w - 60, h - 40, content, { size, valign: 'middle' })]
const bullets = (items) => items.map((it) => p(typeof it === 'string' ? [run(it)] : it, { list: 'bullet', after: 12 }))

// ---------------------------------------------------------------- the lecture's theme
const theme = {
  name: 'RL lecture',
  colors: { background: '#f5efe6', surface: '#fffcf7', text: '#2b1a0c', heading: '#4a2a10', muted: '#7a5a3a', link: '#2357d8', accent1: '#2357d8', accent2: '#e9a400', accent3: '#0f8a6c', accent4: '#b8862f', accent5: '#2b1d12', accent6: '#c43d26', onAccent: '#ffffff' },
  fonts: { sans: 'Source Sans 3', serif: 'Source Serif 4', mono: 'Source Code Pro' },
  headingFont: 'serif',
  background: { kind: 'theme' }
}

// ---------------------------------------------------------------- slide 2: plan for today
function plan(slideId) {
  const rows = [
    ['0', 'theme:heading', 'What is RL?', [run('the loop, and the words we need')], '11 min'],
    ['1', 'theme:accent1', 'How does a late reward become a good move?', [run('→ '), run('value', { bold: true, color: 'theme:text' }), run(' · model-free RL')], '21 min'],
    ['2', 'theme:accent3', 'Can it learn from fewer real tries?', [run('→ '), run('a model', { bold: true, color: 'theme:text' }), run(' · model-based RL')], '23 min'],
    ['3', '#8a5b00', 'No table, no reward?', [run('→ '), run('neural networks', { bold: true, color: 'theme:text' }), run(' · '), run('learning from demonstrations', { bold: true, color: 'theme:text' })], '5 min'],
    ['4', 'theme:heading', 'My research', [run('all of it on a real drone')], '3 min'],
    ['5', 'theme:heading', 'Summary, then questions', null, '2 + 8 min']
  ]
  const objs = [...header('00', 'Today', 'Plan for today')]
  const leftW = 1000, rowH = 122
  rows.forEach(([n, c, t, small, time], i) => {
    const y = 236 + i * rowH
    objs.push(text(L + 6, y + 14, 60, 50, n, { size: 36, bold: true, font: 'serif', color: c }))
    objs.push(text(L + 94, y + 12, leftW - 94 - 170, rowH - 18, [p(t), ...(small ? [p(small.map((r) => ({ color: 'theme:muted', size: 26, ...r })))] : [])], { size: 34 }))
    objs.push(text(L + leftW - 160, y + 16, 160, 44, time, { size: 30, color: 'theme:muted', align: 'right' }))
    objs.push(line(L, y + rowH - 2, L + leftW, y + rowH - 2, '#e2d5c1', 2))
  })
  const px = L + leftW + 56, pw = R - px
  objs.push(box(px, 236, pw, 744, 'theme:surface', { radius: 12, shadow: true, name: 'Goals panel' }))
  objs.push(text(px + 34, 266, pw - 68, 100, 'By the end you should be able to', { size: 36, bold: true }))
  objs.push(text(px + 34, 380, pw - 68, 580, bullets([
    [run('Describe a robot task as '), run('state', { bold: true }), run(', '), run('action', { bold: true }), run(' and '), run('reward', { bold: true })],
    [run('Explain how reward turns into a '), run('value', { bold: true }), run(' and a '), run('policy', { bold: true })],
    [run('Tell '), run('model-free', { bold: true }), run(' and '), run('model-based', { bold: true }), run(' learning apart')],
    [run('Say when a table stops working, and when to learn from '), run('demonstrations', { bold: true }), run(' instead of reward')],
    'Read the Q-learning update and say what each term does'
  ]), { size: 31 }))
  return [{ id: 'objects.add', params: { slideId, avoidOverlap: false, objects: objs } }, { id: 'slides.set', params: { slideId, notes: 'About 1 min. The lecture is three questions, each one raised by the answer to the previous one: a late reward → values; values need many real tries → a model; tables can\'t list real-valued states → a network. Read the goals out loud; come back to them in the summary.' } }]
}

// ---------------------------------------------------------------- slide 3: why should a robot learn?
function why(slideId) {
  const colW = 940, px = L
  const objs = [...header('0.1', 'Part 0 · What is RL?', 'Why should a robot learn?')]
  objs.push(box(px, 236, colW, 250, 'theme:surface', { shadow: true, name: 'Pipeline panel' }))
  objs.push(text(px + 32, 260, colW - 64, 90, 'Your pipeline so far (perception → planning → control) works when…', { size: 34, bold: true }))
  objs.push(text(px + 32, 356, colW - 64, 120, bullets(['you can write down the model: kinematics, dynamics', 'you can write down the cost, and the task is fixed']), { size: 31 }))
  objs.push(box(px, 510, colW, 270, 'theme:surface', { shadow: true, name: 'Learning panel' }))
  objs.push(text(px + 32, 534, colW - 64, 50, 'Learning helps when…', { size: 34, bold: true }))
  objs.push(text(px + 32, 590, colW - 64, 180, bullets(['the physics is hard to model: gravel, cloth, cables', 'there are too many situations for rules', [run('we know '), run('what', { bold: true }), run(' success is, not '), run('how', { bold: true })]]), { size: 31 }))
  objs.push(...key(px, 806, colW, 120, [p([run('RL: ', { bold: true, color: 'theme:heading' }), run('we give a reward; the robot finds out how by trial and error.')])], 32))
  const ix = px + colW + 48
  objs.push(box(ix, 236, R - ix, 690, '#e2d5c1', { radius: 12, name: 'Photo placeholder', content: [p([run('Photo: small two-legged robots walking next to a ball', { italic: true })]), p([run('(pictures from disk come with M2; insert it by hand for now)', { size: 24 })])], color: 'theme:muted', size: 28 }))
  return [{ id: 'objects.add', params: { slideId, avoidOverlap: false, objects: objs } }]
}

// ---------------------------------------------------------------- slide 4: the loop
function loop(slideId) {
  const k = 1.04, ox = 216, oy = 218
  const X = (v) => Math.round(ox + v * k), Y = (v) => Math.round(oy + v * k)
  const objs = [...header('0.2', 'Part 0 · What is RL?', 'The loop behind every RL robot')]
  // The two boxes, with their names inside.
  objs.push(box(X(120), Y(150), Math.round(380 * k), Math.round(170 * k), 'theme:accent1', { radius: 24, name: 'Agent', content: [p([run('Agent', { size: 48, bold: true, font: 'heading' })]), p([run('the robot\'s brain', { size: 28 })])], color: 'theme:onAccent' }))
  objs.push(box(X(932), Y(150), Math.round(380 * k), Math.round(170 * k), 'theme:accent5', { radius: 24, name: 'Environment', content: [p([run('Environment', { size: 48, bold: true, font: 'heading' })]), p([run('body + world + physics', { size: 28, color: '#d5dbe4' })])], color: '#ffffff' }))
  // Action: up from the agent, across, down into the environment.
  objs.push(line(X(310), Y(150), X(310), Y(60), 'theme:accent1', 6), line(X(310), Y(60), X(1122), Y(60), 'theme:accent1', 6), line(X(1122), Y(60), X(1122), Y(150), 'theme:accent1', 6, { arrow: true }))
  // State and reward: down from the environment, across, up into the agent.
  objs.push(line(X(1122), Y(320), X(1122), Y(410), 'theme:accent2', 6), line(X(1122), Y(410), X(310), Y(410), 'theme:accent2', 6), line(X(310), Y(410), X(310), Y(320), 'theme:accent2', 6, { arrow: true }))
  objs.push(text(X(716) - 330, Y(60) - 52, 660, 44, 'action (motor command)', { size: 31, bold: true, color: 'theme:accent1', align: 'center' }))
  objs.push(text(X(716) - 420, Y(410) + 12, 840, 44, 'new state (sensors) + reward (score)', { size: 31, bold: true, color: '#8a5b00', align: 'center' }))
  objs.push(text(X(716) - 150, Y(235) - 24, 300, 48, 'step 0', { size: 35, color: 'theme:muted', align: 'center' }))
  const cw = Math.round((W - 52) / 3), cy = 760
  const cards = [['State', 'theme:accent1', 'What the robot senses right now'], ['Action', 'theme:accent1', 'What the robot does next'], ['Reward', '#8a5b00', 'A number we design. Goal: the most reward in total.']]
  cards.forEach(([h, c, t], i) => {
    const x = L + i * (cw + 26)
    objs.push(box(x, cy, cw, 200, 'theme:surface', { shadow: true, name: `${h} card` }))
    objs.push(text(x + 30, cy + 24, cw - 60, 46, h, { size: 36, bold: true, color: c }))
    objs.push(text(x + 30, cy + 80, cw - 60, 100, t, { size: 31 }))
  })
  return [{ id: 'objects.add', params: { slideId, avoidOverlap: false, objects: objs } }]
}

// ---------------------------------------------------------------- slide 5: the words, on one maze
function vocab(slideId) {
  const objs = [...header('0.3', 'Part 0 · What is RL?', 'The words we need, on one maze')]
  const map = ['cccbccR', 'cbcbcbc', 'cbcccbc', 'cbbbPcc', 'ccccccc']
  const fill = { c: '#ece3d4', b: '#c4b49a', R: 'theme:accent2', P: 'theme:accent5' }
  const size = 104, step = 111, x0 = L, y0 = 240
  const cells = []
  map.forEach((row, r) => [...row].forEach((ch, c) => cells.push(box(x0 + c * step, y0 + r * step, size, size, fill[ch], { radius: 13, ...(ch === 'R' ? { content: [p('+10')], color: 'theme:onAccent', bold: true, size: 34 } : ch === 'P' ? { content: [p('−10')], color: 'theme:onAccent', bold: true, size: 34 } : {}) }))))
  objs.push(...cells)
  const cx = (c) => x0 + c * step + size / 2, cy = (r) => y0 + r * step + size / 2
  const path = [[0, 4], [0, 0], [2, 0], [2, 2], [4, 2], [4, 0], [6, 0]]
  for (let i = 1; i < path.length; i++) objs.push(line(cx(path[i - 1][0]), cy(path[i - 1][1]), cx(path[i][0]), cy(path[i][1]), '#8a5b00', 6, { dash: 'dash' }))
  objs.push(box(cx(0) - 30, cy(4) - 30, 60, 60, 'theme:accent1', { shape: 'ellipse', name: 'Robot' }))
  const mazeBottom = y0 + 5 * step
  objs.push(text(L, mazeBottom + 12, 7 * step, 80, [p([run('Our running example: we come back to this maze in Parts 1 and 2. Every step costs '), run('−1', { color: 'theme:accent6', bold: true }), run('.')])], { size: 25, color: 'theme:muted' }))
  // Definitions: name, symbol, meaning.
  const dx = L + 7 * step + 40, rows = [
    ['State', 's', [run('which square the robot is on')]],
    ['Action', 'a', [run('up, down, left or right')]],
    ['Reward', 'r', [run('−1 per step, +10 charger, −10 stairs')]],
    ['Episode', '', [run('one run from start until charger, stairs, or 200 steps')]],
    ['Return', 'G', [run('total reward of the episode: '), math('r_1 + \\gamma r_2 + \\gamma^2 r_3 + \\dots')]],
    ['Discount', 'γ', [run('a little less than 1: reward later counts a bit less')]],
    ['Policy', 'π', [run('the robot\'s rule: in square '), run('s', { italic: true }), run(', make move '), run('a', { italic: true }), run('. '), run('This is what we want to learn.', { bold: true })]]
  ]
  let y = 236
  for (const [name, sym, meaning] of rows) {
    const h = name === 'Policy' || name === 'Return' ? 84 : 46
    objs.push(text(dx, y, 150, 46, name, { size: 29, color: 'theme:muted' }))
    if (sym) objs.push(text(dx + 150, y - 2, 50, 46, sym, { size: 31, font: 'serif', italic: true, bold: true }))
    objs.push(text(dx + 210, y, R - dx - 210, h, [p(meaning)], { size: 29 }))
    y += h + 22
  }
  objs.push(...key(dx, 852, R - dx, 140, [p([run('Goal of RL: ', { bold: true, color: 'theme:heading' }), run('find the policy π that makes the return '), run('G', { italic: true }), run(' as large as possible. The dashed path scores −9 + 10 = '), run('+1', { bold: true }), run(', the best this maze allows.')])], 28))
  return [{ id: 'objects.add', params: { slideId, avoidOverlap: false, objects: objs } }]
}

// ---------------------------------------------------------------- slide 6: the MDP
function mdp(slideId) {
  const objs = [...header('0.4', 'Part 0 · What is RL?', 'The same words, formally: a Markov decision process')]
  const tw = 1010, c1 = 200, c2 = 420
  const head = (x, w, t) => text(x, 240, w, 36, t, { size: 24, bold: true, font: 'mono', color: 'theme:muted' })
  objs.push(head(L + 14, c1, 'SYMBOL'), head(L + c1 + 14, c2, 'MEANING'), head(L + c1 + c2 + 14, tw - c1 - c2 - 14, 'IN OUR MAZE'))
  objs.push(line(L, 288, L + tw, 288, '#e2d5c1', 2))
  const rows = [
    [[math('S')], 'the states', '35 squares', 62],
    [[math('A')], 'the actions', 'up, down, left, right', 62],
    [[math("P(s' \\mid s, a)")], 'where an action takes you, as a probability: your motion model', 'always the next square (stay put at a wall)', 112],
    [[math('R(s, a)')], 'the reward for it', '−1 per step, +10, −10', 62],
    [[math('\\gamma')], 'the discount', '0.95', 62]
  ]
  let y = 302
  rows.forEach(([sym, meaning, maze, h], i) => {
    const green = i === 2 || i === 3
    objs.push(text(L + 14, y, c1 - 20, h, [p(sym.map((r) => (green ? { ...r, color: 'theme:accent3' } : r)))], { size: 30 }))
    objs.push(text(L + c1 + 14, y, c2 - 28, h, meaning, { size: 29 }))
    objs.push(text(L + c1 + c2 + 14, y, tw - c1 - c2 - 28, h, maze, { size: 29 }))
    y += h + 14
    objs.push(line(L, y - 6, L + tw, y - 6, '#e2d5c1', 2))
  })
  objs.push(...key(L, 820, tw, 150, [p([run('P and R are “the model”. ', { bold: true, color: 'theme:accent3' }), run('Part 1 learns without them. Part 2 learns them, then plans.')])], 30))
  const rx = L + tw + 44, rw = R - rx
  objs.push(box(rx, 236, rw, 330, 'theme:surface', { shadow: true, name: 'Markov panel' }))
  objs.push(text(rx + 30, 258, rw - 60, 46, 'The Markov property', { size: 34, bold: true }))
  objs.push(text(rx + 30, 312, rw - 60, 130, 'What happens next depends only on the current state and action, not on how you got there.', { size: 30 }))
  objs.push(text(rx + 30, 450, rw - 60, 100, 'That is why a robot\'s state includes speeds: a pole\'s angle alone doesn\'t tell you which way it is falling.', { size: 25, color: 'theme:muted' }))
  objs.push(box(rx, 590, rw, 380, 'theme:surface', { shadow: true, name: 'Goal panel' }))
  objs.push(text(rx + 30, 612, rw - 60, 46, 'What we want', { size: 34, bold: true }))
  objs.push({ type: 'latex', layout: { x: rx + 30, y: 672, w: rw - 60, h: 110 }, props: { latex: '\\pi^* = \\arg\\max_\\pi \\; \\mathbb{E}[\\,G\\,]', fontSize: 52, color: 'theme:text' } })
  objs.push(text(rx + 30, 800, rw - 60, 150, [p([run('the policy with the largest expected return. Its values '), math('V^*(s)'), run(' and '), math('Q^*(s, a)'), run(' are what learning and planning compute.')])], { size: 26, color: 'theme:muted' }))
  return [{ id: 'objects.add', params: { slideId, avoidOverlap: false, objects: objs } }]
}

// ---------------------------------------------------------------- run it
const t0 = Date.now()
await call('get_guide')
await call('list_commands')
const made = json(await call('create_presentation', { title: 'RL lecture rebuilt by Claude' }))
await call('run_commands', { label: 'Use the lecture\'s colours and fonts', commands: [{ id: 'deck.setTheme', params: { theme } }, { id: 'deck.set', params: { slideNumbers: true } }] })
let slide = json(await call('get_slide', { slideId: made.firstSlideId }))
const builders = [['Plan for today', plan], ['Why should a robot learn?', why], ['The loop', loop], ['The words, on one maze', vocab], ['The MDP', mdp]]
const ids = []
for (let i = 0; i < builders.length; i++) {
  const [label, build] = builders[i]
  let commands
  if (i === 0) commands = [{ id: 'objects.delete', params: { slideId: made.firstSlideId, ids: slide.components.map((c) => c.id) } }, ...build(made.firstSlideId)]
  else commands = [{ id: 'slides.add', params: { afterSlideId: ids[i - 1], layout: 'blank' } }, ...build('$1.slideId')]
  const r = json(await call('run_commands', { label, commands }))
  ids.push(i === 0 ? made.firstSlideId : r.results[0].slideId)
}
// Look at what check_slide found, and fix it the way an assistant would: taller boxes for text that does not fit,
// the text colour for text that is hard to read. Then look again.
const fixedSlides = []
for (const id of ids) {
  const problems = [...(await call('check_slide', { slideId: id })).content[0].text.matchAll(/^- (\S+) \[(\w+)\]/gm)].map((m) => ({ id: m[1], kind: m[2] }))
  if (problems.length === 0) continue
  const sl = json(await call('get_slide', { slideId: id }))
  const commands = problems.flatMap((pr) => {
    const c = sl.components.find((x) => x.id === pr.id)
    if (!c) return []
    if (pr.kind === 'overflow') return [{ id: 'objects.update', params: { slideId: id, ids: [pr.id], patch: [{ path: 'layout.h', value: Math.ceil(c.layout.h * 1.2) }] } }]
    if (pr.kind === 'contrast') return [{ id: 'objects.update', params: { slideId: id, ids: [pr.id], patch: [{ path: 'props.color', value: 'theme:text' }] } }]
    return []
  })
  if (commands.length > 0) {
    await call('run_commands', { label: 'Fix what the check found', commands })
    fixedSlides.push(id)
  }
}
const report = [`Fixed after the first check: ${fixedSlides.length === 0 ? 'nothing' : fixedSlides.join(', ')}`]
for (let i = 0; i < ids.length; i++) {
  const shot = await call('screenshot_slide', { slideId: ids[i] })
  const img = shot.content.find((c) => c.type === 'image')
  writeFileSync(join(outDir, `m1-rebuild-${i + 2}.png`), Buffer.from(img.data, 'base64'))
  const check = await call('check_slide', { slideId: ids[i] })
  report.push(`Slide ${i + 2}: ${check.content[0].text}`)
}
writeFileSync(join(outDir, 'm1-rebuild-log.txt'), `${report.join('\n\n')}\n\n---- tool calls (${((Date.now() - t0) / 1000).toFixed(1)} s) ----\n${log.join('\n\n')}\n`)
console.log(report.join('\n\n'))
await s.win.waitForTimeout(500)
await s.win.screenshot({ path: join(outDir, 'm1-rebuild-app.png') })
await client.close()
await s.close()
