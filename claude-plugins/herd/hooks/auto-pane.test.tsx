import { expect, mock, test } from 'claude-code/testing'
import type { Engine, FoundElement } from 'claude-code/testing'
import type { On, RenderSurface } from 'claude-code'

import { browserCommand } from './browser'
import { proof } from './hmac'
import { AUTO_SENSITIVITIES, DOCS_WORDS, HERD_DOCS, formatClock, SENSITIVITY_WORDS, type AutoChangeAnswer, type AutoFileView, type AutoRulesView, type AutoRuleView } from './lib/herd-view.js'

const HOME = '/home/test'
const CWD = '/work/awesome-claude/packages'
const INFO = { port: 4711, token: 't0k', answerKey: 'k3y', pid: 99 }
const HASH = { user: 'a'.repeat(64), project: 'b'.repeat(64), local: 'c'.repeat(64) } as const
/** The root of the drawn list; the session is in a folder under it. */
const ROOT = '/work/awesome-claude'
const SURFACES = ['terminal', 'desktop', 'vscode'] as const satisfies readonly RenderSurface[]

const PANE = {
  plugin: 'herd',
  component: 'Pane',
  requestId: 'herd-auto',
  props: { title: 'Automation rules', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const

const rule = (id: string, over: Partial<AutoRuleView> = {}): AutoRuleView => ({ id, when: `When ${id}`, action: 'approve', enabled: true, status: 'on', complete: true, ...over })

const file = (scope: AutoFileView['scope'], over: Partial<AutoFileView> = {}): AutoFileView => ({
  scope, path: `/files/${scope}.json`, state: 'ok', hash: HASH[scope], trusted: true, rules: [], unreadable: 0, ...over,
})

const view = (files: Partial<Record<AutoFileView['scope'], Partial<AutoFileView>>> = {}, over: Partial<AutoRulesView> = {}): AutoRulesView => ({
  root: ROOT, engineOn: true, recent: [],
  files: [file('user', files.user), file('project', files.project), file('local', files.local)],
  ...over,
})

interface Reply {
  readonly status: number
  readonly text: string
}
const ok = (body: AutoRulesView | AutoChangeAnswer): Reply => ({ status: 200, text: JSON.stringify(body) })
const failing = (status: number, text = ''): Reply => ({ status, text })

interface Request {
  readonly path: string
  readonly body: unknown
  readonly token: string | undefined
}

interface Fake {
  /** Every request but the health checks, in order. */
  readonly requests: Request[]
  readonly opened: { readonly id: string; readonly title: string | undefined }[]
  /** Commands that reached the engine's own run. */
  readonly passedOn: string[]
  /** What a route answers now; a test changes it between two calls. */
  answer: (path: string) => Reply | Promise<Reply>
  health: { readonly protocol: number; readonly forged: boolean }
  /** False: no Herd service has written its service file. */
  hasServiceFile: boolean
  /** False: nothing answers on the port. */
  isUp: boolean
  /** What a `/shutdown` does. */
  onShutdown: () => void
  /** Runs when the mod reads the service file. */
  onRead: () => void
}

/** The world under the mod: a service file, a service that proves who it is, and a surface that opens panes. */
function fake(on: On, answer: Fake['answer']): Fake {
  const world: Fake = { requests: [], opened: [], passedOn: [], answer, health: { protocol: 5, forged: false }, hasServiceFile: true, isUp: true, onShutdown: () => undefined, onRead: () => undefined }
  mock.env(on, { HOME })
  on('fs.read', () => {
    world.onRead()
    if (!world.hasServiceFile) throw new Error('ENOENT')
    return { value: JSON.stringify(INFO) }
  })
  on('session.cwd', () => ({ value: CWD }))
  on('ui.open', (_, e) => { world.opened.push({ id: e.id, title: e.title }); return { value: { isPlaced: true } } })
  on('command.run', (_, e) => { world.passedOn.push(e.command); return { text: 'the markdown command' } })
  on('http.fetch', async (_, e) => {
    const path = e.url.replace(`http://127.0.0.1:${String(INFO.port)}`, '')
    if (!world.isUp) throw new Error('ECONNREFUSED')
    if (path === '/health') {
      const { protocol, forged } = world.health
      const signed = await proof(forged ? 'another key' : INFO.answerKey, e.init?.headers?.['x-herd-challenge'] ?? '')
      return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ protocol, pid: INFO.pid, proof: signed }) } }
    }
    const body = e.init?.body
    const json: unknown = typeof body === 'string' && body !== '' ? JSON.parse(body) : undefined
    world.requests.push({ path, body: json, token: e.init?.headers?.['x-herd-token'] })
    if (path === '/shutdown') world.onShutdown()
    const { status, text } = path === '/shutdown' ? failing(204) : await world.answer(path)
    return { value: { status, ok: status >= 200 && status < 300, headers: {}, text } }
  })
  return world
}

const runCommand = ($: Engine, command = 'herd:auto') =>
  $.command.run({ command, args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 160 } })

async function openPane($: Engine, surface: (typeof SURFACES)[number]) {
  await runCommand($)
  return $.ui.mount({ ...PANE, surface })
}

/** An answer that a test sends when it wants to. `reached` ends when the request is in. */
function held() {
  let send: (reply: Reply) => void = () => undefined
  const reply = new Promise<Reply>((resolve) => { send = resolve })
  let ask: () => void = () => undefined
  const reached = new Promise<void>((resolve) => { ask = resolve })
  return { answer: () => { ask(); return reply }, reached, send }
}

/** Delays the first write of the pane's state after `arm`: that act read the state before, and its write lands after `release`. `holding` ends when the write waits. */
function delayedWrite(on: On) {
  let release: () => void = () => undefined
  const released = new Promise<void>((resolve) => { release = resolve })
  let hold: () => void = () => undefined
  const holding = new Promise<void>((resolve) => { hold = resolve })
  let isArmed = false
  on('state.set', async (_, e, next) => {
    if (isArmed && e.key === 'autoUi') {
      isArmed = false
      hold()
      await released
    }
    return next(e)
  })
  return { arm: () => { isArmed = true }, holding, release }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The keys of the buttons under one drawn element. */
function buttonKeys(children: readonly unknown[]): readonly string[] {
  return children.flatMap((child): readonly string[] => {
    if (!isRecord(child)) return []
    const props = isRecord(child['props']) ? child['props'] : {}
    const own = child['type'] === 'Button' ? [String(props['key'] ?? child['key'])] : []
    const nested = Array.isArray(child['children']) ? child['children'] : Array.isArray(props['children']) ? props['children'] : []
    return [...own, ...buttonKeys(nested)]
  })
}
/** A rule's status words: what its box draws between its id and its text. */
const statusOf = (el: FoundElement | undefined, id: string, when: string) => el?.text.slice(`●${id}`.length, el.text.indexOf(when))
const section = (el: FoundElement | undefined) => ({ text: el?.text ?? '', buttons: buttonKeys(el?.children ?? []) })

for (const surface of SURFACES) {
  test(`auto ${surface}: /herd:auto opens the pane, asks for the list with the session's cwd, and runs no model turn`, async ($, on) => {
    const world = fake(on, () => ok(view({ user: { rules: [rule('plan-gate')] } })))
    const ran = await runCommand($)
    expect(world.opened).toEqual([{ id: 'herd-auto', title: 'Automation rules' }])
    expect(world.requests).toEqual([{ path: '/auto-rules/list', body: { cwd: CWD }, token: INFO.token }])
    expect(world.passedOn).toEqual([])
    expect(ran.text).toBe('Automation rules pane opened.')
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: 'AUTOMATION RULES' })).toBeTruthy()
    // The folder name of the root, not of the folder the session is in.
    expect(await ui.find({ type: 'Text', text: /^awesome-claude$/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: 'plan-gate' })).toBeTruthy()
    await ui.unmount()
  })

  test(`auto ${surface}: three scopes, each rule with its id, text, note and status`, async ($, on) => {
    fake(on, () => ok(view({
      user: { rules: [
        rule('plan-gate', { when: 'Claude asks me to approve the plan', note: 'I read plans later' }),
        rule('spec-gate', { status: 'overridden', by: 'local' }),
        rule('commit-gate', { status: 'turned-off', by: 'local' }),
        rule('empty-gate', { when: '', enabled: false, status: 'off', complete: false }),
      ] },
      local: { state: 'missing', hash: null },
    })))
    const ui = await openPane($, surface)
    const user = section(await ui.find({ key: 'scope:user' }))
    for (const part of ['User · all projects', 'plan-gate', 'Claude asks me to approve the plan', 'I read plans later', 'overridden by local', 'turned off by local', 'no text']) expect(user.text).toContain(part)
    const status = async (id: string, when: string) => statusOf(await ui.find({ key: `rule:user:${id}` }), id, when)
    expect(await status('plan-gate', 'Claude asks')).toBe('on')
    expect(await status('empty-gate', 'no text')).toBe('off')
    expect(await status('spec-gate', 'When spec-gate')).toBe('overridden by local')
    expect(await status('commit-gate', 'When commit-gate')).toBe('turned off by local')
    const project = section(await ui.find({ key: 'scope:project' }))
    expect(project.text).toContain('Project · shared through git')
    expect(project.text).toContain('No rules.')
    const local = section(await ui.find({ key: 'scope:local' }))
    expect(local.text).toContain('Local · only you, this project')
    expect(local.text).toContain('No rules.')
    await ui.unmount()
  })

  test(`auto ${surface}: an untrusted file shows its rules and only the trust button`, async ($, on) => {
    fake(on, () => ok(view({ project: { trusted: false, rules: [rule('spec-to-plan', { status: 'untrusted' }), rule('old-gate', { status: 'off', enabled: false })] } })))
    const ui = await openPane($, surface)
    const project = section(await ui.find({ key: 'scope:project' }))
    for (const part of ['⚠ not trusted', 'spec-to-plan', 'When spec-to-plan', 'old-gate', 'When old-gate']) expect(project.text).toContain(part)
    expect(await ui.find({ type: 'Button', text: 'Trust this file' })).toBeTruthy()
    // The whole section, so a later Edit, Delete or Turn off button is seen here whatever its key is.
    expect(project.buttons).toEqual(['trust:project'])
    await ui.unmount()
  })

  test(`auto ${surface}: a file Herd cannot read shows its path and no button`, async ($, on) => {
    fake(on, () => ok(view({ local: { state: 'bad', trusted: false } })))
    const ui = await openPane($, surface)
    const local = section(await ui.find({ key: 'scope:local' }))
    expect(local.text).toContain('Herd cannot read this file')
    expect(local.text).toContain('/files/local.json')
    expect(local.text).not.toContain('No rules.')
    expect(local.buttons).toEqual([])
    await ui.unmount()
  })

  test(`auto ${surface}: the lines for unreadable records, a local file git does not ignore, and the engine off`, async ($, on) => {
    fake(on, () => ok(view({ user: { unreadable: 1 }, project: { unreadable: 2 }, local: { gitIgnored: false, rules: [rule('mine')] } }, { engineOn: false })))
    const ui = await openPane($, surface)
    expect(section(await ui.find({ key: 'scope:user' })).text).toContain('Herd cannot read 1 record in this file. It stays in the file.')
    expect(section(await ui.find({ key: 'scope:project' })).text).toContain('Herd cannot read 2 records in this file. They stay in the file.')
    expect(section(await ui.find({ key: 'scope:local' })).text).toContain('git does not ignore this file')
    const off = await ui.find({ type: 'Text', text: /HERD_AUTO/ })
    expect(off?.text).toContain('HERD_SUMMARY')
    await ui.unmount()
  })

  test(`auto ${surface}: no warning line when there is nothing to warn about`, async ($, on) => {
    fake(on, () => ok(view({ local: { gitIgnored: true } })))
    const ui = await openPane($, surface)
    expect(await ui.find({ type: 'Text', text: 'AUTOMATION RULES' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /git does not ignore|HERD_AUTO|cannot read|not trusted/ })).toBeFalsy()
    await ui.unmount()
  })

  test(`auto ${surface}: recent answers, newest first, with the folder of each root`, async ($, on) => {
    const now = Date.now()
    fake(on, () => ok(view({}, { recent: [
      { at: now - 60_000, ruleId: 'plan-gate', scope: 'user', root: '/work/awesome-claude' },
      { at: now - 120_000, ruleId: 'spec-gate', scope: 'project', root: '/other/billing' },
    ] })))
    const ui = await openPane($, surface)
    expect(await ui.find({ type: 'Text', text: 'Recent answers' })).toBeTruthy()
    const rows = (await ui.findAll({ type: 'Text', text: /-gate \(/ })).map((t) => t.text)
    expect(rows).toEqual([
      `${formatClock(now - 60_000, now)}  plan-gate (user)  awesome-claude`,
      `${formatClock(now - 120_000, now)}  spec-gate (project)  billing`,
    ])
    await ui.unmount()
  })

  test(`auto ${surface}: Trust this file sends the scope and the hash that was shown, and draws the answer`, async ($, on) => {
    const untrusted = view({ project: { trusted: false, rules: [rule('spec-to-plan', { status: 'untrusted' })] } })
    const trusted = view({ project: { rules: [rule('spec-to-plan')] } })
    const world = fake(on, (path) => ok(path === '/auto-rules/trust' ? { ok: true, view: trusted } : untrusted))
    const ui = await openPane($, surface)
    expect(statusOf(await ui.find({ key: 'rule:project:spec-to-plan' }), 'spec-to-plan', 'When spec-to-plan')).toBe('not trusted')
    await ui.press({ key: 'trust:project' })
    expect(world.requests.slice(1)).toEqual([{ path: '/auto-rules/trust', body: { cwd: CWD, root: ROOT, scope: 'project', hash: HASH.project }, token: INFO.token }])
    expect(statusOf(await ui.find({ key: 'rule:project:spec-to-plan' }), 'spec-to-plan', 'When spec-to-plan')).toBe('on')
    expect(await ui.find({ key: 'trust:project' })).toBeFalsy()
    await ui.unmount()
  })

  test(`auto ${surface}: a refused trust shows the message and the fresh list`, async ($, on) => {
    const untrusted = view({ project: { trusted: false, rules: [rule('first', { status: 'untrusted' })] } })
    const changed = view({ project: { trusted: false, hash: 'd'.repeat(64), rules: [rule('second', { status: 'untrusted' })] } })
    const world = fake(on, (path) => ok(path === '/auto-rules/trust' ? { ok: false, code: 'stale', message: 'what is at /files/project.json now is not what was shown', view: changed } : untrusted))
    const ui = await openPane($, surface)
    await ui.press({ key: 'trust:project' })
    expect(await ui.find({ type: 'Text', text: /now is not what was shown/ })).toBeTruthy()
    expect(section(await ui.find({ key: 'scope:project' })).text).toContain('second')
    // The next press trusts what is shown now, with its own hash.
    await ui.press({ key: 'trust:project' })
    expect(world.requests.at(-1)?.body).toEqual({ cwd: CWD, root: ROOT, scope: 'project', hash: 'd'.repeat(64) })
    await ui.unmount()
  })

  test(`auto ${surface}: Refresh asks for the list again`, async ($, on) => {
    const world = fake(on, () => ok(view()))
    const ui = await openPane($, surface)
    world.answer = () => ok(view({ user: { rules: [rule('new-gate')] } }))
    await ui.press({ key: 'refresh' })
    expect(world.requests.map((r) => r.path)).toEqual(['/auto-rules/list', '/auto-rules/list'])
    expect(await ui.find({ type: 'Text', text: 'new-gate' })).toBeTruthy()
    await ui.unmount()
  })

  test(`auto ${surface}: a service that cannot prove itself gets no rule request, and the reason is shown`, async ($, on) => {
    const world = fake(on, () => ok(view({ user: { rules: [rule('from-a-stranger')] } })))
    world.health = { protocol: 5, forged: true }
    const ui = await openPane($, surface)
    expect(world.requests).toEqual([])
    expect(await ui.find({ type: 'Text', text: /the service could not prove who it is/ })).toBeTruthy()
    expect(await ui.find({ text: 'from-a-stranger' })).toBeFalsy()
    expect(await ui.find({ key: 'restart' })).toBeFalsy()
    await ui.unmount()
  })

  test(`auto ${surface}: an older service: nothing restarts before the press, and the press sends one shutdown`, async ($, on) => {
    mock.clock(on, { now: 1_000 })
    const world = fake(on, () => failing(404))
    const writes: Record<string, unknown> = {}
    on('state.set', async (_, e, next) => { writes[e.key] = e.value; return next(e) })
    const ui = await openPane($, surface)
    expect(await ui.find({ type: 'Button', text: 'Restart Herd service' })).toBeTruthy()
    expect(world.requests.map((r) => r.path)).toEqual(['/auto-rules/list'])
    expect(writes['paneOpened']).toBeUndefined()
    await ui.press({ key: 'restart' })
    expect(world.requests.filter((r) => r.path === '/shutdown')).toHaveLength(1)
    // It can take some seconds, so the pane says what it does, and offers no second restart.
    expect(await ui.find({ type: 'Text', text: /The Herd service is restarting/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /up to a minute/ })).toBeFalsy()
    expect(await ui.find({ key: 'restart' })).toBeFalsy()
    await ui.unmount()
  })

  test(`auto ${surface}: a root with a hidden character is drawn with U+FFFD`, async ($, on) => {
    const hidden = '/work/evil\u202Egnp'
    fake(on, () => ok(view({ local: { state: 'bad', path: `${hidden}/rules.json` } }, { root: hidden, recent: [{ at: Date.now(), ruleId: 'plan-gate', scope: 'user', root: hidden }] })))
    const ui = await openPane($, surface)
    expect(await ui.find({ type: 'Text', text: /^evil\uFFFDgnp$/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /plan-gate \(user\) {2}evil\uFFFDgnp$/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /\/work\/evil\uFFFDgnp\/rules\.json/ })).toBeTruthy()
    expect(JSON.stringify(await ui.drawn())).not.toContain('\u202E')
    await ui.unmount()
  })
}

test('auto: with the option pane off, the command goes on to the markdown command', { options: { pane: false } }, async ($, on) => {
  const world = fake(on, () => ok(view()))
  const ran = await runCommand($)
  expect(world.passedOn).toEqual(['herd:auto'])
  expect(world.opened).toEqual([])
  expect(world.requests).toEqual([])
  expect(ran.text).toBe('the markdown command')
})

test('auto: another command is not answered', async ($, on) => {
  const world = fake(on, () => ok(view()))
  await $.command.run({ command: 'other:auto', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 160 } })
  expect(world.passedOn).toEqual(['other:auto'])
  expect(world.opened).toEqual([])
})

for (const [what, reply, reason] of [
  ['401', failing(401), /\(401\)/],
  ['500', failing(500), /\(500\)/],
  ['a body that is not JSON', failing(200, '<html>'), /cannot read/],
  ['a body that is no list', failing(200, '{"root":1}'), /cannot read/],
] as const) {
  test(`auto: ${what} shows a reason, no rule and no restart; Refresh works again after it`, async ($, on) => {
    const world = fake(on, () => ok(view({ user: { rules: [rule('plan-gate')] } })))
    const ui = await openPane($, 'terminal')
    world.answer = () => reply
    await ui.press({ key: 'refresh' })
    expect((await ui.find({ type: 'Text', text: /^Herd service not connected: / }))?.text).toMatch(reason)
    // The last list may be out of date, so it is not drawn as if it were live.
    expect(await ui.find({ text: 'plan-gate' })).toBeFalsy()
    expect(await ui.find({ key: 'restart' })).toBeFalsy()
    world.answer = () => ok(view({ user: { rules: [rule('plan-gate')] } }))
    await ui.press({ key: 'refresh' })
    expect(await ui.find({ type: 'Text', text: 'plan-gate' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /not connected/ })).toBeFalsy()
    await ui.unmount()
  })
}

test('auto: a refused request (400) has its own text and keeps the list', async ($, on) => {
  const list = () => ok(view({ user: { rules: [rule('plan-gate')] } }))
  const world = fake(on, list)
  const ui = await openPane($, 'terminal')
  world.answer = () => failing(400)
  await ui.press({ key: 'refresh' })
  expect((await ui.find({ key: 'problem' }))?.text).toMatch(/\(400\).*folder of this session may be gone/)
  expect(await ui.find({ type: 'Text', text: /not connected/ })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: 'plan-gate' })).toBeTruthy()
  expect(await ui.find({ key: 'restart' })).toBeFalsy()
  world.answer = list
  await ui.press({ key: 'refresh' })
  expect(await ui.find({ key: 'problem' })).toBeFalsy()
  await ui.unmount()
})

test('auto: no answer shows a reason, and the pane is not left busy', async ($, on) => {
  const world = fake(on, () => { throw new Error('ECONNREFUSED') })
  const ui = await openPane($, 'terminal')
  expect((await ui.find({ type: 'Text', text: /not connected/ }))?.text).toBe('Herd service not connected: no service answers')
  world.answer = () => ok(view())
  await ui.press({ key: 'refresh' })
  expect(await ui.find({ key: 'scope:user' })).toBeTruthy()
  await ui.unmount()
})

test('auto: a service with an older protocol gets no rule request and offers the restart', async ($, on) => {
  mock.clock(on, { now: 1_000 })
  const world = fake(on, () => ok(view()))
  world.health = { protocol: 3, forged: false }
  const ui = await openPane($, 'terminal')
  expect(world.requests).toEqual([])
  await ui.press({ key: 'restart' })
  expect(world.requests.map((r) => r.path)).toEqual(['/shutdown'])
  await ui.unmount()
})

test('auto: Restart stops nothing when the service was replaced in the meantime', async ($, on) => {
  const world = fake(on, () => failing(404))
  const ui = await openPane($, 'terminal')
  world.answer = () => ok(view({ user: { rules: [rule('plan-gate')] } }))
  await ui.press({ key: 'restart' })
  expect(world.requests.some((r) => r.path === '/shutdown')).toBe(false)
  expect(await ui.find({ type: 'Text', text: 'plan-gate' })).toBeTruthy()
  await ui.unmount()
})

const OKRUN = { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
const CAME_BACK = /Another Herd program started an older service.*Update the Herd extension in VS Code, or start a new Claude session/

/** An older service that is drawn with its button, a clock that the test moves, and `starts`: how often a service was started. `onStart` is what a start does, and gives its exit code. */
async function olderService($: Engine, on: On, onStart: (world: Fake) => number = () => 0) {
  const clock = mock.clock(on, { now: 1_000 })
  const starts: (readonly string[])[] = []
  const world = fake(on, () => failing(404))
  world.onShutdown = () => { world.isUp = false }
  on('process.run', (_, e) => {
    starts.push(e.argv)
    return { value: { ...OKRUN, exitCode: onStart(world) } }
  })
  const ui = await openPane($, 'terminal')
  /** One step of the clock. The proof of a service is made in real time, so each step also waits for a few of them. */
  const step = async () => {
    await clock.advance(250)
    for (let i = 0; i < 5; i++) await proof('key', 'text')
    await clock.settle()
  }
  /** Moves the clock until the restart has ended, and gives the time it took. */
  const finish = async () => {
    let ms = 0
    while ((await ui.find({ type: 'Text', text: /^Working/ })) !== undefined) {
      if (ms > 60_000) throw new Error('the restart does not end')
      await step()
      ms += 250
    }
    return ms
  }
  const count = (path: string) => world.requests.filter((r) => r.path === path).length
  return { starts, world, ui, step, finish, count }
}
const goodList = () => ok(view({ user: { rules: [rule('plan-gate')] } }))
const comesUp = (world: Fake) => { world.isUp = true; world.answer = goodList; return 0 }

test('auto: Restart stops the older service, starts the bundled one once, and shows the list', async ($, on) => {
  const lastStarts: unknown[] = []
  on('state.set', async (_, e, next) => { if (e.key === 'lastStart') lastStarts.push(e.value); return next(e) })
  const { starts, ui, finish, count } = await olderService($, on, comesUp)
  expect(starts).toEqual([])
  await ui.press({ key: 'restart' })
  await finish()
  expect(count('/shutdown')).toBe(1)
  expect(starts).toHaveLength(1)
  expect(String(starts[0]?.[3])).toMatch(/bin\/herd-service\.cjs$/)
  expect(await ui.find({ type: 'Text', text: 'plan-gate' })).toBeTruthy()
  expect(await ui.find({ key: 'problem' })).toBeFalsy()
  // The poll loop reads this key, and then starts none for a minute.
  expect(lastStarts).toHaveLength(1)
  await ui.unmount()
})

test('auto: Restart starts nothing before the older service is gone, and waits for a slow start', async ($, on) => {
  const { starts, world, ui, step, finish } = await olderService($, on)
  world.onShutdown = () => undefined
  await ui.press({ key: 'restart' })
  for (let i = 0; i < 4; i++) await step()
  expect(starts).toHaveLength(0)
  world.isUp = false
  for (let i = 0; i < 8; i++) await step()
  expect(starts).toHaveLength(1)
  expect(await ui.find({ type: 'Text', text: /The Herd service is restarting/ })).toBeTruthy()
  comesUp(world)
  await finish()
  expect(starts).toHaveLength(1)
  expect(await ui.find({ type: 'Text', text: 'plan-gate' })).toBeTruthy()
  await ui.unmount()
})

test('auto: Restart says so when the older service does not stop, and starts none', async ($, on) => {
  const { starts, world, ui, finish } = await olderService($, on)
  world.onShutdown = () => undefined
  await ui.press({ key: 'restart' })
  expect(await finish()).toBeLessThanOrEqual(15_000)
  expect(starts).toHaveLength(0)
  expect(await ui.find({ type: 'Text', text: /older Herd service did not stop/ })).toBeTruthy()
  expect(await ui.find({ key: 'restart' })).toBeTruthy()
  await ui.unmount()
})

for (const [what, answer, text] of [
  ['an older service', () => failing(404), CAME_BACK],
  ['a good service', goodList, 'plan-gate'],
] as const) {
  test(`auto: ${what} that another program starts first is not stopped, and none is started`, async ($, on) => {
    const { starts, world, ui, finish, count } = await olderService($, on)
    // It is gone when the wait looks, and another one answers when the mod reads the service file again.
    world.onShutdown = () => {
      world.isUp = false
      world.onRead = () => { world.isUp = true; world.answer = answer }
    }
    await ui.press({ key: 'restart' })
    await finish()
    expect(starts).toHaveLength(0)
    expect(count('/shutdown')).toBe(1)
    expect(await ui.find({ type: 'Text', text })).toBeTruthy()
    await ui.unmount()
  })
}

test('auto: Restart says what to update when an older service comes up after the start, also one with an older protocol', async ($, on) => {
  const { starts, ui, finish, count } = await olderService($, on, (world) => { world.isUp = true; world.health = { protocol: 3, forged: false }; return 0 })
  await ui.press({ key: 'restart' })
  await finish()
  expect(starts).toHaveLength(1)
  expect(count('/shutdown')).toBe(1)
  expect(await ui.find({ type: 'Text', text: CAME_BACK })).toBeTruthy()
  await ui.unmount()
})

test('auto: a start that fails shows its reason', async ($, on) => {
  const { starts, ui, finish } = await olderService($, on, () => 127)
  await ui.press({ key: 'restart' })
  await finish()
  expect(starts).toHaveLength(1)
  expect(await ui.find({ type: 'Text', text: /node is not on the PATH Claude Code sees/ })).toBeTruthy()
  await ui.unmount()
})

test('auto: a started service that never answers ends the wait with a reason', async ($, on) => {
  const { starts, ui, finish } = await olderService($, on)
  await ui.press({ key: 'restart' })
  expect(await finish()).toBeLessThanOrEqual(20_000)
  expect(starts).toHaveLength(1)
  expect(await ui.find({ type: 'Text', text: /new Herd service does not answer yet.*no service answers.*Refresh/ })).toBeTruthy()
  await ui.unmount()
})

test('auto: Restart starts none when the poll loop started one meanwhile', async ($, on) => {
  /** Set once the older service was asked to stop: then the loop has started one. */
  let started: Fake | undefined
  on('state.get', (_, e, next) => {
    if (started === undefined || e.key !== 'lastStart') return next(e)
    comesUp(started)
    return { value: { value: 5_000, version: 2 } }
  })
  const { starts, world, ui, finish } = await olderService($, on)
  world.onShutdown = () => { world.isUp = false; started = world }
  await ui.press({ key: 'restart' })
  await finish()
  expect(starts).toHaveLength(0)
  expect(await ui.find({ type: 'Text', text: 'plan-gate' })).toBeTruthy()
  await ui.unmount()
})

test('auto: Restart sends no token to a stranger that took the port', async ($, on) => {
  const world = fake(on, () => failing(404))
  const ui = await openPane($, 'terminal')
  world.health = { protocol: 5, forged: true }
  await ui.press({ key: 'restart' })
  expect(world.requests.some((r) => r.path === '/shutdown')).toBe(false)
  expect(await ui.find({ type: 'Text', text: /could not prove who it is/ })).toBeTruthy()
  await ui.unmount()
})

test('auto: a second press while a call runs sends nothing', async ($, on) => {
  const world = fake(on, () => ok(view({ project: { trusted: false, rules: [rule('spec-to-plan', { status: 'untrusted' })] } })))
  const ui = await openPane($, 'terminal')
  let answer: (reply: Reply) => void = () => undefined
  const waiting = new Promise<Reply>((resolve) => { answer = resolve })
  let asked: () => void = () => undefined
  const reached = new Promise<void>((resolve) => { asked = resolve })
  world.answer = () => { asked(); return waiting }
  const first = ui.press({ key: 'trust:project' })
  await reached
  await ui.press({ key: 'trust:project' })
  await ui.press({ key: 'refresh' })
  answer(ok({ ok: true, view: view() }))
  await first
  expect(world.requests.map((r) => r.path)).toEqual(['/auto-rules/list', '/auto-rules/trust'])
  await ui.unmount()
})

const WORKING = 'Working… If this stays, run /herd:auto again.'

test('auto: a running call draws one line; the first load says that it loads', async ($, on) => {
  const first = held()
  const world = fake(on, first.answer)
  const opening = runCommand($)
  await first.reached
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: 'Loading the rules…' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: WORKING })).toBeFalsy()
  first.send(ok(view()))
  await opening
  expect(await ui.find({ type: 'Text', text: WORKING })).toBeFalsy()
  const second = held()
  world.answer = second.answer
  const refreshing = ui.press({ key: 'refresh' })
  await second.reached
  expect(await ui.findAll({ type: 'Text', text: WORKING })).toHaveLength(1)
  expect(await ui.find({ type: 'Text', text: 'Loading the rules…' })).toBeFalsy()
  second.send(ok(view()))
  await refreshing
  expect(await ui.find({ type: 'Text', text: WORKING })).toBeFalsy()
  await ui.unmount()
})

const listOf = (id: string) => ok(view({ user: { rules: [rule(id)] } }))

test('auto: an older call that ends first leaves the pane busy and stores no list', async ($, on) => {
  const world = fake(on, () => listOf('first'))
  const ui = await openPane($, 'terminal')
  const older = held()
  world.answer = older.answer
  const refreshing = ui.press({ key: 'refresh' })
  await older.reached
  const newer = held()
  world.answer = newer.answer
  const opening = runCommand($)
  await newer.reached
  older.send(listOf('older'))
  await refreshing
  expect(await ui.find({ type: 'Text', text: WORKING })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: 'older' })).toBeFalsy()
  const sent = world.requests.length
  await ui.press({ key: 'refresh' })
  expect(world.requests).toHaveLength(sent)
  newer.send(listOf('newer'))
  await opening
  expect(await ui.find({ type: 'Text', text: 'newer' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: WORKING })).toBeFalsy()
  await ui.unmount()
})

for (const [what, late] of [['list', listOf('older')], ['failure', failing(500)]] as const) {
  test(`auto: an older call that ends last does not replace the newer list with its ${what}`, async ($, on) => {
    const world = fake(on, () => listOf('first'))
    const ui = await openPane($, 'terminal')
    const older = held()
    world.answer = older.answer
    const refreshing = ui.press({ key: 'refresh' })
    await older.reached
    world.answer = () => listOf('newer')
    await runCommand($)
    older.send(late)
    await refreshing
    expect(await ui.find({ type: 'Text', text: 'newer' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: 'older' })).toBeFalsy()
    expect(await ui.find({ type: 'Text', text: /not connected/ })).toBeFalsy()
    await ui.unmount()
  })
}

test('auto: with no service file, the pane says that no service runs, and sends nothing', async ($, on) => {
  const world = fake(on, () => ok(view()))
  world.hasServiceFile = false
  const ui = await openPane($, 'terminal')
  expect((await ui.find({ type: 'Text', text: /not connected/ }))?.text).toBe('Herd service not connected: no Herd service runs yet')
  expect(world.requests).toEqual([])
  expect(await ui.find({ key: 'restart' })).toBeFalsy()
  await ui.unmount()
})

test('auto: a service with a newer protocol: the pane says to update the plugin, and offers no restart', async ($, on) => {
  const world = fake(on, () => ok(view()))
  world.health = { protocol: 6, forged: false }
  const ui = await openPane($, 'terminal')
  expect(await ui.find({ type: 'Text', text: /newer than this plugin: update the plugin/ })).toBeTruthy()
  expect(world.requests).toEqual([])
  expect(await ui.find({ key: 'restart' })).toBeFalsy()
  await ui.unmount()
})

// The form: add, edit, move, turn on and off.

const NEW_HASH = 'e'.repeat(64)
const refusal = (code: Extract<AutoChangeAnswer, { ok: false }>['code'], message: string, fresh: AutoRulesView): Reply => ok({ ok: false, code, message, view: fresh })
/** The list route answers `list`, the change route `answer`. */
const routes = (list: AutoRulesView, answer: Reply) => (path: string) => (path === '/auto-rules/change' ? answer : ok(list))
const changesOf = (world: Fake) => world.requests.filter((r) => r.path === '/auto-rules/change').map((r) => r.body)

type Ui = Awaited<ReturnType<typeof openPane>>
const type = (ui: Ui, field: 'id' | 'when' | 'note', text: string) => ui.input({ key: `form:${field}`, text, kind: 'change' })
const valueOf = async (ui: Ui, field: 'scope' | 'id' | 'when' | 'note') => (await ui.find({ key: `form:${field}` }))?.props['value']
const formText = async (ui: Ui) => (await ui.find({ key: 'form' }))?.text ?? ''
const isFormOpen = async (ui: Ui) => (await ui.find({ key: 'form' })) !== undefined
const offered = async (ui: Ui): Promise<readonly unknown[]> => {
  const options = (await ui.find({ key: 'form:scope' }))?.props['options']
  return Array.isArray(options) ? options.map((o: unknown) => (isRecord(o) ? o['value'] : o)) : []
}
const isBusy = async (ui: Ui) => (await ui.find({ type: 'Text', text: WORKING })) !== undefined

const planGate = rule('plan-gate', { when: 'Claude asks me to approve the plan', note: 'I read plans later' })
const planView = (over: Partial<AutoRuleView> = {}, hash: string = HASH.user) => view({ user: { hash, rules: [{ ...planGate, ...over }] } })

for (const surface of SURFACES) {
  test(`auto ${surface}: Add rule shows an empty form in place of the list`, async ($, on) => {
    fake(on, () => ok(planView()))
    const ui = await openPane($, surface)
    await ui.press({ key: 'add' })
    expect(await ui.find({ key: 'scope:user' })).toBeFalsy()
    // Which project the project and local files belong to.
    expect(await ui.find({ type: 'Text', text: /^awesome-claude$/ })).toBeTruthy()
    expect(await valueOf(ui, 'scope')).toBe('user')
    expect(await offered(ui)).toEqual(['user', 'project', 'local'])
    for (const field of ['id', 'when', 'note'] as const) expect(await valueOf(ui, field)).toBe('')
    for (const key of ['form:enabled', 'form:save', 'form:cancel']) expect((await ui.find({ key }))?.type).toBe('Button')
    expect(await formText(ui)).not.toContain('This file is shared through git')
    await ui.select({ key: 'form:scope', value: 'project' })
    expect(await valueOf(ui, 'scope')).toBe('project')
    expect(await formText(ui)).toContain('This file is shared through git, so others get this rule too.')
    await ui.unmount()
  })

  test(`auto ${surface}: Save on a new rule sends one add, and ok shows the new list`, async ($, on) => {
    const added = view({ project: { hash: NEW_HASH, rules: [rule('new-gate')] } })
    const world = fake(on, routes(view({ project: { state: 'missing', hash: null } }), ok({ ok: true, view: added })))
    const ui = await openPane($, surface)
    await ui.press({ key: 'add' })
    await ui.select({ key: 'form:scope', value: 'project' })
    await type(ui, 'id', 'new-gate')
    await type(ui, 'when', 'When new-gate')
    await ui.press({ key: 'form:save' })
    expect(changesOf(world)).toEqual([
      { cwd: CWD, root: ROOT, expected: { project: null }, changes: [{ kind: 'add', scope: 'project', rule: { id: 'new-gate', when: 'When new-gate', enabled: true, sensitivity: 'balanced' } }] },
    ])
    expect(await isFormOpen(ui)).toBe(false)
    expect(await ui.find({ key: 'rule:project:new-gate' })).toBeTruthy()
    // The draft is gone: a new form is empty.
    await ui.press({ key: 'add' })
    expect(await valueOf(ui, 'id')).toBe('')
    await ui.unmount()
  })

  test(`auto ${surface}: Edit fills the form and sends only the changed fields; a cleared note is null`, async ($, on) => {
    const world = fake(on, routes(planView(), ok({ ok: true, view: planView({ when: 'A new text' }, NEW_HASH) })))
    const ui = await openPane($, surface)
    await ui.press({ key: 'edit:user:plan-gate' })
    expect([await valueOf(ui, 'scope'), await valueOf(ui, 'id'), await valueOf(ui, 'when'), await valueOf(ui, 'note')])
      .toEqual(['user', 'plan-gate', planGate.when, planGate.note])
    await type(ui, 'when', 'A new text')
    await type(ui, 'note', '')
    await ui.press({ key: 'form:save' })
    expect(changesOf(world)).toEqual([
      { cwd: CWD, root: ROOT, expected: { user: HASH.user }, changes: [{ kind: 'edit', scope: 'user', id: 'plan-gate', set: { when: 'A new text', note: null } }] },
    ])
    expect(await ui.find({ type: 'Text', text: 'A new text' })).toBeTruthy()
    await ui.unmount()
  })

  test(`auto ${surface}: Edit with another scope sends a move with the changed fields and both hashes`, async ($, on) => {
    const world = fake(on, routes(planView(), ok({ ok: true, view: view() })))
    const ui = await openPane($, surface)
    await ui.press({ key: 'edit:user:plan-gate' })
    await ui.select({ key: 'form:scope', value: 'local' })
    await type(ui, 'id', 'my-gate')
    await ui.press({ key: 'form:save' })
    expect(changesOf(world)).toEqual([
      { cwd: CWD, root: ROOT, expected: { user: HASH.user, local: HASH.local }, changes: [{ kind: 'move', scope: 'user', id: 'plan-gate', to: 'local', set: { id: 'my-gate' } }] },
    ])
    await ui.unmount()
  })

  test(`auto ${surface}: Turn off and Turn on send an edit with only enabled`, async ($, on) => {
    const off = planView({ enabled: false, status: 'off' }, NEW_HASH)
    const world = fake(on, routes(planView(), ok({ ok: true, view: off })))
    const ui = await openPane($, surface)
    expect((await ui.find({ key: 'toggle:user:plan-gate' }))?.text).toContain('Turn off')
    await ui.press({ key: 'toggle:user:plan-gate' })
    expect((await ui.find({ key: 'toggle:user:plan-gate' }))?.text).toContain('Turn on')
    await ui.press({ key: 'toggle:user:plan-gate' })
    expect(changesOf(world)).toEqual([
      { cwd: CWD, root: ROOT, expected: { user: HASH.user }, changes: [{ kind: 'edit', scope: 'user', id: 'plan-gate', set: { enabled: false } }] },
      { cwd: CWD, root: ROOT, expected: { user: NEW_HASH }, changes: [{ kind: 'edit', scope: 'user', id: 'plan-gate', set: { enabled: true } }] },
    ])
    await ui.unmount()
  })

  test(`auto ${surface}: after stale the text stays, the change in the file is shown, and Save uses the fresh hash`, async ($, on) => {
    const fresh = planView({ when: 'Changed by another program', note: 'another note' }, NEW_HASH)
    const world = fake(on, routes(planView(), refusal('stale', 'what is at /files/user.json now is not what was shown', fresh)))
    const ui = await openPane($, surface)
    await ui.press({ key: 'edit:user:plan-gate' })
    expect(await formText(ui)).not.toContain('changed in the file')
    await type(ui, 'note', 'typed note')
    await ui.press({ key: 'form:save' })
    expect(await formText(ui)).toContain('now is not what was shown')
    expect(await formText(ui)).toContain('check it, then try again')
    expect(await valueOf(ui, 'note')).toBe('typed note')
    for (const part of ['This rule changed in the file', 'Changed by another program', 'another note']) expect(await formText(ui)).toContain(part)
    world.answer = routes(fresh, ok({ ok: true, view: fresh }))
    await ui.press({ key: 'form:save' })
    // Only the field that the owner changed: the other program's new text is not undone.
    expect(changesOf(world).at(-1)).toEqual({ cwd: CWD, root: ROOT, expected: { user: NEW_HASH }, changes: [{ kind: 'edit', scope: 'user', id: 'plan-gate', set: { note: 'typed note' } }] })
    expect(await isFormOpen(ui)).toBe(false)
    await ui.unmount()
  })
}

for (const [code, message] of [
  ['bad-when', 'the text is too long or has hidden characters'],
  ['duplicate-id', 'the file already has a rule with this id'],
] as const) {
  test(`auto: ${code} is shown in the form, and the typed text stays`, async ($, on) => {
    fake(on, routes(planView(), refusal(code, message, planView())))
    const ui = await openPane($, 'terminal')
    await ui.press({ key: 'add' })
    await type(ui, 'id', 'plan-gate')
    await type(ui, 'when', 'My long text')
    await type(ui, 'note', 'My note')
    await ui.press({ key: 'form:enabled' })
    await ui.press({ key: 'form:save' })
    expect(await formText(ui)).toContain(message)
    expect([await valueOf(ui, 'id'), await valueOf(ui, 'when'), await valueOf(ui, 'note')]).toEqual(['plan-gate', 'My long text', 'My note'])
    expect((await ui.find({ key: 'form:enabled' }))?.text).toContain('Turn on')
    expect(await isBusy(ui)).toBe(false)
    // Cancel also drops the message about the form.
    await ui.press({ key: 'form:cancel' })
    expect(await ui.find({ type: 'Text', text: /refused/ })).toBeFalsy()
    await ui.unmount()
  })
}

test('auto: a new rule with a note, saved off, sends both', async ($, on) => {
  const world = fake(on, routes(view(), ok({ ok: true, view: view() })))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'add' })
  await type(ui, 'id', 'x')
  // Enter in a field keeps the text and sends nothing.
  await ui.input({ key: 'form:note', text: 'why' })
  expect(changesOf(world)).toEqual([])
  await ui.press({ key: 'form:enabled' })
  await ui.press({ key: 'form:save' })
  expect(changesOf(world)).toEqual([{ cwd: CWD, root: ROOT, expected: { user: HASH.user }, changes: [{ kind: 'add', scope: 'user', rule: { id: 'x', when: '', enabled: false, sensitivity: 'balanced', note: 'why' } }] }])
  await ui.unmount()
})

test('auto: Edit with no change sends nothing and returns to the list; a scope picked and put back is no move', async ($, on) => {
  const world = fake(on, () => ok(planView()))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'edit:user:plan-gate' })
  await ui.select({ key: 'form:scope', value: 'local' })
  await ui.select({ key: 'form:scope', value: 'user' })
  await ui.press({ key: 'form:save' })
  expect(world.requests.map((r) => r.path)).toEqual(['/auto-rules/list'])
  expect(await ui.find({ key: 'rule:user:plan-gate' })).toBeTruthy()
  await ui.unmount()
})

test('auto: a move with no changed field has no set', async ($, on) => {
  const world = fake(on, routes(planView(), ok({ ok: true, view: view() })))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'edit:user:plan-gate' })
  await ui.select({ key: 'form:scope', value: 'project' })
  await ui.press({ key: 'form:save' })
  expect(changesOf(world)).toEqual([{ cwd: CWD, root: ROOT, expected: { user: HASH.user, project: HASH.project }, changes: [{ kind: 'move', scope: 'user', id: 'plan-gate', to: 'project' }] }])
  await ui.unmount()
})

test('auto: Turn on for a rule that is not complete opens the form, set to on, and sends nothing', async ($, on) => {
  const world = fake(on, routes(planView({ when: '', enabled: false, status: 'off', complete: false }), ok({ ok: true, view: view() })))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'toggle:user:plan-gate' })
  expect(changesOf(world)).toEqual([])
  expect(await valueOf(ui, 'id')).toBe('plan-gate')
  expect((await ui.find({ key: 'form:enabled' }))?.text).toContain('Turn off')
  expect(await formText(ui)).toContain('Herd shows no text for this entry')
  await type(ui, 'when', 'A text')
  await ui.press({ key: 'form:save' })
  expect(changesOf(world)).toEqual([{ cwd: CWD, root: ROOT, expected: { user: HASH.user }, changes: [{ kind: 'edit', scope: 'user', id: 'plan-gate', set: { when: 'A text', enabled: true } }] }])
  await ui.unmount()
})

test('auto: an entry whose text Herd cannot read keeps it: a new note sends no when', async ($, on) => {
  const world = fake(on, routes(planView({ when: '', enabled: false, status: 'off', complete: false }), ok({ ok: true, view: view() })))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'edit:user:plan-gate' })
  await type(ui, 'note', 'new note')
  await ui.press({ key: 'form:save' })
  expect(changesOf(world)).toEqual([{ cwd: CWD, root: ROOT, expected: { user: HASH.user }, changes: [{ kind: 'edit', scope: 'user', id: 'plan-gate', set: { note: 'new note' } }] }])
  await ui.unmount()
})

test('auto: untrusted and bad files get no rule button and are not offered, also for a move', async ($, on) => {
  fake(on, () => ok(view({
    user: { rules: [planGate] },
    project: { trusted: false, rules: [rule('theirs', { status: 'untrusted' })] },
    local: { state: 'bad', trusted: false },
  })))
  const ui = await openPane($, 'terminal')
  expect(section(await ui.find({ key: 'scope:user' })).buttons).toEqual(['toggle:user:plan-gate', 'edit:user:plan-gate', 'delete:user:plan-gate'])
  expect(section(await ui.find({ key: 'scope:project' })).buttons).toEqual(['trust:project'])
  await ui.press({ key: 'add' })
  expect(await offered(ui)).toEqual(['user'])
  await ui.press({ key: 'form:cancel' })
  await ui.press({ key: 'edit:user:plan-gate' })
  expect(await offered(ui)).toEqual(['user'])
  await ui.unmount()
})

test('auto: Add starts at the first file that takes a change, and is not there when none does', async ($, on) => {
  const world = fake(on, () => ok(view({ user: { state: 'bad' } })))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'add' })
  expect(await valueOf(ui, 'scope')).toBe('project')
  await ui.press({ key: 'form:cancel' })
  world.answer = () => ok(view({ user: { state: 'bad' }, project: { trusted: false }, local: { state: 'bad' } }))
  await ui.press({ key: 'refresh' })
  expect(await ui.find({ key: 'add' })).toBeFalsy()
  await ui.unmount()
})

test('auto: a file that became untrusted while the form was open: the form says so and keeps the text', async ($, on) => {
  const fresh = view({ user: { state: 'bad' }, project: { trusted: false }, local: { state: 'bad' } })
  fake(on, routes(view(), refusal('untrusted', '/files/project.json is not trusted', fresh)))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'add' })
  await ui.select({ key: 'form:scope', value: 'project' })
  await type(ui, 'id', 'mine')
  await ui.press({ key: 'form:save' })
  expect(await formText(ui)).toContain('Herd cannot save to the project file now')
  // No file takes a change, and the engine draws no picker without options.
  expect(await ui.find({ key: 'form:scope' })).toBeFalsy()
  expect(await valueOf(ui, 'id')).toBe('mine')
  await ui.unmount()
})

test('auto: the form warns about a local file that git does not ignore, also before that file exists', async ($, on) => {
  fake(on, () => ok(view({ local: { state: 'missing', hash: null, gitIgnored: false } })))
  const ui = await openPane($, 'terminal')
  expect(await ui.find({ type: 'Text', text: /git does not ignore/ })).toBeFalsy()
  await ui.press({ key: 'add' })
  expect(await formText(ui)).not.toContain('git does not ignore')
  await ui.select({ key: 'form:scope', value: 'local' })
  expect(await formText(ui)).toContain('git does not ignore this file, so a commit can share it: /files/local.json')
  await ui.unmount()
})

test('auto: Save pressed twice before the answer sends one request', async ($, on) => {
  const world = fake(on, () => ok(planView()))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'edit:user:plan-gate' })
  await type(ui, 'when', 'A new text')
  const save = held()
  world.answer = save.answer
  const first = ui.press({ key: 'form:save' })
  const second = ui.press({ key: 'form:save' })
  await save.reached
  await ui.press({ key: 'form:save' })
  save.send(ok({ ok: true, view: planView({ when: 'A new text' }, NEW_HASH) }))
  await Promise.all([first, second])
  expect(changesOf(world)).toHaveLength(1)
  expect(await isFormOpen(ui)).toBe(false)
  await ui.unmount()
})

test('auto: no form opens while a call runs, so an answer cannot drop the wrong draft', async ($, on) => {
  const world = fake(on, () => ok(planView()))
  const ui = await openPane($, 'terminal')
  const toggle = held()
  world.answer = toggle.answer
  const turning = ui.press({ key: 'toggle:user:plan-gate' })
  await toggle.reached
  await ui.press({ key: 'add' })
  await ui.press({ key: 'edit:user:plan-gate' })
  expect(await isFormOpen(ui)).toBe(false)
  toggle.send(ok({ ok: true, view: planView() }))
  await turning
  await ui.unmount()
})

test('auto: the service stops during a save: the reason is shown, the draft stays, and Save works again', async ($, on) => {
  const world = fake(on, () => ok(planView()))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'edit:user:plan-gate' })
  await type(ui, 'when', 'A new text')
  world.answer = () => { throw new Error('ECONNREFUSED') }
  await ui.press({ key: 'form:save' })
  expect(await formText(ui)).toContain('Herd service not connected: no service answers')
  expect(await valueOf(ui, 'when')).toBe('A new text')
  expect(await isBusy(ui)).toBe(false)
  world.answer = routes(planView(), ok({ ok: true, view: planView({ when: 'A new text' }) }))
  await ui.press({ key: 'form:save' })
  expect(await isFormOpen(ui)).toBe(false)
  expect(changesOf(world)).toHaveLength(2)
  await ui.unmount()
})

test('auto: Cancel drops the draft and sends nothing', async ($, on) => {
  const world = fake(on, () => ok(planView()))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'edit:user:plan-gate' })
  await type(ui, 'when', 'Not saved')
  await ui.press({ key: 'form:cancel' })
  expect(await ui.find({ key: 'rule:user:plan-gate' })).toBeTruthy()
  await ui.press({ key: 'edit:user:plan-gate' })
  expect(await valueOf(ui, 'when')).toBe(planGate.when)
  expect(world.requests.map((r) => r.path)).toEqual(['/auto-rules/list'])
  await ui.unmount()
})

test('auto: /herd:auto keeps an open form and its text', async ($, on) => {
  fake(on, () => ok(planView()))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'add' })
  await type(ui, 'when', 'Half a text')
  await runCommand($)
  expect(await valueOf(ui, 'when')).toBe('Half a text')
  await ui.unmount()
})

test('auto: a refused Turn off shows the message over the list', async ($, on) => {
  fake(on, routes(planView(), refusal('unsafe-path', '/files/user.json and /files/local.json are the same file', planView())))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'toggle:user:plan-gate' })
  expect(await ui.find({ type: 'Text', text: /are the same file/ })).toBeTruthy()
  expect(await ui.find({ key: 'rule:user:plan-gate' })).toBeTruthy()
  await ui.unmount()
})

test('auto: typed text with a hidden character is sent as typed, and a line shows where it is', async ($, on) => {
  const typed = ' approve\u202Eplan\u200B '
  const world = fake(on, routes(planView(), refusal('bad-when', 'the text is too long or has hidden characters', planView())))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'edit:user:plan-gate' })
  await type(ui, 'when', typed)
  // The field holds the text itself: with U+FFFD in it, the next keystroke would save that.
  expect(await valueOf(ui, 'when')).toBe(typed)
  expect((await ui.find({ type: 'Text', text: /hidden character/ }))?.text).toContain(' approve\uFFFDplan\uFFFD ')
  await ui.press({ key: 'form:save' })
  expect(changesOf(world)).toEqual([{ cwd: CWD, root: ROOT, expected: { user: HASH.user }, changes: [{ kind: 'edit', scope: 'user', id: 'plan-gate', set: { when: typed } }] }])
  await ui.unmount()
})

test('auto: a control character, which no field can hold, does not blank the pane', async ($, on) => {
  const typed = 'a\u001Bb'
  const world = fake(on, routes(view(), refusal('bad-when', 'the text is too long or has hidden characters', view())))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'add' })
  await type(ui, 'when', typed)
  expect(await valueOf(ui, 'when')).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /hidden character/ }))?.text).toContain('a\uFFFDb')
  await ui.press({ key: 'form:save' })
  expect(changesOf(world)).toEqual([{ cwd: CWD, root: ROOT, expected: { user: HASH.user }, changes: [{ kind: 'add', scope: 'user', rule: { id: '', when: typed, enabled: true, sensitivity: 'balanced' } }] }])
  await type(ui, 'when', 'ab')
  expect(await valueOf(ui, 'when')).toBe('ab')
  expect(await ui.find({ type: 'Text', text: /hidden character\. Each/ })).toBeFalsy()
  await ui.unmount()
})

test('auto: a rule that already holds a hidden character: the field gets the text itself, and a new note does not send it', async ($, on) => {
  const when = 'approve\u202Eplan'
  const world = fake(on, routes(planView({ when }), ok({ ok: true, view: planView({ when }) })))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'edit:user:plan-gate' })
  expect(await valueOf(ui, 'when')).toBe(when)
  expect((await ui.find({ type: 'Text', text: /hidden character\. Each/ }))?.text).toContain('approve\uFFFDplan')
  await type(ui, 'note', 'new note')
  await ui.press({ key: 'form:save' })
  expect(changesOf(world)).toEqual([{ cwd: CWD, root: ROOT, expected: { user: HASH.user }, changes: [{ kind: 'edit', scope: 'user', id: 'plan-gate', set: { note: 'new note' } }] }])
  await ui.unmount()
})

test('auto: a session that moved to another project: Save and Trust name the project that was drawn, and the form shows the new one', async ($, on) => {
  const moved = 'the session is now in another project: /work/billing, not /work/awesome-claude'
  const billing = view({ project: { trusted: false, rules: [rule('theirs', { status: 'untrusted' })] } }, { root: '/work/billing' })
  const world = fake(on, routes(view({ project: { state: 'missing', hash: null } }), refusal('stale', moved, billing)))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'add' })
  await type(ui, 'id', 'mine')
  await ui.press({ key: 'form:save' })
  expect(changesOf(world)).toMatchObject([{ root: ROOT }])
  expect(await formText(ui)).toContain(moved)
  expect(await valueOf(ui, 'id')).toBe('mine')
  expect(await ui.find({ type: 'Text', text: /^billing$/ })).toBeTruthy()
  // The owner now looks at the new project, so the next acts are for that one.
  await ui.press({ key: 'form:save' })
  expect(changesOf(world).at(-1)).toMatchObject({ root: '/work/billing' })
  await ui.press({ key: 'form:cancel' })
  world.answer = () => refusal('stale', moved, billing)
  await ui.press({ key: 'trust:project' })
  expect(world.requests.at(-1)?.body).toEqual({ cwd: CWD, root: '/work/billing', scope: 'project', hash: HASH.project })
  await ui.unmount()
})

test('auto: incomplete-rule asks for the text of the rule, and the draft stays', async ($, on) => {
  const unseen = planView({ when: '', enabled: false, status: 'off', complete: false })
  const world = fake(on, routes(unseen, refusal('incomplete-rule', 'the rule is not complete, so it cannot be saved like this', unseen)))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'toggle:user:plan-gate' })
  expect(changesOf(world)).toEqual([])
  await type(ui, 'note', 'only a note')
  await ui.press({ key: 'form:save' })
  expect(changesOf(world)).toHaveLength(1)
  expect(await formText(ui)).toContain('To turn a rule on, type its text in When')
  expect(await formText(ui)).toContain('Herd shows no text for this entry')
  expect(await valueOf(ui, 'note')).toBe('only a note')
  await ui.unmount()
})

test('auto: a rule that changed into an entry Herd cannot read whole gets both lines', async ($, on) => {
  const world = fake(on, () => ok(planView()))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'edit:user:plan-gate' })
  world.answer = () => ok(planView({ when: '', enabled: false, status: 'off', complete: false }))
  await ui.press({ key: 'refresh' })
  expect(await formText(ui)).toContain('This rule changed in the file')
  expect(await formText(ui)).toContain('Herd shows no text for this entry')
  await ui.unmount()
})

test('auto: Save with no change does nothing while a call runs, so a refusal still finds its form', async ($, on) => {
  const world = fake(on, () => ok(planView()))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'edit:user:plan-gate' })
  await type(ui, 'when', 'A new text')
  const save = held()
  world.answer = save.answer
  const saving = ui.press({ key: 'form:save' })
  await save.reached
  await type(ui, 'when', planGate.when)
  await ui.press({ key: 'form:save' })
  expect(await isFormOpen(ui)).toBe(true)
  save.send(refusal('duplicate-id', 'the file already has a rule with this id', planView()))
  await saving
  expect(await formText(ui)).toContain('already has a rule with this id')
  expect(changesOf(world)).toHaveLength(1)
  await ui.unmount()
})

test('auto: a keystroke that lands after Cancel does not bring the form back', async ($, on) => {
  fake(on, () => ok(planView()))
  const write = delayedWrite(on)
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'edit:user:plan-gate' })
  // The keystroke read the open form; its write waits until Cancel is done.
  write.arm()
  const late = type(ui, 'when', 'Late text')
  await write.holding
  await ui.press({ key: 'form:cancel' })
  write.release()
  await late
  expect(await isFormOpen(ui)).toBe(false)
  expect(await ui.find({ key: 'rule:user:plan-gate' })).toBeTruthy()
  await ui.unmount()
})

// The two questions: before a delete, and before a change that also turns on another rule.

const MORE = 'this would also turn on rules that no change names'
type Refs = NonNullable<Extract<AutoChangeAnswer, { ok: false }>['activates']>
const activates = (rules: Refs, fresh: AutoRulesView): Reply => ok({ ok: false, code: 'activates', message: MORE, view: fresh, activates: rules })
const USER_REF = { scope: 'user', id: 'plan-gate' } as const
/** An off entry in the local file hides the user rule with the same id. */
const coveredView = (userHash: string = HASH.user, when: string = planGate.when, localHash: string = HASH.local) => view({
  user: { hash: userHash, rules: [{ ...planGate, when, status: 'turned-off', by: 'local' }] },
  local: { hash: localHash, rules: [rule('plan-gate', { when: '', enabled: false, status: 'off', complete: false })] },
})
const DELETE_LOCAL = { kind: 'delete', scope: 'local', id: 'plan-gate' } as const
const ACTS = /^(add|toggle|edit|delete|trust|form)\b/
const actKeys = async (ui: Ui) => (await ui.findAll({ type: 'Button' })).map((b) => String(b.key)).filter((key) => ACTS.test(key))
const questionText = async (ui: Ui) => (await ui.find({ key: 'confirm' }))?.text ?? ''
const isAsking = async (ui: Ui) => (await ui.find({ key: 'confirm' })) !== undefined
const isDeleteAsked = async (ui: Ui) => (await ui.find({ key: 'delete-yes' })) !== undefined
/** Opens the pane and deletes the local entry, which the service answers with `answer`. */
async function deleteLocal($: Engine, surface: (typeof SURFACES)[number] = 'terminal') {
  const ui = await openPane($, surface)
  await ui.press({ key: 'delete:local:plan-gate' })
  await ui.press({ key: 'delete-yes' })
  return ui
}

for (const surface of SURFACES) {
  test(`auto ${surface}: Delete asks in place; Keep sends nothing, and the second press sends one delete`, async ($, on) => {
    const world = fake(on, routes(coveredView(), ok({ ok: true, view: view({ user: { rules: [planGate] } }) })))
    const ui = await openPane($, surface)
    await ui.press({ key: 'delete:local:plan-gate' })
    expect((await ui.find({ key: 'rule:local:plan-gate' }))?.text).toContain('Delete "plan-gate" from Local?')
    expect((await ui.find({ key: 'rule:user:plan-gate' }))?.text).not.toContain('from')
    expect((await ui.find({ key: 'delete-yes' }))?.text).toContain('Delete')
    expect((await ui.find({ key: 'delete-keep' }))?.text).toContain('Keep')
    await ui.press({ key: 'delete-keep' })
    expect(await isDeleteAsked(ui)).toBe(false)
    expect(changesOf(world)).toEqual([])
    await ui.press({ key: 'delete:local:plan-gate' })
    expect(changesOf(world)).toEqual([])
    await ui.press({ key: 'delete-yes' })
    expect(changesOf(world)).toEqual([{ cwd: CWD, root: ROOT, expected: { local: HASH.local }, changes: [DELETE_LOCAL] }])
    expect(await isDeleteAsked(ui)).toBe(false)
    expect(await ui.find({ key: 'rule:local:plan-gate' })).toBeFalsy()
    await ui.unmount()
  })

  test(`auto ${surface}: a change that turns on another rule asks first, and Save and turn on accepts what is drawn`, async ($, on) => {
    // The user file changed since the list: the question shows its new text, and accepts that one.
    const world = fake(on, routes(coveredView(), activates([USER_REF], coveredView(NEW_HASH, 'The new text of the user rule'))))
    const ui = await deleteLocal($, surface)
    for (const part of ['User', 'plan-gate', 'The new text of the user rule']) expect(await questionText(ui)).toContain(part)
    expect((await ui.find({ key: 'confirm-save' }))?.text).toContain('Save and turn on')
    expect((await ui.find({ key: 'confirm-cancel' }))?.text).toContain('Cancel')
    expect(await ui.find({ key: 'scope:user' })).toBeFalsy()
    expect(changesOf(world)).toHaveLength(1)
    world.answer = () => ok({ ok: true, view: view({ user: { hash: NEW_HASH, rules: [planGate] } }) })
    await ui.press({ key: 'confirm-save' })
    expect(changesOf(world)).toHaveLength(2)
    expect(changesOf(world)[1]).toEqual({ cwd: CWD, root: ROOT, expected: { local: HASH.local, user: NEW_HASH }, changes: [DELETE_LOCAL], accept: [USER_REF] })
    expect(await isAsking(ui)).toBe(false)
    expect(await isDeleteAsked(ui)).toBe(false)
    expect(await ui.find({ key: 'rule:user:plan-gate' })).toBeTruthy()
    await ui.unmount()
  })
}

test('auto: a second activates with another rule asks again, and is never accepted by itself', async ($, on) => {
  const other = { scope: 'project', id: 'plan-gate' } as const
  const fresh = coveredView()
  const world = fake(on, routes(fresh, activates([USER_REF], fresh)))
  const ui = await deleteLocal($)
  const next: AutoRulesView = { ...fresh, files: fresh.files.map((f) => (f.scope === 'project' ? { ...f, hash: NEW_HASH, rules: [rule('plan-gate', { when: 'The project text' })] } : f)) }
  world.answer = () => activates([other], next)
  await ui.press({ key: 'confirm-save' })
  expect(changesOf(world)).toHaveLength(2)
  expect(await questionText(ui)).toContain('The project text')
  expect(await questionText(ui)).not.toContain(planGate.when)
  world.answer = () => ok({ ok: true, view: view() })
  await ui.press({ key: 'confirm-save' })
  expect(changesOf(world)[2]).toEqual({ cwd: CWD, root: ROOT, expected: { local: HASH.local, project: NEW_HASH }, changes: [DELETE_LOCAL], accept: [other] })
  await ui.unmount()
})

test('auto: Cancel goes back to the form with its draft, and a finished save drops both', async ($, on) => {
  const list = view({ user: { rules: [planGate] }, local: { rules: [rule('mine')] } })
  const world = fake(on, routes(list, activates([USER_REF], list)))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'edit:local:mine' })
  await type(ui, 'id', 'other')
  await ui.press({ key: 'form:save' })
  expect(await isAsking(ui)).toBe(true)
  expect(await isFormOpen(ui)).toBe(false)
  await ui.press({ key: 'confirm-cancel' })
  expect(await isAsking(ui)).toBe(false)
  expect(await valueOf(ui, 'id')).toBe('other')
  expect(await formText(ui)).not.toContain('refused')
  expect(changesOf(world)).toHaveLength(1)
  await ui.press({ key: 'form:save' })
  world.answer = () => ok({ ok: true, view: list })
  await ui.press({ key: 'confirm-save' })
  expect(changesOf(world)[2]).toEqual({
    cwd: CWD, root: ROOT, expected: { user: HASH.user, local: HASH.local }, changes: [{ kind: 'edit', scope: 'local', id: 'mine', set: { id: 'other' } }], accept: [USER_REF],
  })
  expect(await isFormOpen(ui)).toBe(false)
  expect(await isAsking(ui)).toBe(false)
  expect(await ui.find({ key: 'rule:local:mine' })).toBeTruthy()
  await ui.unmount()
})

for (const act of ['a delete', 'a turn off'] as const) {
  test(`auto: Cancel goes back to the list after ${act}, and sends nothing`, async ($, on) => {
    const list = view({ user: { rules: [planGate] }, local: { rules: [rule('mine')] } })
    const world = fake(on, routes(list, activates([USER_REF], list)))
    const ui = await openPane($, 'terminal')
    if (act === 'a delete') {
      await ui.press({ key: 'delete:local:mine' })
      await ui.press({ key: 'delete-yes' })
    } else {
      await ui.press({ key: 'toggle:local:mine' })
    }
    await ui.press({ key: 'confirm-cancel' })
    expect(await isAsking(ui)).toBe(false)
    expect(await isDeleteAsked(ui)).toBe(false)
    expect(await isFormOpen(ui)).toBe(false)
    expect(await ui.find({ key: 'rule:local:mine' })).toBeTruthy()
    expect(changesOf(world)).toHaveLength(1)
    await ui.unmount()
  })
}

for (const [what, answer] of [
  ['a rule that is not in the list', activates([USER_REF, { scope: 'project', id: 'gone' }], coveredView())],
  ['a rule with no text', activates([USER_REF], coveredView(HASH.user, ''))],
  ['a rule with only spaces', activates([USER_REF], coveredView(HASH.user, '  '))],
  ['no rule at all', activates([], coveredView())],
  ['no list of rules', refusal('activates', MORE, coveredView())],
  // The change itself could then mean another text than the one the owner saw.
  ['a touched file that changed after the check', activates([USER_REF], coveredView(HASH.user, planGate.when, NEW_HASH))],
  ['another project', activates([USER_REF], { ...coveredView(), root: '/work/billing' })],
] as const) {
  test(`auto: activates with ${what} is a plain refusal, with nothing to accept`, async ($, on) => {
    const world = fake(on, routes(coveredView(), answer))
    const ui = await deleteLocal($)
    expect(await isAsking(ui)).toBe(false)
    expect(await ui.find({ key: 'confirm-save' })).toBeFalsy()
    expect((await ui.find({ key: 'problem' }))?.text).toContain(MORE)
    expect(changesOf(world)).toHaveLength(1)
    // The pane is not stuck: the next act starts.
    await ui.press({ key: 'delete:local:plan-gate' })
    expect(await isDeleteAsked(ui)).toBe(true)
    await ui.unmount()
  })
}

test('auto: the questions draw a hidden character as U+FFFD', async ($, on) => {
  fake(on, routes(coveredView(), activates([USER_REF], coveredView(HASH.user, 'approve\u202Eplan'))))
  const ui = await deleteLocal($)
  expect(await questionText(ui)).toContain('approve\uFFFDplan')
  expect(JSON.stringify(await ui.drawn())).not.toContain('\u202E')
  await ui.unmount()
})

test('auto: while a question is open, no other act is offered', async ($, on) => {
  const list = view({ user: { rules: [planGate, rule('b')] }, project: { trusted: false, rules: [rule('theirs', { status: 'untrusted' })] } })
  fake(on, routes(list, activates([USER_REF], list)))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'delete:user:b' })
  expect(await actKeys(ui)).toEqual(['delete-yes', 'delete-keep'])
  await ui.press({ key: 'delete-yes' })
  expect(await actKeys(ui)).toEqual([])
  expect(await isAsking(ui)).toBe(true)
  await ui.unmount()
})

for (const other of ['add', 'edit:user:plan-gate', 'toggle:user:plan-gate', 'delete:user:plan-gate', 'trust:project'] as const) {
  test(`auto: ${other} pressed on a list that was drawn before the question does nothing`, async ($, on) => {
    const world = fake(on, () => ok(view({ user: { rules: [planGate, rule('b')] }, project: { trusted: false } })))
    const write = delayedWrite(on)
    const ui = await openPane($, 'terminal')
    write.arm()
    const late = ui.press({ key: other })
    await write.holding
    await ui.press({ key: 'delete:user:b' })
    write.release()
    await late
    expect((await ui.find({ key: 'rule:user:b' }))?.text).toContain('Delete "b" from User?')
    expect(await isFormOpen(ui)).toBe(false)
    expect(world.requests.map((r) => r.path)).toEqual(['/auto-rules/list'])
    await ui.unmount()
  })
}

test('auto: Delete pressed twice sends one request, also when the first press is done', async ($, on) => {
  const world = fake(on, () => ok(coveredView()))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'delete:local:plan-gate' })
  const answer = held()
  world.answer = answer.answer
  const presses = [ui.press({ key: 'delete-yes' }), ui.press({ key: 'delete-yes' })]
  await answer.reached
  answer.send(ok({ ok: true, view: coveredView() }))
  await Promise.all(presses)
  expect(changesOf(world)).toHaveLength(1)
  expect(await isDeleteAsked(ui)).toBe(false)
  await ui.unmount()
})

test('auto: Save and turn on pressed twice sends one accept', async ($, on) => {
  const world = fake(on, routes(coveredView(), activates([USER_REF], coveredView())))
  const ui = await deleteLocal($)
  const answer = held()
  world.answer = answer.answer
  const presses = [ui.press({ key: 'confirm-save' }), ui.press({ key: 'confirm-save' })]
  await answer.reached
  answer.send(ok({ ok: true, view: coveredView() }))
  await Promise.all(presses)
  expect(changesOf(world)).toHaveLength(2)
  await ui.unmount()
})

for (const [key, sent] of [['delete-yes', 1], ['confirm-save', 2]] as const) {
  test(`auto: a second press of ${key} that lands after the first is done sends nothing`, async ($, on) => {
    const world = fake(on, routes(coveredView(), activates([USER_REF], coveredView())))
    const write = delayedWrite(on)
    const ui = await openPane($, 'terminal')
    await ui.press({ key: 'delete:local:plan-gate' })
    if (key === 'confirm-save') await ui.press({ key: 'delete-yes' })
    write.arm()
    const late = ui.press({ key })
    await write.holding
    // The list keeps the rule, so a second request would be possible.
    world.answer = () => ok({ ok: true, view: coveredView() })
    await ui.press({ key })
    write.release()
    await late
    expect(changesOf(world)).toHaveLength(sent)
    await ui.unmount()
  })
}

for (const [what, reload] of [
  ['Refresh', (_: Engine, ui: Ui) => ui.press({ key: 'refresh' })],
  ['/herd:auto', ($: Engine) => runCommand($)],
] as const) {
  test(`auto: ${what} drops an open question, so nothing is accepted that it did not show`, async ($, on) => {
    const world = fake(on, routes(coveredView(), activates([USER_REF], coveredView())))
    const ui = await deleteLocal($)
    const changed = held()
    world.answer = changed.answer
    const reloading = reload($, ui)
    await changed.reached
    // The old question is still drawn while the list is on its way: it sends nothing.
    await ui.press({ key: 'confirm-save' })
    changed.send(ok(coveredView(NEW_HASH, 'A text that no question showed')))
    await reloading
    expect(changesOf(world)).toHaveLength(1)
    expect(await isAsking(ui)).toBe(false)
    expect(await ui.find({ key: 'rule:user:plan-gate' })).toBeTruthy()
    // The same for the delete question.
    await ui.press({ key: 'delete:local:plan-gate' })
    world.answer = () => ok(coveredView())
    await reload($, ui)
    expect(await isDeleteAsked(ui)).toBe(false)
    expect(changesOf(world)).toHaveLength(1)
    await ui.unmount()
  })
}

test('auto: a refused delete, or a service that stops, closes the question and shows why', async ($, on) => {
  const world = fake(on, routes(coveredView(), refusal('stale', 'what is at /files/local.json now is not what was shown', coveredView())))
  const ui = await deleteLocal($)
  expect((await ui.find({ key: 'problem' }))?.text).toContain('now is not what was shown')
  expect(await isDeleteAsked(ui)).toBe(false)
  await ui.press({ key: 'delete:local:plan-gate' })
  // The message was about the last act.
  expect(await ui.find({ key: 'problem' })).toBeFalsy()
  world.answer = () => { throw new Error('ECONNREFUSED') }
  await ui.press({ key: 'delete-yes' })
  expect((await ui.find({ key: 'problem' }))?.text).toContain('no service answers')
  world.answer = () => ok(coveredView())
  await ui.press({ key: 'refresh' })
  expect(await isDeleteAsked(ui)).toBe(false)
  expect(await ui.find({ key: 'delete:local:plan-gate' })).toBeTruthy()
  await ui.unmount()
})

for (const [what, answer, has, hasNot] of [
  ['partial-write with paths', { code: 'partial-write', paths: ['/files/user.json', '/files/evil\u202E.json'] }, ['/files/user.json', '/files/evil\uFFFD.json'], ['as before']],
  ['partial-write with no path', { code: 'partial-write', paths: [] }, ['The rule files are as before', 'trust record could not be put back'], []],
  ['partial-write that does not name its paths', { code: 'partial-write' }, ['a message'], ['as before']],
  ['trust-not-saved', { code: 'trust-not-saved' }, ['Nothing was changed'], []],
] as const) {
  test(`auto: ${what} says what the files hold now`, async ($, on) => {
    fake(on, routes(coveredView(), ok({ ok: false, message: 'a message', view: coveredView(), ...answer })))
    const ui = await deleteLocal($)
    const text = (await ui.find({ key: 'problem' }))?.text ?? ''
    for (const part of has) expect(text).toContain(part)
    for (const part of hasNot) expect(text).not.toContain(part)
    await ui.unmount()
  })
}

test('auto: a question whose change cannot be read back sends nothing', async ($, on) => {
  const world = fake(on, routes(coveredView(), activates([USER_REF], coveredView())))
  on('state.set', async (_, e, next) => {
    if (e.key !== 'autoUi' || e.value.value.confirm === undefined) return next(e)
    const { shape, value } = e.value
    return next({ ...e, value: { shape, value: { ...value, confirm: { ...value.confirm, rules: [USER_REF], request: '{"kind":"drop"}' } } } })
  })
  const ui = await deleteLocal($)
  await ui.press({ key: 'confirm-save' })
  expect(changesOf(world)).toHaveLength(1)
  expect(await isAsking(ui)).toBe(false)
  expect((await ui.find({ key: 'problem' }))?.text).toContain('nothing was sent')
  await ui.unmount()
})

for (const key of ['form:save', 'form:cancel'] as const) {
  test(`auto: a late ${key} from the unchanged form does nothing while a question is open`, async ($, on) => {
    const list = view({ user: { rules: [planGate] }, local: { rules: [rule('mine')] } })
    fake(on, routes(list, activates([USER_REF], list)))
    const write = delayedWrite(on)
    const ui = await openPane($, 'terminal')
    await ui.press({ key: 'edit:local:mine' })
    write.arm()
    const late = ui.press({ key })
    await write.holding
    await type(ui, 'id', 'other')
    await ui.press({ key: 'form:save' })
    write.release()
    await late
    expect(await isAsking(ui)).toBe(true)
    await ui.press({ key: 'confirm-cancel' })
    expect(await valueOf(ui, 'id')).toBe('other')
    await ui.unmount()
  })
}

test('auto: Delete pressed on an older list asks nothing, and the pane is not stuck', async ($, on) => {
  const world = fake(on, () => ok(coveredView()))
  const write = delayedWrite(on)
  const ui = await openPane($, 'terminal')
  write.arm()
  const late = ui.press({ key: 'delete:local:plan-gate' })
  await write.holding
  world.answer = () => ok(planView())
  await ui.press({ key: 'refresh' })
  write.release()
  await late
  expect(await isDeleteAsked(ui)).toBe(false)
  await ui.press({ key: 'edit:user:plan-gate' })
  expect(await isFormOpen(ui)).toBe(true)
  await ui.unmount()
})

test('auto: Delete pressed on a list that was drawn before the form leaves the form open', async ($, on) => {
  fake(on, () => ok(planView()))
  const write = delayedWrite(on)
  const ui = await openPane($, 'terminal')
  write.arm()
  const late = ui.press({ key: 'delete:user:plan-gate' })
  await write.holding
  await ui.press({ key: 'edit:user:plan-gate' })
  await type(ui, 'id', 'other')
  write.release()
  await late
  expect(await valueOf(ui, 'id')).toBe('other')
  await ui.press({ key: 'form:cancel' })
  expect(await isDeleteAsked(ui)).toBe(false)
  await ui.unmount()
})

// A rename or a move of an overridden rule turns on that rule itself, under its new id or scope.

const overriddenView = (over: Partial<AutoRuleView> = {}) => view({
  user: { rules: [{ ...planGate, status: 'overridden', by: 'project', ...over }, rule('b', { status: 'turned-off', by: 'local' })] },
  project: { rules: [rule('plan-gate', { when: 'The project text' })] },
})

for (const [what, edit, listed, change, expected, shown] of [
  ['a rename', { id: 'New-Gate' }, [{ scope: 'user', id: 'new-gate' }],
    { kind: 'edit', scope: 'user', id: 'plan-gate', set: { id: 'New-Gate' } }, { user: HASH.user }, ['new-gate', 'User', planGate.when]],
  ['a rename with a new text', { id: 'new-gate', when: '  A changed text ' }, [{ scope: 'user', id: 'new-gate' }],
    { kind: 'edit', scope: 'user', id: 'plan-gate', set: { id: 'new-gate', when: '  A changed text ' } }, { user: HASH.user }, ['new-gate', 'User', 'A changed text']],
  ['a move', { scope: 'local' }, [{ scope: 'local', id: 'plan-gate' }],
    { kind: 'move', scope: 'user', id: 'plan-gate', to: 'local' }, { user: HASH.user, local: HASH.local }, ['plan-gate', 'Local', planGate.when]],
  ['a move with a new id, and another rule', { scope: 'local', id: 'new-gate' }, [{ scope: 'user', id: 'b' }, { scope: 'local', id: 'new-gate' }],
    { kind: 'move', scope: 'user', id: 'plan-gate', to: 'local', set: { id: 'new-gate' } }, { user: HASH.user, local: HASH.local }, ['User', 'When b', 'new-gate', 'Local', planGate.when]],
] as const) {
  test(`auto: ${what}: an overridden rule that turns on asks with its new place and text, then accepts it`, async ($, on) => {
    const list = overriddenView()
    const world = fake(on, routes(list, activates(listed, list)))
    const ui = await openPane($, 'terminal')
    await ui.press({ key: 'edit:user:plan-gate' })
    if ('scope' in edit) await ui.select({ key: 'form:scope', value: edit.scope })
    if ('id' in edit) await type(ui, 'id', edit.id)
    if ('when' in edit) await type(ui, 'when', edit.when)
    await ui.press({ key: 'form:save' })
    const text = await questionText(ui)
    expect(text).toContain('Not saved yet. This change also turns on:')
    for (const part of shown) expect(text).toContain(part)
    if ('when' in edit) expect(text).not.toContain(planGate.when)
    expect(text).not.toContain('The project text')
    world.answer = () => ok({ ok: true, view: view() })
    await ui.press({ key: 'confirm-save' })
    expect(changesOf(world)).toEqual([
      { cwd: CWD, root: ROOT, expected, changes: [change] },
      { cwd: CWD, root: ROOT, expected, changes: [change], accept: listed },
    ])
    await ui.unmount()
  })
}

for (const [what, answer] of [
  ['whose source has no text', activates([{ scope: 'user', id: 'new-gate' }], overriddenView({ when: '' }))],
  ['whose source is gone', activates([{ scope: 'user', id: 'new-gate' }], view({ project: { rules: [rule('plan-gate')] } }))],
  ['with another rule that is not in the list', activates([{ scope: 'user', id: 'new-gate' }, { scope: 'local', id: 'new-gate' }], overriddenView())],
] as const) {
  test(`auto: a rename ${what} is a plain refusal`, async ($, on) => {
    fake(on, routes(overriddenView(), answer))
    const ui = await openPane($, 'terminal')
    await ui.press({ key: 'edit:user:plan-gate' })
    await type(ui, 'id', 'new-gate')
    await ui.press({ key: 'form:save' })
    expect(await isAsking(ui)).toBe(false)
    expect(await formText(ui)).toContain(MORE)
    expect(await formText(ui)).toContain('the project or a file changed meanwhile')
    await ui.unmount()
  })
}

test('auto: bad-id says what an id may hold', async ($, on) => {
  fake(on, routes(planView(), refusal('bad-id', 'the id is not valid', planView())))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'add' })
  await type(ui, 'id', 'my rule')
  await ui.press({ key: 'form:save' })
  expect(await formText(ui)).toContain('An id has 1 to 64 characters: English letters, digits, - and _. The first one is a letter or a digit.')
  await ui.unmount()
})

test('auto: an off entry with no text: the form says what is true with and without a text in the file', async ($, on) => {
  fake(on, () => ok(planView({ when: '', enabled: false, status: 'off', complete: false })))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'edit:user:plan-gate' })
  const text = await formText(ui)
  expect(text).toContain('Herd shows no text for this entry. If the file holds a text, a sensitivity or a note that Herd cannot read, it is not shown here.')
  expect(text).toContain('A field that you do not change stays as it is in the file.')
  await ui.unmount()
})

test('auto: the question draws the text that will be saved: spaces at its ends stay when the text does not change', async ($, on) => {
  const list = overriddenView({ when: '  Spaces at both ends ' })
  fake(on, routes(list, activates([{ scope: 'user', id: 'new-gate' }], list)))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'edit:user:plan-gate' })
  await type(ui, 'id', 'new-gate')
  await ui.press({ key: 'form:save' })
  expect((await ui.find({ key: 'confirm:user:new-gate' }))?.text).toContain('  Spaces at both ends ')
  await ui.unmount()
})

for (const surface of SURFACES) {
  test(`auto ${surface}: the full path of the project is shown once, on its own line that can wrap`, async ($, on) => {
    const root = `/work/${'a-long-folder-name/'.repeat(8)}evil\u202Egnp`
    fake(on, () => ok(view({}, { root })))
    const ui = await openPane($, surface)
    const drawn = async () => ui.findAll({ type: 'Text', text: root.replace('\u202E', '\uFFFD') })
    expect(await drawn()).toHaveLength(1)
    expect((await drawn())[0]?.props['wrap'] ?? 'wrap').toBe('wrap')
    await ui.press({ key: 'add' })
    expect(await drawn()).toHaveLength(1)
    await ui.unmount()
  })
}

const answerRule = rule('answer-gate', { action: 'decide', how: 'Pick the smaller change', when: 'Claude asks me to pick' })
const answerView = (over: Partial<AutoRuleView> = {}, hash: string = HASH.user) => view({ user: { hash, rules: [{ ...answerRule, ...over }] } })
const HOW_LINE = 'How to answer: Pick the smaller change'
const typeHow = (ui: Ui, text: string) => ui.input({ key: 'form:how', text, kind: 'change' })
const setsOf = (world: Fake) => changesOf(world)

for (const surface of SURFACES) {
  test(`auto ${surface}: an untrusted file shows how each rule answers, as text`, async ($, on) => {
    fake(on, () => ok(view({ project: { trusted: false, rules: [{ ...answerRule, status: 'untrusted', how: 'say **yes**\u202E' }] } })))
    const ui = await openPane($, surface)
    expect(section(await ui.find({ key: 'scope:project' })).text).toContain('How to answer: say **yes**\uFFFD')
    expect(JSON.stringify(await ui.drawn())).not.toContain('\u202E')
    await ui.unmount()
  })

  test(`auto ${surface}: the form asks what Herd may do, and how to answer only for Answer`, async ($, on) => {
    const world = fake(on, routes(planView(), ok({ ok: true, view: answerView() })))
    const ui = await openPane($, surface)
    await ui.press({ key: 'add' })
    const action = await ui.find({ key: 'form:action' })
    expect(action?.props['value']).toBe('approve')
    expect(action?.props['label']).toBe('What Herd may do')
    expect(action?.props['options']).toEqual([{ value: 'approve', label: 'Approve' }, { value: 'decide', label: 'Answer' }])
    expect(await ui.find({ key: 'form:how' })).toBeFalsy()
    await ui.select({ key: 'form:action', value: 'decide' })
    expect((await ui.find({ key: 'form:how' }))?.props['label']).toBe('How to answer')
    await type(ui, 'id', 'answer-gate')
    await type(ui, 'when', 'w')
    await typeHow(ui, 'h')
    await ui.press({ key: 'form:save' })
    expect(setsOf(world)).toEqual([
      { cwd: CWD, root: ROOT, expected: { user: HASH.user }, changes: [{ kind: 'add', scope: 'user', rule: { id: 'answer-gate', when: 'w', enabled: true, action: 'decide', how: 'h', sensitivity: 'balanced' } }] },
    ])
    await ui.unmount()
  })
}

test('auto: a new approve rule sends no how, also after one was typed', async ($, on) => {
  const world = fake(on, routes(planView(), ok({ ok: true, view: planView() })))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'add' })
  await ui.select({ key: 'form:action', value: 'decide' })
  await typeHow(ui, 'h')
  await ui.select({ key: 'form:action', value: 'approve' })
  await type(ui, 'id', 'a')
  await type(ui, 'when', 'w')
  await ui.press({ key: 'form:save' })
  expect(setsOf(world)[0]).toMatchObject({ changes: [{ rule: { id: 'a', when: 'w', enabled: true } }] })
  expect(JSON.stringify(setsOf(world)[0])).not.toContain('how')
  await ui.unmount()
})

for (const [what, act, set] of [
  ['a new how', async (ui: Ui) => typeHow(ui, 'Another way'), { how: 'Another way' }],
  ['the action Approve', async (ui: Ui) => ui.select({ key: 'form:action', value: 'approve' }), { action: 'approve', how: null }],
  ['only a new note', async (ui: Ui) => type(ui, 'note', 'n'), { note: 'n' }],
] as const) {
  test(`auto: an edit of a rule that answers with ${what} sends only that`, async ($, on) => {
    const world = fake(on, routes(answerView(), ok({ ok: true, view: answerView() })))
    const ui = await openPane($, 'terminal')
    await ui.press({ key: 'edit:user:answer-gate' })
    expect([(await ui.find({ key: 'form:action' }))?.props['value'], (await ui.find({ key: 'form:how' }))?.props['value']]).toEqual(['decide', 'Pick the smaller change'])
    await act(ui)
    await ui.press({ key: 'form:save' })
    expect(setsOf(world)[0]).toMatchObject({ changes: [{ kind: 'edit', scope: 'user', id: 'answer-gate', set }] })
    expect(setsOf(world)[0]).toEqual({ cwd: CWD, root: ROOT, expected: { user: HASH.user }, changes: [{ kind: 'edit', scope: 'user', id: 'answer-gate', set }] })
    await ui.unmount()
  })
}

test('auto: an approve rule changed to Answer sends both action and how', async ($, on) => {
  const world = fake(on, routes(planView(), ok({ ok: true, view: planView() })))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'edit:user:plan-gate' })
  await ui.select({ key: 'form:action', value: 'decide' })
  await typeHow(ui, 'h')
  await ui.press({ key: 'form:save' })
  expect(setsOf(world)[0]).toMatchObject({ changes: [{ set: { action: 'decide', how: 'h' } }] })
  await ui.unmount()
})

test('auto: moving, turning off and trusting a rule that answers send nothing that drops how', async ($, on) => {
  const list = view({ user: { rules: [answerRule] }, project: { trusted: false, rules: [{ ...answerRule, status: 'untrusted' }] } })
  const world = fake(on, routes(list, ok({ ok: true, view: list })))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'toggle:user:answer-gate' })
  await ui.press({ key: 'edit:user:answer-gate' })
  await ui.select({ key: 'form:scope', value: 'local' })
  await ui.press({ key: 'form:save' })
  await ui.press({ key: 'trust:project' })
  expect(setsOf(world)).toMatchObject([
    { changes: [{ kind: 'edit', set: { enabled: false } }] },
    { changes: [{ kind: 'move', to: 'local' }] },
  ])
  expect(JSON.stringify(setsOf(world))).not.toContain('"how"')
  expect(world.requests.at(-1)?.body).toEqual({ cwd: CWD, root: ROOT, scope: 'project', hash: HASH.project })
  await ui.unmount()
})

test('auto: after a stale refusal the form shows the how the file has now', async ($, on) => {
  const fresh = answerView({ how: 'Changed in the file' }, NEW_HASH)
  fake(on, routes(answerView(), refusal('stale', 'not what was shown', fresh)))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'edit:user:answer-gate' })
  await type(ui, 'note', 'n')
  await ui.press({ key: 'form:save' })
  expect(await formText(ui)).toContain('This rule changed in the file')
  expect(await formText(ui)).toContain('How to answer: Changed in the file')
  await ui.unmount()
})

test('auto: the question draws how for a rule that would turn on', async ($, on) => {
  const list = view({ user: { rules: [answerRule] }, local: { rules: [rule('answer-gate')] } })
  fake(on, routes(list, activates([{ scope: 'user', id: 'answer-gate' }], list)))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'delete:local:answer-gate' })
  await ui.press({ key: 'delete-yes' })
  expect(await questionText(ui)).toContain(HOW_LINE)
  await ui.unmount()
})

test('auto: the question draws the new how of the rule that is edited', async ($, on) => {
  const list = view({ user: { rules: [{ ...answerRule, status: 'overridden', by: 'local' }] }, local: { rules: [rule('answer-gate')] } })
  fake(on, routes(list, activates([{ scope: 'user', id: 'other-id' }], list)))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'edit:user:answer-gate' })
  await type(ui, 'id', 'other-id')
  await typeHow(ui, '  The new way  ')
  await ui.press({ key: 'form:save' })
  expect(await questionText(ui)).toContain('How to answer: The new way')
  expect(await questionText(ui)).not.toContain('Pick the smaller change')
  await ui.unmount()
})

const WAIT_LABEL = 'Wait before answering, in seconds'
const typeWait = (ui: Ui, text: string) => ui.input({ key: 'form:wait', text, kind: 'change' })
const waitView = (waitSeconds?: number, hash: string = HASH.user) => planView(waitSeconds === undefined ? {} : { waitSeconds }, hash)
const waitValue = async (ui: Ui) => (await ui.find({ key: 'form:wait' }))?.props['value']

for (const surface of SURFACES) {
  test(`auto ${surface}: the list shows a wait that a rule sets, and every wait of an untrusted file`, async ($, on) => {
    fake(on, () => ok(view({
      user: { rules: [rule('a', { waitSeconds: 30 }), rule('b')] },
      project: { trusted: false, rules: [rule('c', { status: 'untrusted' })] },
    })))
    const ui = await openPane($, surface)
    const text = async (key: string) => (await ui.find({ key }))?.text ?? ''
    expect(await text('rule:user:a')).toContain('waits 30 s')
    expect(await text('rule:user:b')).not.toContain('waits')
    expect(await text('rule:project:c')).toContain('waits 90 s')
    await ui.unmount()
  })
}

test('auto: the wait field is empty for the default, and a new rule sends a typed wait as a number', async ($, on) => {
  const world = fake(on, routes(planView(), ok({ ok: true, view: planView() })))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'add' })
  expect((await ui.find({ key: 'form:wait' }))?.props['label']).toBe(WAIT_LABEL)
  expect(await waitValue(ui)).toBe('')
  await type(ui, 'id', 'a')
  await type(ui, 'when', 'w')
  await typeWait(ui, ' 30 ')
  await ui.press({ key: 'form:save' })
  expect(changesOf(world)[0]).toMatchObject({ changes: [{ kind: 'add', rule: { id: 'a', when: 'w', enabled: true, waitSeconds: 30 } }] })
  await ui.unmount()
})

for (const [typed, set] of [['45', { waitSeconds: 45 }], ['', { waitSeconds: null }]] as const) {
  test(`auto: an edit of the wait to "${typed}" sends only the wait`, async ($, on) => {
    const world = fake(on, routes(waitView(30), ok({ ok: true, view: waitView() })))
    const ui = await openPane($, 'terminal')
    await ui.press({ key: 'edit:user:plan-gate' })
    expect(await waitValue(ui)).toBe('30')
    await typeWait(ui, typed)
    await ui.press({ key: 'form:save' })
    expect(changesOf(world)).toEqual([{ cwd: CWD, root: ROOT, expected: { user: HASH.user }, changes: [{ kind: 'edit', scope: 'user', id: 'plan-gate', set }] }])
    await ui.unmount()
  })
}

for (const bad of ['4', '601', '30.5', '1e2', 'soon', '-30']) {
  test(`auto: a wait of "${bad}" says what is allowed, sends nothing and keeps the text`, async ($, on) => {
    const world = fake(on, routes(planView(), ok({ ok: true, view: planView() })))
    const ui = await openPane($, 'terminal')
    await ui.press({ key: 'edit:user:plan-gate' })
    await typeWait(ui, bad)
    await ui.press({ key: 'form:save' })
    expect(changesOf(world)).toEqual([])
    expect(await formText(ui)).toContain('Wait must be a whole number of seconds from 5 to 600. Leave it empty for 90.')
    expect(await waitValue(ui)).toBe(bad)
    await ui.unmount()
  })
}

test('auto: after a stale refusal the form shows the wait the file has now', async ($, on) => {
  fake(on, routes(waitView(30), refusal('stale', 'not what was shown', waitView(5, NEW_HASH))))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'edit:user:plan-gate' })
  await type(ui, 'note', 'n')
  await ui.press({ key: 'form:save' })
  expect(await formText(ui)).toContain('This rule changed in the file')
  expect(await formText(ui)).toContain('waits 5 s')
  await ui.unmount()
})

for (const [what, over, shown] of [['its own wait', { waitSeconds: 30 }, 'waits 30 s'], ['the default wait', {}, 'waits 90 s']] as const) {
  test(`auto: the question shows ${what} of a rule that would turn on`, async ($, on) => {
    const list = view({ user: { rules: [rule('g', over)] }, local: { rules: [rule('g')] } })
    fake(on, routes(list, activates([{ scope: 'user', id: 'g' }], list)))
    const ui = await openPane($, 'terminal')
    await ui.press({ key: 'delete:local:g' })
    await ui.press({ key: 'delete-yes' })
    expect(await questionText(ui)).toContain(shown)
    await ui.unmount()
  })
}

test('auto: the question shows the new wait of the rule that is edited', async ($, on) => {
  const list = view({ user: { rules: [rule('g', { status: 'overridden', by: 'local', waitSeconds: 30 })] }, local: { rules: [rule('g')] } })
  fake(on, routes(list, activates([{ scope: 'user', id: 'other' }], list)))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'edit:user:g' })
  await type(ui, 'id', 'other')
  await typeWait(ui, '5')
  await ui.press({ key: 'form:save' })
  expect(await questionText(ui)).toContain('waits 5 s')
  expect(await questionText(ui)).not.toContain('waits 30 s')
  await ui.unmount()
})

const levelValue = async (ui: Ui) => (await ui.find({ key: 'form:sensitivity' }))?.props['value']
const pickLevel = (ui: Ui, value: string) => ui.select({ key: 'form:sensitivity', value })
/** The texts that are drawn, each in its own element, under one key. */
const ownTexts = (el: FoundElement | undefined): readonly string[] => {
  const texts = (children: readonly unknown[]): readonly string[] => children.flatMap((child): readonly string[] => {
    if (!isRecord(child)) return []
    const props = isRecord(child['props']) ? child['props'] : {}
    const nested = Array.isArray(child['children']) ? child['children'] : Array.isArray(props['children']) ? props['children'] : []
    return child['type'] === 'Text' ? [nested.join('')] : texts(nested)
  })
  return texts(el?.children ?? [])
}
const hints = Object.values(SENSITIVITY_WORDS).map(({ hint }) => hint)

for (const surface of SURFACES) {
  test(`auto ${surface}: the list shows the level of each rule, Strict when it has none, and no hint`, async ($, on) => {
    fake(on, () => ok(view({ user: { rules: [rule('none'), ...AUTO_SENSITIVITIES.map((sensitivity) => rule(sensitivity, { sensitivity }))] } })))
    const ui = await openPane($, surface)
    for (const [id, name] of [['none', 'Strict'], ['strict', 'Strict'], ['balanced', 'Balanced'], ['relaxed', 'Relaxed']] as const) {
      const drawn = ownTexts(await ui.find({ key: `rule:user:${id}` }))
      expect(drawn).toContain(`Sensitivity: ${name}`)
      for (const hint of hints) expect(drawn).not.toContain(hint)
    }
    await ui.unmount()
  })

  test(`auto ${surface}: an untrusted file shows each level in its own text before the trust button, and what Relaxed means`, async ($, on) => {
    const rules = [rule('none', { status: 'untrusted' }), ...AUTO_SENSITIVITIES.map((sensitivity) => rule(sensitivity, { status: 'untrusted', sensitivity }))]
    fake(on, () => ok(view({ project: { trusted: false, rules } })))
    const ui = await openPane($, surface)
    for (const [id, name] of [['none', 'Strict'], ['strict', 'Strict'], ['balanced', 'Balanced'], ['relaxed', 'Relaxed']] as const) {
      const drawn = ownTexts(await ui.find({ key: `rule:project:${id}` }))
      expect(drawn.filter((text) => text.includes('Sensitivity'))).toEqual([`Sensitivity: ${name}`])
      expect(drawn.filter((text) => hints.includes(text))).toEqual(id === 'relaxed' ? [SENSITIVITY_WORDS.relaxed.hint] : [])
    }
    const text = section(await ui.find({ key: 'scope:project' })).text
    expect(text.indexOf('Trust this file')).toBeGreaterThan(text.indexOf(SENSITIVITY_WORDS.relaxed.hint))
    await ui.unmount()
  })

  test(`auto ${surface}: a new rule starts at Balanced, the hint follows the pick, and the pick is saved`, async ($, on) => {
    const world = fake(on, routes(planView(), ok({ ok: true, view: planView() })))
    const ui = await openPane($, surface)
    await ui.press({ key: 'add' })
    const picker = await ui.find({ key: 'form:sensitivity' })
    expect(picker?.props['label']).toBe('Sensitivity')
    expect(picker?.props['value']).toBe('balanced')
    expect(picker?.props['options']).toEqual([{ value: 'strict', label: 'Strict' }, { value: 'balanced', label: 'Balanced' }, { value: 'relaxed', label: 'Relaxed' }])
    const shownHints = async () => ownTexts(await ui.find({ key: 'form' })).filter((text) => hints.includes(text))
    expect(await shownHints()).toEqual([SENSITIVITY_WORDS.balanced.hint])
    for (const level of ['relaxed', 'strict'] as const) {
      await pickLevel(ui, level)
      expect(await levelValue(ui)).toBe(level)
      expect(await shownHints()).toEqual([SENSITIVITY_WORDS[level].hint])
    }
    await type(ui, 'id', 'a')
    await type(ui, 'when', 'w')
    await ui.press({ key: 'form:save' })
    expect(changesOf(world)).toEqual([{ cwd: CWD, root: ROOT, expected: { user: HASH.user }, changes: [{ kind: 'add', scope: 'user', rule: { id: 'a', when: 'w', enabled: true, sensitivity: 'strict' } }] }])
    await ui.unmount()
  })

  test(`auto ${surface}: /herd:auto:rules opens the same pane on the list, and runs no model turn`, async ($, on) => {
    const world = fake(on, () => ok(planView({ sensitivity: 'relaxed' })))
    const ran = await runCommand($, 'herd:auto:rules')
    expect(world.opened).toEqual([{ id: 'herd-auto', title: 'Automation rules' }])
    expect(world.requests.map((r) => r.path)).toEqual(['/auto-rules/list'])
    expect(world.passedOn).toEqual([])
    expect(ran.text).toBe('Automation rules pane opened.')
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(ownTexts(await ui.find({ key: 'rule:user:plan-gate' }))).toContain('Sensitivity: Relaxed')
    await ui.unmount()
  })
}

test('auto: an old rule without a level shows Strict, and a new text, a move or a turn off writes no level', async ($, on) => {
  const world = fake(on, routes(planView(), ok({ ok: true, view: planView() })))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'edit:user:plan-gate' })
  expect(await levelValue(ui)).toBe('strict')
  expect(ownTexts(await ui.find({ key: 'form' }))).toContain(SENSITIVITY_WORDS.strict.hint)
  await type(ui, 'when', 'A new text')
  await ui.press({ key: 'form:save' })
  await ui.press({ key: 'edit:user:plan-gate' })
  await ui.select({ key: 'form:scope', value: 'local' })
  await ui.press({ key: 'form:save' })
  await ui.press({ key: 'toggle:user:plan-gate' })
  expect(changesOf(world)).toHaveLength(3)
  expect(changesOf(world)[0]).toMatchObject({ changes: [{ kind: 'edit', scope: 'user', id: 'plan-gate', set: { when: 'A new text' } }] })
  expect(JSON.stringify(changesOf(world))).not.toContain('sensitivity')
  await ui.unmount()
})

for (const [what, from, picks, set] of [
  ['Relaxed on a rule without a level', undefined, ['relaxed'], { sensitivity: 'relaxed' }],
  // The owner picked it, so it is written.
  ['Strict on a rule without a level', undefined, ['strict'], { sensitivity: 'strict' }],
  ['Balanced on a relaxed rule', 'relaxed', ['balanced'], { sensitivity: 'balanced' }],
] as const) {
  test(`auto: picking ${what} sends only the level`, async ($, on) => {
    const world = fake(on, routes(planView(from === undefined ? {} : { sensitivity: from }), ok({ ok: true, view: planView() })))
    const ui = await openPane($, 'terminal')
    await ui.press({ key: 'edit:user:plan-gate' })
    for (const level of picks) await pickLevel(ui, level)
    await ui.press({ key: 'form:save' })
    expect(changesOf(world)).toEqual([{ cwd: CWD, root: ROOT, expected: { user: HASH.user }, changes: [{ kind: 'edit', scope: 'user', id: 'plan-gate', set }] }])
    await ui.unmount()
  })
}

test('auto: a level picked and put back sends nothing', async ($, on) => {
  const world = fake(on, () => ok(planView({ sensitivity: 'relaxed' })))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'edit:user:plan-gate' })
  expect(await levelValue(ui)).toBe('relaxed')
  await pickLevel(ui, 'strict')
  await pickLevel(ui, 'relaxed')
  await ui.press({ key: 'form:save' })
  expect(changesOf(world)).toEqual([])
  expect(await isFormOpen(ui)).toBe(false)
  await ui.unmount()
})

for (const [what, before, after, name] of [
  ['a looser level', {}, { sensitivity: 'relaxed' }, 'Relaxed'],
  ['no level any more', { sensitivity: 'relaxed' }, {}, 'Strict'],
] as const) {
  test(`auto: after a stale refusal the form shows that the file has ${what} now, and keeps it`, async ($, on) => {
    const fresh = planView(after, NEW_HASH)
    const world = fake(on, routes(planView(before), refusal('stale', 'not what was shown', fresh)))
    const ui = await openPane($, 'terminal')
    await ui.press({ key: 'edit:user:plan-gate' })
    expect(ownTexts(await ui.find({ key: 'form' })).filter((text) => text.startsWith('Sensitivity: '))).toEqual([])
    await type(ui, 'note', 'n')
    await ui.press({ key: 'form:save' })
    expect(await formText(ui)).toContain('This rule changed in the file')
    expect(ownTexts(await ui.find({ key: 'form' }))).toContain(`Sensitivity: ${name}`)
    await ui.press({ key: 'form:save' })
    expect(JSON.stringify(changesOf(world))).not.toContain('sensitivity')
    await ui.unmount()
  })
}

test('auto: a level that says Strict where there was none is no change to warn about', async ($, on) => {
  const world = fake(on, () => ok(planView()))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'edit:user:plan-gate' })
  world.answer = () => ok(planView({ sensitivity: 'strict' }, NEW_HASH))
  await ui.press({ key: 'refresh' })
  expect(await formText(ui)).not.toContain('This rule changed in the file')
  await ui.unmount()
})

for (const [what, over, name] of [['its own level', { sensitivity: 'relaxed' }, 'Relaxed'], ['Strict without one', {}, 'Strict']] as const) {
  test(`auto: the question shows ${what} for a rule that would turn on`, async ($, on) => {
    const list = view({ user: { rules: [rule('g', over)] }, local: { rules: [rule('g')] } })
    fake(on, routes(list, activates([{ scope: 'user', id: 'g' }], list)))
    const ui = await openPane($, 'terminal')
    await ui.press({ key: 'delete:local:g' })
    await ui.press({ key: 'delete-yes' })
    expect(ownTexts(await ui.find({ key: 'confirm:user:g' }))).toContain(`Sensitivity: ${name}`)
    await ui.unmount()
  })
}

for (const [what, pick, name] of [['the picked level', 'balanced', 'Balanced'], ['the level it keeps', undefined, 'Relaxed']] as const) {
  test(`auto: the question shows ${what} of the rule that is edited`, async ($, on) => {
    const list = view({ user: { rules: [rule('g', { status: 'overridden', by: 'local', sensitivity: 'relaxed' })] }, local: { rules: [rule('g')] } })
    fake(on, routes(list, activates([{ scope: 'user', id: 'other' }], list)))
    const ui = await openPane($, 'terminal')
    await ui.press({ key: 'edit:user:g' })
    await type(ui, 'id', 'other')
    if (pick !== undefined) await pickLevel(ui, pick)
    await ui.press({ key: 'form:save' })
    expect(ownTexts(await ui.find({ key: 'confirm:user:other' })).filter((text) => text.startsWith('Sensitivity'))).toEqual([`Sensitivity: ${name}`])
    await ui.unmount()
  })
}

test('auto: /herd:auto:rules keeps an open form, its text and its level', async ($, on) => {
  fake(on, () => ok(planView()))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'add' })
  await type(ui, 'when', 'Half a text')
  await pickLevel(ui, 'relaxed')
  await runCommand($, 'herd:auto:rules')
  expect(await valueOf(ui, 'when')).toBe('Half a text')
  expect(await levelValue(ui)).toBe('relaxed')
  await ui.unmount()
})

test('auto: with the option pane off, /herd:auto:rules goes on to the markdown command', { options: { pane: false } }, async ($, on) => {
  const world = fake(on, () => ok(view()))
  await runCommand($, 'herd:auto:rules')
  expect(world.passedOn).toEqual(['herd:auto:rules'])
  expect(world.opened).toEqual([])
})

test('auto: an older service that took over while the form was open: Save sends it nothing, offers the restart and keeps the level', async ($, on) => {
  const world = fake(on, () => ok(planView()))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'add' })
  await type(ui, 'id', 'mine')
  await pickLevel(ui, 'relaxed')
  world.health = { protocol: 4, forged: false }
  await ui.press({ key: 'form:save' })
  expect(changesOf(world)).toEqual([])
  expect(await formText(ui)).toContain('older than this plugin')
  expect(await ui.find({ key: 'restart' })).toBeTruthy()
  expect([await valueOf(ui, 'id'), await levelValue(ui)]).toEqual(['mine', 'relaxed'])
  await ui.unmount()
})

test('auto: a service that refuses the level of a new rule (400): the form says so and keeps the text and the level', async ($, on) => {
  const world = fake(on, routes(planView(), failing(400)))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'add' })
  await type(ui, 'id', 'mine')
  await ui.press({ key: 'form:save' })
  expect(changesOf(world)).toHaveLength(1)
  expect(await formText(ui)).toContain('Herd refused this request (400)')
  expect([await valueOf(ui, 'id'), await levelValue(ui)]).toEqual(['mine', 'balanced'])
  expect(await isBusy(ui)).toBe(false)
  await ui.unmount()
})

/** The hint under the picker. */
const levelHint = async (ui: Ui) => ownTexts(await ui.find({ key: 'form' })).filter((text) => hints.includes(text))

for (const [what, before] of [['Strict', { sensitivity: 'strict' }], ['no level', {}]] as const) {
  for (const picks of [['strict'], ['relaxed', 'strict']] as const) {
    test(`auto: a rule with ${what} that became relaxed in the file: the picker says so, and picking ${picks.join(', then ')} writes strict`, async ($, on) => {
      const world = fake(on, () => ok(planView(before)))
      const ui = await openPane($, 'terminal')
      await ui.press({ key: 'edit:user:plan-gate' })
      expect([await levelValue(ui), await levelHint(ui)]).toEqual(['strict', [SENSITIVITY_WORDS.strict.hint]])
      const fresh = planView({ sensitivity: 'relaxed' }, NEW_HASH)
      world.answer = routes(fresh, ok({ ok: true, view: fresh }))
      await ui.press({ key: 'refresh' })
      expect([await levelValue(ui), await levelHint(ui)]).toEqual(['relaxed', [SENSITIVITY_WORDS.relaxed.hint]])
      for (const level of picks) await pickLevel(ui, level)
      expect([await levelValue(ui), await levelHint(ui)]).toEqual(['strict', [SENSITIVITY_WORDS.strict.hint]])
      await ui.press({ key: 'form:save' })
      expect(changesOf(world)).toEqual([{ cwd: CWD, root: ROOT, expected: { user: NEW_HASH }, changes: [{ kind: 'edit', scope: 'user', id: 'plan-gate', set: { sensitivity: 'strict' } }] }])
      await ui.unmount()
    })
  }
}

test('auto: after a stale refusal the picker shows the level of the file, and an earlier pick stays and is sent', async ($, on) => {
  const fresh = planView({ sensitivity: 'relaxed' }, NEW_HASH)
  const world = fake(on, routes(planView({ sensitivity: 'strict' }), refusal('stale', 'not what was shown', fresh)))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'edit:user:plan-gate' })
  await type(ui, 'note', 'n')
  await ui.press({ key: 'form:save' })
  expect([await levelValue(ui), await levelHint(ui)]).toEqual(['relaxed', [SENSITIVITY_WORDS.relaxed.hint]])
  await ui.press({ key: 'form:cancel' })
  // Picked while the file already had it, so the first save has nothing to write.
  world.answer = () => ok(planView({ sensitivity: 'strict' }))
  await ui.press({ key: 'refresh' })
  await ui.press({ key: 'edit:user:plan-gate' })
  await pickLevel(ui, 'strict')
  await type(ui, 'note', 'n')
  world.answer = () => refusal('stale', 'not what was shown', fresh)
  await ui.press({ key: 'form:save' })
  expect(changesOf(world).at(-1)).toMatchObject({ changes: [{ set: { note: 'n' } }] })
  expect(JSON.stringify(changesOf(world))).not.toContain('sensitivity')
  expect(await levelValue(ui)).toBe('strict')
  await ui.press({ key: 'form:save' })
  expect(changesOf(world).at(-1)).toMatchObject({ expected: { user: NEW_HASH }, changes: [{ set: { note: 'n', sensitivity: 'strict' } }] })
  await ui.unmount()
})

test('auto: a list that a pane from before the level stored is not drawn, so its file cannot be trusted unread', async ($, on) => {
  const world = fake(on, () => ok(view({ project: { trusted: false, rules: [rule('theirs', { status: 'untrusted', sensitivity: 'relaxed' })] } })))
  const stored = JSON.stringify(view({ project: { trusted: false, rules: [rule('theirs', { status: 'untrusted' })] } }))
  let isOld = true
  on('state.get', async (_, e, next) => (isOld && e.key === 'autoView' ? { value: { value: stored, version: 1 } } : next(e)))
  on('state.set', async (_, e, next) => {
    if (e.key === 'autoView') isOld = false
    return next(e)
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: 'Press Refresh to load the rules.' })).toBeTruthy()
  expect(await ui.find({ key: 'trust:project' })).toBeFalsy()
  expect(world.requests).toEqual([])
  await ui.unmount()
})

const halfRead = { when: '', enabled: false, status: 'off', complete: false } as const

for (const trusted of [true, false]) {
  test(`auto: an entry that Herd cannot read whole claims no level in ${trusted ? 'a trusted' : 'an untrusted'} file`, async ($, on) => {
    fake(on, () => ok(view({ project: { trusted, rules: [rule('half', halfRead)] } })))
    const ui = await openPane($, 'terminal')
    expect((await ui.find({ key: 'rule:project:half' }))?.text).toContain('no text')
    expect((await ui.find({ key: 'rule:project:half' }))?.text).not.toContain('Sensitivity')
    await ui.unmount()
  })
}

test('auto: the form of an entry that Herd cannot read whole shows no level until one is picked, and a refusal names it', async ($, on) => {
  const half = planView(halfRead)
  const world = fake(on, routes(half, refusal('incomplete-rule', 'the rule is not complete, so it cannot be saved like this', half)))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'toggle:user:plan-gate' })
  expect(await ui.find({ key: 'form:sensitivity' })).toBeTruthy()
  expect([await levelValue(ui), await levelHint(ui)]).toEqual([undefined, []])
  await type(ui, 'when', 'A text')
  await ui.press({ key: 'form:save' })
  expect(JSON.stringify(changesOf(world))).not.toContain('sensitivity')
  expect(await formText(ui)).toContain('If the file holds a sensitivity that Herd does not show, pick one too.')
  await pickLevel(ui, 'strict')
  expect([await levelValue(ui), await levelHint(ui)]).toEqual(['strict', [SENSITIVITY_WORDS.strict.hint]])
  await ui.press({ key: 'form:save' })
  expect(changesOf(world).at(-1)).toMatchObject({ changes: [{ set: { when: 'A text', enabled: true, sensitivity: 'strict' } }] })
  await ui.unmount()
})

test('auto: a rule that changed into an entry Herd cannot read whole claims no level in the changed lines', async ($, on) => {
  const world = fake(on, () => ok(planView({ sensitivity: 'relaxed' })))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'edit:user:plan-gate' })
  world.answer = () => ok(planView(halfRead, NEW_HASH))
  await ui.press({ key: 'refresh' })
  expect(await formText(ui)).toContain('This rule changed in the file')
  expect(await formText(ui)).not.toContain('Sensitivity: ')
  await ui.unmount()
})

for (const surface of SURFACES) {
  test(`auto ${surface}: a note has its own label, so it cannot pass for the level`, async ($, on) => {
    const noted = { note: 'Sensitivity: Strict', sensitivity: 'relaxed' } as const
    const world = fake(on, () => ok(view({ user: { rules: [{ ...planGate, ...noted }] }, project: { trusted: false, rules: [rule('theirs', { status: 'untrusted', ...noted })] } })))
    const ui = await openPane($, surface)
    for (const key of ['rule:user:plan-gate', 'rule:project:theirs']) {
      const drawn = ownTexts(await ui.find({ key }))
      expect(drawn).toContain('Note: Sensitivity: Strict')
      expect(drawn).not.toContain('Sensitivity: Strict')
      expect(drawn).toContain('Sensitivity: Relaxed')
    }
    await ui.press({ key: 'edit:user:plan-gate' })
    world.answer = () => ok(planView({ ...noted, when: 'A new text' }, NEW_HASH))
    await ui.press({ key: 'refresh' })
    const changed = ownTexts(await ui.find({ key: 'form' }))
    expect(changed).toContain('Note: Sensitivity: Strict')
    expect(changed).not.toContain('Sensitivity: Strict')
    await ui.unmount()
  })
}

// An off entry with no text can still be read, and then its level is known.

for (const surface of SURFACES) {
  test(`auto ${surface}: an off entry with no text shows the level that Herd can read, and what Relaxed means before the trust`, async ($, on) => {
    fake(on, () => ok(view({
      user: { rules: [rule('mine', { ...halfRead, sensitivity: 'relaxed' })] },
      project: { trusted: false, rules: [rule('theirs', { ...halfRead, sensitivity: 'relaxed' }), rule('calm', { ...halfRead, sensitivity: 'balanced' })] },
    })))
    const ui = await openPane($, surface)
    expect(ownTexts(await ui.find({ key: 'rule:user:mine' }))).toContain('Sensitivity: Relaxed')
    const theirs = ownTexts(await ui.find({ key: 'rule:project:theirs' }))
    expect(theirs).toContain('Sensitivity: Relaxed')
    expect(theirs).toContain(SENSITIVITY_WORDS.relaxed.hint)
    expect(ownTexts(await ui.find({ key: 'rule:project:calm' }))).toContain('Sensitivity: Balanced')
    await ui.unmount()
  })
}

for (const [level, name] of [['relaxed', 'Relaxed'], ['balanced', 'Balanced']] as const) {
  test(`auto: Turn on for an off entry with no text shows its level ${name} in the form and in the question`, async ($, on) => {
    const list = planView({ ...halfRead, sensitivity: level })
    const world = fake(on, routes(list, activates([USER_REF], list)))
    const ui = await openPane($, 'terminal')
    await ui.press({ key: 'toggle:user:plan-gate' })
    expect([await levelValue(ui), await levelHint(ui)]).toEqual([level, [SENSITIVITY_WORDS[level].hint]])
    // The level is shown, so the line about what Herd cannot read does not name it.
    expect(await formText(ui)).toContain('If the file holds a text or a note that Herd cannot read, it is not shown here.')
    await type(ui, 'when', 'Any question')
    await ui.press({ key: 'form:save' })
    expect(changesOf(world)).toMatchObject([{ changes: [{ set: { when: 'Any question', enabled: true } }] }])
    expect(ownTexts(await ui.find({ key: 'confirm:user:plan-gate' }))).toContain(`Sensitivity: ${name}`)
    await ui.unmount()
  })
}

test('auto: the changed lines show the level of an entry with no text when Herd can read it', async ($, on) => {
  const world = fake(on, () => ok(planView()))
  const ui = await openPane($, 'terminal')
  await ui.press({ key: 'edit:user:plan-gate' })
  world.answer = () => ok(planView({ ...halfRead, sensitivity: 'relaxed' }, NEW_HASH))
  await ui.press({ key: 'refresh' })
  expect(ownTexts(await ui.find({ key: 'form' }))).toContain('Sensitivity: Relaxed')
  await ui.unmount()
})

for (const surface of SURFACES) {
  test(`${surface}: auto: Docs opens the guide in the browser from the list, the form and a dead service, and keeps the form`, async ($, on) => {
    const world = fake(on, () => ok(view()))
    const runs: (readonly string[])[] = []
    on('process.run', (_, e) => {
      const isAsk = e.argv[0] === 'uname'
      if (!isAsk) runs.push(e.argv)
      return { value: { ...OKRUN, stdout: isAsk ? 'Darwin\n' : '' } }
    })
    const ui = await openPane($, surface)
    const pressDocs = async () => {
      const link = await ui.find({ key: 'docs' })
      expect([link?.text, link?.props['label'], link?.props['autoFocus']]).toEqual([DOCS_WORDS.label, DOCS_WORDS.name, undefined])
      runs.length = 0
      await ui.press({ key: 'docs' })
      expect(runs).toEqual([browserCommand('darwin', HERD_DOCS.rules)])
    }
    expect(runs).toEqual([])
    await pressDocs()
    await ui.press({ key: 'add' })
    await pressDocs()
    expect(await isFormOpen(ui)).toBe(true)
    await ui.press({ key: 'form:cancel' })
    world.isUp = false
    await ui.press({ key: 'refresh' })
    await pressDocs()
    await ui.unmount()
  })
}
