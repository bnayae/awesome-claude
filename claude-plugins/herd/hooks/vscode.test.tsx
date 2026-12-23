import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

const PANE = {
  plugin: 'herd',
  component: 'Pane',
  requestId: 'herd',
  props: { title: 'Agents', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const
const OK = { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false }

function paneState(vscode: { checked: boolean; code: boolean; extension: boolean }) {
  const values: Record<string, unknown> = { connection: { status: 'down', reason: 'x' }, vscode }
  return (_: unknown, e: { key: string }) => ({ value: { value: values[e.key], version: e.key in values ? 1 : 0 } })
}

test('detection runs code once per session, even after a reload', async ($, on) => {
  mock.env(on, { HOME: '/h' })
  const clock = mock.clock(on, { now: 1_000 })
  const runs: (readonly string[])[] = []
  on('fs.read', () => { throw new Error('ENOENT') })
  on('process.run', (_, e) => {
    runs.push(e.argv)
    return { value: e.argv[0] === 'code' && e.argv[1] === '--list-extensions' ? { ...OK, stdout: 'BnayaEshet.herd\n' } : OK }
  })
  on('command.register', () => ({ value: { command: 'herd' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(1)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(1)
  expect(runs.filter((r) => r[0] === 'code').map((r) => r[1])).toEqual(['--version', '--list-extensions'])
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: no VS Code: no ⧉ and no chip`, async ($, on) => {
    on('state.get', paneState({ checked: true, code: false, extension: false }))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Button', key: 'open-tab' })).toBeUndefined()
    expect(await ui.find({ type: 'Button', key: 'get-extension' })).toBeUndefined()
    await ui.unmount()
  })

  test(`${surface}: VS Code without the extension: the chip installs the published release by id`, async ($, on) => {
    // Herd is published as BnayaEshet.herd, a publisher we own, on the release channel.
    // No --pre-release: that flag would move the user onto pre-release updates.
    const runs: (readonly string[])[] = []
    const toasts: string[] = []
    on('state.get', paneState({ checked: true, code: true, extension: false }))
    on('process.run', (_, e) => { runs.push(e.argv); return { value: OK } })
    on('ui.toast', (_, e) => { toasts.push(e.text); return { value: undefined } })
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Button', key: 'open-tab' })).toBeUndefined()
    await ui.press({ key: 'get-extension' })
    expect(runs).toEqual([['code', '--install-extension', 'BnayaEshet.herd']])
    expect(toasts.at(-1)).toMatch(/installed/)
    await ui.unmount()
  })

  test(`${surface}: VS Code with the extension: ⧉ opens the editor tab`, async ($, on) => {
    const runs: (readonly string[])[] = []
    on('state.get', paneState({ checked: true, code: true, extension: true }))
    on('process.run', (_, e) => { runs.push(e.argv); return { value: OK } })
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'open-tab' })
    expect(runs).toEqual([['code', '--open-url', 'vscode://BnayaEshet.herd/agents']])
    await ui.unmount()
  })
}

async function detected($: Parameters<TestBody>[0], on: Parameters<TestBody>[1], listed: string): Promise<unknown> {
  mock.env(on, { HOME: '/h' })
  const clock = mock.clock(on, { now: 1_000 })
  const writes: Record<string, unknown> = {}
  on('fs.read', () => { throw new Error('ENOENT') })
  on('process.run', (_, e) => ({ value: e.argv[0] === 'code' && e.argv[1] === '--list-extensions' ? { ...OK, stdout: listed } : OK }))
  on('command.register', () => ({ value: { command: 'herd' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('state.set', async (_, e, next) => { writes[e.key] = e.value; return next(e) })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(1)
  return writes['vscode']
}

test('detection finds the extension the way `code --list-extensions` prints it, in any case', async ($, on) => {
  expect(await detected($, on, 'ms-python.python\nBnayaEshet.herd\n')).toEqual({ checked: true, code: true, extension: true })
})

test('detection does not take an id from another publisher for Herd', async ($, on) => {
  expect(await detected($, on, 'someone-else.herd\n')).toEqual({ checked: true, code: true, extension: false })
})

test('the install gets time to download; the 3 s limit is for detection only', async ($, on) => {
  const limits: (number | undefined)[] = []
  on('state.get', paneState({ checked: true, code: true, extension: false }))
  on('process.run', (_, e) => { limits.push(e.init?.timeoutMs); return { value: OK } })
  on('ui.toast', () => ({ value: undefined }))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'get-extension' })
  expect(limits.length).toBe(1)
  expect(limits[0]).toBeGreaterThanOrEqual(60_000)
  await ui.unmount()
})

const REGISTRY_FILE = '/h/.vscode/extensions/extensions.json'
const REGISTRY_WITH_HERD = JSON.stringify([
  { identifier: { id: 'ms-python.python' }, version: '2026.8.0' },
  { identifier: { id: 'bnayaeshet.herd', uuid: 'u' }, version: '1.9.0', relativeLocation: 'bnayaeshet.herd-1.9.0' },
])
const REGISTRY_WITHOUT_HERD = JSON.stringify([{ identifier: { id: 'ms-python.python' }, version: '2026.8.0' }])
/** `code` was still running at its limit: the run is refused then, 3 s after it began. */
const SLOW = 'slow'
/** There is no `code` command: the run is refused at once. */
const MISSING = 'missing'
const LISTED = { ...OK, stdout: 'BnayaEshet.herd\n' }

/** A session start with a stubbed `code`, and VS Code's own extensions registry when one is given. */
async function started(
  $: Parameters<TestBody>[0],
  on: Parameters<TestBody>[1],
  answer: (argv: readonly string[]) => typeof OK | typeof SLOW | typeof MISSING,
  registry?: string,
  home: 'known' | 'unreadable' = 'known',
): Promise<{ writes: Record<string, unknown>; runs: (readonly string[])[]; clock: ReturnType<typeof mock.clock> }> {
  if (home === 'known') mock.env(on, { HOME: '/h' })
  else on('env.get', () => { throw new Error('no environment') })
  const clock = mock.clock(on, { now: 1_000 })
  const writes: Record<string, unknown> = {}
  const runs: (readonly string[])[] = []
  on('fs.read', (_, e) => {
    if (registry !== undefined && e.path === REGISTRY_FILE) return { value: registry }
    throw new Error('ENOENT')
  })
  on('process.run', async (_, e) => {
    if (e.argv[0] !== 'code') return { value: OK }
    runs.push(e.argv)
    const answered = answer(e.argv)
    if (answered === MISSING) throw new Error('ENOENT')
    if (answered === SLOW) {
      await clock.sleep(3_000)
      throw new Error('still running at the limit')
    }
    return { value: answered }
  })
  on('command.register', () => ({ value: { command: 'herd' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('state.set', async (_, e, next) => { writes[e.key] = e.value; return next(e) })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  // Far enough for one slow run of `code` to reach its limit.
  await clock.advance(3_000)
  return { writes, runs, clock }
}

// A busy machine: `code --list-extensions` outlasted the 3 s limit, and Herd was reported as not
// installed for the whole session (Claude Desktop, 2026-12-23).
test('a listing with no answer in time does not say Herd is missing', async ($, on) => {
  const { writes } = await started($, on, (argv) => (argv[1] === '--list-extensions' ? SLOW : OK))
  expect(writes['vscode']).toBeUndefined()
})

test('`code --version` with no answer in time does not say VS Code is missing', async ($, on) => {
  const { writes, runs } = await started($, on, () => SLOW)
  expect(writes['vscode']).toBeUndefined()
  expect(runs.map((r) => r[1])).toEqual(['--version'])
})

// The engine refuses a run at once when the command is not there, and only at the limit when it is slow.
test('no `code` command means no VS Code: asked once, and the answer is kept', async ($, on) => {
  const { writes, runs, clock } = await started($, on, () => MISSING)
  await clock.advance(3_600_000)
  await clock.advance(1)
  expect(writes['vscode']).toEqual({ checked: true, code: false, extension: false })
  expect(runs.map((r) => r[1])).toEqual(['--version'])
})

test('a check with no answer is made again later in the same session', async ($, on) => {
  let busy = true
  const { writes, clock } = await started($, on, (argv) => {
    if (argv[1] !== '--list-extensions') return OK
    return busy ? SLOW : LISTED
  })
  expect(writes['vscode']).toBeUndefined()
  busy = false
  await clock.advance(30_000)
  await clock.advance(1)
  expect(writes['vscode']).toEqual({ checked: true, code: true, extension: true })
})

test('a check that never answers stops after three tries', async ($, on) => {
  const { writes, runs, clock } = await started($, on, () => SLOW)
  await clock.advance(3_600_000)
  await clock.advance(1)
  expect(writes['vscode']).toBeUndefined()
  expect(runs.map((r) => r[1])).toEqual(['--version', '--version', '--version'])
})

test('Herd in VS Code\'s extensions registry is found without the slow listing', async ($, on) => {
  const { writes, runs } = await started($, on, (argv) => (argv[1] === '--list-extensions' ? SLOW : OK), REGISTRY_WITH_HERD)
  expect(writes['vscode']).toEqual({ checked: true, code: true, extension: true })
  expect(runs.map((r) => r[1])).toEqual(['--version'])
})

// The registry is the default install's. Another build of VS Code keeps its own, so the listing decides.
test('a registry without Herd is not proof: the listing decides', async ($, on) => {
  const { writes } = await started($, on, (argv) => (argv[1] === '--list-extensions' ? LISTED : OK), REGISTRY_WITHOUT_HERD)
  expect(writes['vscode']).toEqual({ checked: true, code: true, extension: true })
})

test('a registry that cannot be read as a list leaves the answer to the listing', async ($, on) => {
  const { writes } = await started($, on, () => OK, 'not json')
  expect(writes['vscode']).toEqual({ checked: true, code: true, extension: false })
})

// The registry is a shortcut. When it cannot be reached, the check must still get its answer from `code`.
test('an environment that cannot be read leaves the answer to the listing', async ($, on) => {
  const { writes } = await started($, on, (argv) => (argv[1] === '--list-extensions' ? LISTED : OK), REGISTRY_WITH_HERD, 'unreadable')
  expect(writes['vscode']).toEqual({ checked: true, code: true, extension: true })
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: an answer that is not checked offers no install and no ⧉`, async ($, on) => {
    on('state.get', paneState({ checked: false, code: true, extension: false }))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Button', key: 'open-tab' })).toBeUndefined()
    expect(await ui.find({ type: 'Button', key: 'get-extension' })).toBeUndefined()
    await ui.unmount()
  })
}
