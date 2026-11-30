import * as assert from 'node:assert';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';

interface TestApi {
  readonly statusBarTexts: () => readonly string[];
  readonly connected: () => boolean;
}

function isTestApi(value: unknown): value is TestApi {
  return typeof value === 'object' && value !== null && 'statusBarTexts' in value && typeof value.statusBarTexts === 'function' && 'connected' in value && typeof value.connected === 'function';
}

/** The internal probe lives under `_test` on the public API object. */
function probeOf(exports: unknown): unknown {
  return typeof exports === 'object' && exports !== null && '_test' in exports ? exports._test : undefined;
}

async function serviceUp(): Promise<boolean> {
  try {
    const info = serviceInfo();
    return (await fetch(`http://127.0.0.1:${String(info.port)}/health`, { headers: { 'x-fleet-token': info.token } })).ok;
  } catch {
    return false;
  }
}

function serviceInfo(): { port: number; token: string } {
  const home = process.env['FLEET_HOME'] ?? '';
  const info: unknown = JSON.parse(readFileSync(path.join(home, 'service.json'), 'utf8'));
  if (typeof info === 'object' && info !== null && 'port' in info && 'token' in info && typeof info.port === 'number' && typeof info.token === 'string') return { port: info.port, token: info.token };
  throw new Error('bad service file');
}

async function until(check: () => boolean, timeoutMs: number, what: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

async function hook(body: object): Promise<void> {
  const info = serviceInfo();
  await fetch(`http://127.0.0.1:${String(info.port)}/hook`, { method: 'POST', headers: { 'x-fleet-token': info.token }, body: JSON.stringify(body) });
}

const tabs = (): string[] => vscode.window.tabGroups.all.flatMap((g) => g.tabs).map((t) => t.label);

suite('agent view', function () {
  // The previous suite stops the service; the extension restarts it with backoff (up to a few seconds).
  this.timeout(20_000);
  let api: TestApi;

  suiteSetup(async () => {
    const ext = vscode.extensions.getExtension('fleet-placeholder.claude-fleet');
    const exports: unknown = await ext?.activate();
    const probe = probeOf(exports);
    assert.ok(isTestApi(probe), 'activate() returns the status bar probe under _test');
    api = probe;
    // The previous suite stopped the service: wait for the restarted one and the extension's reconnect.
    const deadline = Date.now() + 15_000;
    while (!(api.connected() && (await serviceUp()))) {
      if (Date.now() > deadline) throw new Error('timed out: service and connection');
      await new Promise((r) => setTimeout(r, 200));
    }
  });

  test('status bar shows running and needs-you counts', async () => {
    await hook({ session_id: 'vt-1', cwd: '/tmp/outside-repo', hook_event_name: 'SessionStart', session_title: 'Outside session' });
    await hook({ session_id: 'vt-1', cwd: '/tmp/outside-repo', hook_event_name: 'Notification', message: 'Pick a branch', notification_type: 'elicitation_dialog' });
    await until(() => api.statusBarTexts().includes('? 1 needs you'), 5_000, 'needs-you item');
    assert.ok(api.statusBarTexts().includes('✻ 1 running'), api.statusBarTexts().join(' | '));
  });

  test('open agent view opens a tab named Agents', async () => {
    await vscode.commands.executeCommand('fleet.openAgentView');
    await until(() => tabs().includes('Agents'), 5_000, 'Agents tab');
  });

  test('the /agents link opens the view', async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.env.openExternal(vscode.Uri.parse(`${vscode.env.uriScheme}://fleet-placeholder.claude-fleet/agents`));
    await until(() => tabs().includes('Agents'), 5_000, 'Agents tab from URI');
  });

  test('no default letter keys: VS Code would run them while typing in the view', () => {
    const manifest: unknown = vscode.extensions.getExtension('fleet-placeholder.claude-fleet')?.packageJSON;
    assert.ok(!JSON.stringify(manifest).includes('"keybindings"'), 'the manifest must not bind fleet.view.* keys');
  });

  test('a service restart with the view open: disconnects, then reconnects and fills again', async () => {
    await vscode.commands.executeCommand('fleet.openAgentView');
    const info = serviceInfo();
    await fetch(`http://127.0.0.1:${String(info.port)}/shutdown`, { method: 'POST', headers: { 'x-fleet-token': info.token } });
    await until(() => !api.connected(), 5_000, 'disconnect seen');
    const deadline = Date.now() + 15_000;
    while (!(api.connected() && (await serviceUp()))) {
      if (Date.now() > deadline) throw new Error('timed out: reconnect');
      await new Promise((r) => setTimeout(r, 200));
    }
    await hook({ session_id: 'vt-2', cwd: '/tmp/outside-repo', hook_event_name: 'SessionStart', session_title: 'After restart' });
    await until(() => api.statusBarTexts().some((t) => t.endsWith('running') && !t.startsWith('✻ 0')), 5_000, 'status bar refilled');
  });

  suiteTeardown(async () => {
    // End the fake sessions, so the service can stop on idle once VS Code exits.
    for (const id of ['vt-1', 'vt-2']) await hook({ session_id: id, cwd: '/tmp/outside-repo', hook_event_name: 'SessionEnd', reason: 'other' }).catch(() => undefined);
    // Leave no Fleet tab or terminal behind for the other suites.
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    for (const t of vscode.window.terminals) t.dispose();
  });

  test('open chat for a session outside the workspace uses a terminal', async () => {
    // Own session: an earlier test may have restarted the service.
    await hook({ session_id: 'vt-1', cwd: '/tmp/outside-repo', hook_event_name: 'SessionStart', session_title: 'Outside session' });
    await new Promise((r) => setTimeout(r, 300));
    await vscode.commands.executeCommand('fleet.openChat', 'vt-1');
    await until(() => vscode.window.terminals.some((t) => t.name === 'Claude: Outside session'), 5_000, 'terminal');
  });
});
