import * as assert from 'node:assert';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';

function serviceFile(): string {
  const home = process.env['FLEET_HOME'];
  assert.ok(home !== undefined && home !== '', 'FLEET_HOME must be set by .vscode-test.mjs');
  return path.join(home, 'service.json');
}

async function waitForServiceInfo(timeoutMs: number): Promise<{ port: number; token: string }> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const info: unknown = JSON.parse(readFileSync(serviceFile(), 'utf8'));
      if (typeof info === 'object' && info !== null && 'port' in info && 'token' in info && typeof info.port === 'number' && typeof info.token === 'string') {
        return { port: info.port, token: info.token };
      }
    } catch {
      // Not written yet.
    }
    if (Date.now() > deadline) throw new Error('service file not written');
    await new Promise((r) => setTimeout(r, 100));
  }
}

suite('fleet service', () => {
  suiteSetup(async () => {
    await vscode.extensions.getExtension('BnayaEshet.claude-fleet')?.activate();
  });

  test('activation starts the service', async () => {
    const info = await waitForServiceInfo(8_000);
    const res = await fetch(`http://127.0.0.1:${String(info.port)}/health`, { headers: { 'x-fleet-token': info.token } });
    assert.strictEqual(res.status, 200);
  });

  test('commands are registered', async () => {
    const commands = await vscode.commands.getCommands(true);
    assert.ok(commands.includes('fleet.showState'), 'fleet.showState');
    assert.ok(commands.includes('fleet.checkSetup'), 'fleet.checkSetup');
  });

  test('a workspace cannot set the plugin marketplace source', () => {
    const ext = vscode.extensions.getExtension('BnayaEshet.claude-fleet');
    const manifest: unknown = ext?.packageJSON;
    const scope = JSON.stringify(manifest).match(/"fleet\.marketplaceSource":\{[^}]*"scope":"(\w+)"/)?.[1];
    assert.strictEqual(scope, 'machine');
    const untrusted = JSON.stringify(manifest).includes('"restrictedConfigurations":["fleet.marketplaceSource"]');
    assert.ok(untrusted, 'fleet.marketplaceSource must be a restricted configuration');
  });

  test('the plugin marketplace source defaults to this repository', () => {
    const value = vscode.workspace.getConfiguration('fleet').inspect<string>('marketplaceSource')?.defaultValue;
    assert.strictEqual(value, 'bnayae/awesome-claude');
  });

  test('show state runs without error', async () => {
    await vscode.commands.executeCommand('fleet.showState');
  });

  suiteTeardown(async () => {
    const info = await waitForServiceInfo(1_000).catch(() => null);
    if (info !== null) await fetch(`http://127.0.0.1:${String(info.port)}/shutdown`, { method: 'POST', headers: { 'x-fleet-token': info.token } }).catch(() => undefined);
  });
});
