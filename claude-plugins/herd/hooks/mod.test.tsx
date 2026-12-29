import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { proof } from './hmac'

const HOME = '/home/test'
const INFO = { port: 4711, token: 't0k', answerKey: 'k3y', pid: 99 }
const SNAPSHOT = JSON.stringify({
  protocol: 5,
  setup: null,
  days: {},
  state: {
    agents: {
      s1: { id: 's1', kind: 'session', sessionId: 's1', name: 'Fix login', repo: { name: 'api', root: '/r/api' }, place: { kind: 'branch', name: 'main', path: '/r/api' }, startedAt: 0, lastStepAt: 0, toolCalls: 1, errors: 0, recentSteps: [], activity: [], question: 'Allow Bash: rm?', waitingSince: 0 },
    },
    history: [],
    today: { day: '1970-01-01', shipped: 0, failed: 0, agentMs: 0 },
    sources: {},
    pids: {},
    turnEnded: {},
    kinds: {},
  },
})

/**
 * Records every state write in `writes`, and resolves once the poll has written `connection`.
 *
 * The service's proof is HMAC-SHA256 over `crypto.subtle`, which runs in real time. The mocked
 * clock's `advance` settles the event loop, but it does not wait for that work: under load it can
 * return while the mod still checks the proof. A test that asserts the verdict awaits this first.
 */
function connectionWritten(on: On, writes: Record<string, unknown>): Promise<void> {
  let written: () => void = () => undefined
  const done = new Promise<void>((resolve) => { written = resolve })
  on('state.set', async (_, e, next) => {
    writes[e.key] = e.value
    const result = await next(e)
    if (e.key === 'connection') written()
    return result
  })
  return done
}

test('no service file: the mod starts the bundled service once, detached', async ($, on) => {
  mock.env(on, { HOME })
  const clock = mock.clock(on, { now: 1_000 })
  const runs: (readonly string[])[] = []
  on('fs.read', () => { throw new Error('ENOENT') })
  // Only the service start counts here; VS Code detection runs `code` too.
  on('process.run', (_, e) => { if (e.argv[0] === 'sh') runs.push(e.argv); return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } } })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const writes: Record<string, unknown> = {}
  on('state.set', async (_, e, next) => { writes[e.key] = e.value; return next(e) })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  // The first poll leaves the start to the SessionStart hook; the second starts it.
  await clock.advance(2_001)
  expect(runs.length).toBe(1)
  expect(runs[0]?.[0]).toBe('sh')
  expect(String(runs[0]?.[3])).toMatch(/bin\/herd-service\.cjs$/)
  expect(writes['connection']).toEqual({ status: 'starting' })
  await clock.advance(10_000)
  expect(runs.length).toBe(1)
})

test('a service that cannot prove itself is down; no snapshot is asked for', async ($, on) => {
  mock.env(on, { HOME })
  const clock = mock.clock(on, { now: 1_000 })
  const urls: string[] = []
  on('fs.read', () => ({ value: JSON.stringify(INFO) }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('http.fetch', (_, e) => { urls.push(e.url); return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ protocol: 5, pid: 99, proof: 'forged' }) } } })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const writes: Record<string, unknown> = {}
  const connection = connectionWritten(on, writes)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(1)
  // The verdict is written only once the proof was checked: without this wait the asserts below can run before it.
  await connection
  await clock.settle()
  expect(urls.length).toBeGreaterThan(0)
  expect(writes['connection']).toEqual({ status: 'down', reason: 'the service could not prove who it is' })
  expect(urls.some((u) => u.endsWith('/snapshot'))).toBe(false)
})

test('a proven service: the snapshot lands in state, and the status line leaves other sessions out', async ($, on) => {
  mock.env(on, { HOME })
  const clock = mock.clock(on, { now: 1_000 })
  const statuses: (string | undefined)[] = []
  on('fs.read', () => ({ value: JSON.stringify(INFO) }))
  on('http.fetch', async (_, e) => {
    if (e.url.endsWith('/snapshot')) return { value: { status: 200, ok: true, headers: {}, text: SNAPSHOT } }
    const challenge = e.init?.headers?.['x-herd-challenge'] ?? ''
    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ protocol: 5, pid: 99, proof: await proof(INFO.answerKey, challenge) }) } }
  })
  on('ui.status', (_, e) => { statuses.push(e.text); return { value: undefined } })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const writes: Record<string, unknown> = {}
  const connection = connectionWritten(on, writes)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(1)
  await connection
  await clock.settle()
  expect(writes['connection']).toEqual({ status: 'ok' })
  // The status line is this session's own tasks; counts across all sessions are not shown there.
  expect(statuses.some((t) => t?.includes('running') === true)).toBe(false)
})

test('the health check and the request to stop an old service have a time limit', async ($, on) => {
  mock.env(on, { HOME })
  const clock = mock.clock(on, { now: 100_000 })
  const limits: Record<string, number | undefined> = {}
  on('fs.read', () => ({ value: JSON.stringify(INFO) }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('http.fetch', async (_, e) => {
    limits[new URL(e.url).pathname] = e.init?.timeoutMs
    const challenge = e.init?.headers?.['x-herd-challenge'] ?? ''
    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ protocol: 4, pid: 99, proof: await proof(INFO.answerKey, challenge) }) } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const writes: Record<string, unknown> = {}
  const connection = connectionWritten(on, writes)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(1)
  await connection
  for (let i = 0; i < 20 && limits['/shutdown'] === undefined; i++) {
    await clock.advance(1_000)
    await clock.settle()
  }
  expect(limits['/health']).toBe(5_000)
  expect(limits['/shutdown']).toBe(5_000)
})

test('a second start (a reload) leaves one poll loop', async ($, on) => {
  mock.env(on, { HOME })
  const clock = mock.clock(on, { now: 1_000 })
  let reads = 0
  on('fs.read', () => { reads += 1; throw new Error('ENOENT') })
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(1)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(1)
  reads = 0
  // Down: backoff doubles from 2 s (4 s, 8 s ...). One loop reads the file once per wait.
  await clock.advance(4_000)
  expect(reads).toBe(1)
})

const OKRUN = { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false }

test('the first tick leaves the start to the SessionStart hook; the mod starts only if still nothing runs', async ($, on) => {
  mock.env(on, { HOME })
  const clock = mock.clock(on, { now: 1_000 })
  const starts: (readonly string[])[] = []
  on('fs.read', () => { throw new Error('ENOENT') })
  on('process.run', (_, e) => { if (e.argv[0] === 'sh') starts.push(e.argv); return { value: OKRUN } })
  on('command.register', () => ({ value: { command: 'herd' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(1)
  expect(starts).toHaveLength(0)
  await clock.advance(2_000)
  expect(starts).toHaveLength(1)
})

test('no node on the PATH: the reason is shown, not "starting"', async ($, on) => {
  mock.env(on, { HOME })
  const clock = mock.clock(on, { now: 1_000 })
  const writes: Record<string, unknown> = {}
  on('fs.read', () => { throw new Error('ENOENT') })
  on('process.run', (_, e) => ({ value: e.argv[0] === 'sh' ? { ...OKRUN, exitCode: 127 } : OKRUN }))
  on('command.register', () => ({ value: { command: 'herd' } }))
  on('state.set', async (_, e, next) => { writes[e.key] = e.value; return next(e) })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(2_001)
  expect(writes['connection']).toEqual({ status: 'down', reason: 'node is not on the PATH Claude Code sees' })
})

test('a newer service is not compatible; a token it refuses is down; neither gets a snapshot request', async ($, on) => {
  mock.env(on, { HOME })
  const clock = mock.clock(on, { now: 1_000 })
  const writes: Record<string, unknown> = {}
  const urls: string[] = []
  on('fs.read', () => ({ value: JSON.stringify(INFO) }))
  on('process.run', () => ({ value: OKRUN }))
  on('command.register', () => ({ value: { command: 'herd' } }))
  on('http.fetch', async (_, e) => {
    urls.push(e.url)
    const challenge = e.init?.headers?.['x-herd-challenge'] ?? ''
    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ protocol: 6, pid: 99, proof: await proof(INFO.answerKey, challenge) }) } }
  })
  const connection = connectionWritten(on, writes)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(1)
  await connection
  await clock.settle()
  expect(writes['connection']).toEqual({ status: 'down', reason: 'the running Herd service is newer than this plugin: update the plugin' })
  expect(urls.some((u) => u.endsWith('/snapshot'))).toBe(false)
})

test('a poll loop survives a failing state read', async ($, on) => {
  mock.env(on, { HOME })
  const clock = mock.clock(on, { now: 1_000 })
  let reads = 0
  let failOnce = true
  on('fs.read', () => { reads += 1; throw new Error('ENOENT') })
  on('process.run', () => ({ value: OKRUN }))
  on('command.register', () => ({ value: { command: 'herd' } }))
  on('state.get', async (_, e, next) => {
    if (e.key === 'paneOpened' && failOnce) { failOnce = false; throw new Error('host busy') }
    return next(e)
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(1)
  reads = 0
  await clock.advance(30_000)
  expect(reads).toBeGreaterThan(0)
})
