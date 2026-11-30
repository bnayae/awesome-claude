import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  plugin: 'fleet',
  component: 'Pane',
  requestId: 'fleet',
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
    return { value: e.argv[0] === 'code' && e.argv[1] === '--list-extensions' ? { ...OK, stdout: 'fleet-placeholder.claude-fleet\n' } : OK }
  })
  on('command.register', () => ({ value: { command: 'fleet' } }))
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

  test(`${surface}: VS Code without the extension: the chip installs it on a press`, async ($, on) => {
    const runs: (readonly string[])[] = []
    on('state.get', paneState({ checked: true, code: true, extension: false }))
    on('process.run', (_, e) => { runs.push(e.argv); return { value: OK } })
    on('ui.toast', () => ({ value: undefined }))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Button', key: 'open-tab' })).toBeUndefined()
    await ui.press({ key: 'get-extension' })
    expect(runs).toEqual([['code', '--install-extension', 'fleet-placeholder.claude-fleet']])
    await ui.unmount()
  })

  test(`${surface}: VS Code with the extension: ⧉ opens the editor tab`, async ($, on) => {
    const runs: (readonly string[])[] = []
    on('state.get', paneState({ checked: true, code: true, extension: true }))
    on('process.run', (_, e) => { runs.push(e.argv); return { value: OK } })
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'open-tab' })
    expect(runs).toEqual([['code', '--open-url', 'vscode://fleet-placeholder.claude-fleet/agents']])
    await ui.unmount()
  })
}
