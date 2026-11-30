import { expect, mock, test } from 'claude-code/testing'

import { proof } from './hmac'

const HOME = '/home/test'
const INFO = { port: 4711, token: 't0k', answerKey: 'k3y', pid: 99 }
const SNAPSHOT = JSON.stringify({
  protocol: 2,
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
  await clock.advance(1)
  expect(runs.length).toBe(1)
  expect(runs[0]?.[0]).toBe('sh')
  expect(String(runs[0]?.[3])).toMatch(/bin\/fleet-service\.cjs$/)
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
  on('http.fetch', (_, e) => { urls.push(e.url); return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ protocol: 2, pid: 99, proof: 'forged' }) } } })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const writes: Record<string, unknown> = {}
  on('state.set', async (_, e, next) => { writes[e.key] = e.value; return next(e) })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(1)
  expect(urls.some((u) => u.endsWith('/snapshot'))).toBe(false)
})

test('a proven service: the snapshot lands in state and the status line shows the counts', async ($, on) => {
  mock.env(on, { HOME })
  const clock = mock.clock(on, { now: 1_000 })
  const statuses: (string | undefined)[] = []
  on('fs.read', () => ({ value: JSON.stringify(INFO) }))
  on('http.fetch', async (_, e) => {
    if (e.url.endsWith('/snapshot')) return { value: { status: 200, ok: true, headers: {}, text: SNAPSHOT } }
    const challenge = e.init?.headers?.['x-fleet-challenge'] ?? ''
    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ protocol: 2, pid: 99, proof: await proof(INFO.answerKey, challenge) }) } }
  })
  on('ui.status', (_, e) => { statuses.push(e.text); return { value: undefined } })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const writes: Record<string, unknown> = {}
  on('state.set', async (_, e, next) => { writes[e.key] = e.value; return next(e) })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(1)
  expect(writes['connection']).toEqual({ status: 'ok' })
  expect(statuses.at(-1)).toBe('✻ 1 running · ? 1')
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
