import { expect, mock, test } from 'claude-code/testing'
import type { Engine, FoundElement } from 'claude-code/testing'
import type { On, RenderSurface } from 'claude-code'

import { proof } from './hmac'
import { formatClock, type AutoChangeAnswer, type AutoFileView, type AutoRulesView, type AutoRuleView } from './lib/herd-view.js'

const HOME = '/home/test'
const CWD = '/work/awesome-claude/packages'
const INFO = { port: 4711, token: 't0k', answerKey: 'k3y', pid: 99 }
const HASH = { user: 'a'.repeat(64), project: 'b'.repeat(64), local: 'c'.repeat(64) } as const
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
  root: '/work/awesome-claude', engineOn: true, recent: [],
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
}

/** The world under the mod: a service file, a service that proves who it is, and a surface that opens panes. */
function fake(on: On, answer: Fake['answer']): Fake {
  const world: Fake = { requests: [], opened: [], passedOn: [], answer, health: { protocol: 4, forged: false }, hasServiceFile: true }
  mock.env(on, { HOME })
  on('fs.read', () => {
    if (!world.hasServiceFile) throw new Error('ENOENT')
    return { value: JSON.stringify(INFO) }
  })
  on('session.cwd', () => ({ value: CWD }))
  on('ui.open', (_, e) => { world.opened.push({ id: e.id, title: e.title }); return { value: { isPlaced: true } } })
  on('command.run', (_, e) => { world.passedOn.push(e.command); return { text: 'the markdown command' } })
  on('http.fetch', async (_, e) => {
    const path = e.url.replace(`http://127.0.0.1:${String(INFO.port)}`, '')
    if (path === '/health') {
      const { protocol, forged } = world.health
      const signed = await proof(forged ? 'another key' : INFO.answerKey, e.init?.headers?.['x-herd-challenge'] ?? '')
      return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ protocol, pid: INFO.pid, proof: signed }) } }
    }
    const body = e.init?.body
    const json: unknown = typeof body === 'string' && body !== '' ? JSON.parse(body) : undefined
    world.requests.push({ path, body: json, token: e.init?.headers?.['x-herd-token'] })
    const { status, text } = path === '/shutdown' ? failing(204) : await world.answer(path)
    return { value: { status, ok: status >= 200 && status < 300, headers: {}, text } }
  })
  return world
}

const runCommand = ($: Engine) =>
  $.command.run({ command: 'herd:auto', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 160 } })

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

  test(`auto ${surface}: recent auto-approvals, newest first, with the folder of each root`, async ($, on) => {
    const now = Date.now()
    fake(on, () => ok(view({}, { recent: [
      { at: now - 60_000, ruleId: 'plan-gate', scope: 'user', root: '/work/awesome-claude' },
      { at: now - 120_000, ruleId: 'spec-gate', scope: 'project', root: '/other/billing' },
    ] })))
    const ui = await openPane($, surface)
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
    expect(world.requests.slice(1)).toEqual([{ path: '/auto-rules/trust', body: { cwd: CWD, scope: 'project', hash: HASH.project }, token: INFO.token }])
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
    expect(world.requests.at(-1)?.body).toEqual({ cwd: CWD, scope: 'project', hash: 'd'.repeat(64) })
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
    world.health = { protocol: 4, forged: true }
    const ui = await openPane($, surface)
    expect(world.requests).toEqual([])
    expect(await ui.find({ type: 'Text', text: /the service could not prove who it is/ })).toBeTruthy()
    expect(await ui.find({ text: 'from-a-stranger' })).toBeFalsy()
    expect(await ui.find({ key: 'restart' })).toBeFalsy()
    await ui.unmount()
  })

  test(`auto ${surface}: an older service: nothing restarts before the press, and the press sends one shutdown`, async ($, on) => {
    const world = fake(on, () => failing(404))
    const writes: Record<string, unknown> = {}
    on('state.set', async (_, e, next) => { writes[e.key] = e.value; return next(e) })
    const ui = await openPane($, surface)
    expect(await ui.find({ type: 'Button', text: 'Restart Herd service' })).toBeTruthy()
    expect(world.requests.map((r) => r.path)).toEqual(['/auto-rules/list'])
    expect(writes['paneOpened']).toBeUndefined()
    await ui.press({ key: 'restart' })
    expect(world.requests.filter((r) => r.path === '/shutdown')).toHaveLength(1)
    // It can take a while, so the pane says what to do, and offers no second restart.
    expect(await ui.find({ type: 'Text', text: /restarting.*Refresh/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /up to a minute/ })).toBeTruthy()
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
  ['400', failing(400), /\(400\)/],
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

test('auto: Restart sends no token to a stranger that took the port', async ($, on) => {
  const world = fake(on, () => failing(404))
  const ui = await openPane($, 'terminal')
  world.health = { protocol: 4, forged: true }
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
  world.health = { protocol: 5, forged: false }
  const ui = await openPane($, 'terminal')
  expect(await ui.find({ type: 'Text', text: /newer than this plugin: update the plugin/ })).toBeTruthy()
  expect(world.requests).toEqual([])
  expect(await ui.find({ key: 'restart' })).toBeFalsy()
  await ui.unmount()
})
