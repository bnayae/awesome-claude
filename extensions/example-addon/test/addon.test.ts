import * as assert from 'node:assert';
import * as vscode from 'vscode';

interface Item { readonly id: string }
interface ActionLike extends Item { run(agent: object): void | Promise<void> }
interface ApiLike {
  readonly version: number;
  readonly sessionOpeners: { list(): readonly Item[] };
  readonly agentActions: { list(): readonly ActionLike[] };
}
function isApi(value: unknown): value is ApiLike {
  return typeof value === 'object' && value !== null && 'version' in value && 'sessionOpeners' in value && 'agentActions' in value;
}

suite('example add-on', function () {
  this.timeout(20_000);
  let api: ApiLike;

  suiteSetup(async () => {
    await vscode.extensions.getExtension('fleet-placeholder.example-addon')?.activate();
    const exports: unknown = vscode.extensions.getExtension('fleet-placeholder.claude-fleet')?.exports;
    assert.ok(isApi(exports), 'Fleet API is available');
    api = exports;
  });

  test('registers its opener and action through the public API', () => {
    assert.strictEqual(api.version, 1);
    assert.ok(api.sessionOpeners.list().some((o) => o.id === 'example.revealFolder'));
    assert.ok(api.agentActions.list().some((a) => a.id === 'example.copySessionId'));
  });

  test('the action copies the session id', async () => {
    const action = api.agentActions.list().find((a) => a.id === 'example.copySessionId');
    assert.ok(action);
    await action.run({ id: 's1', kind: 'session', sessionId: 'session-123', name: 'S', repo: { name: 'r', root: '/r' }, place: { kind: 'branch', name: 'main', path: '/r' }, startedAt: 0, lastStepAt: 0, toolCalls: 0, errors: 0, recentSteps: [], activity: [] });
    assert.strictEqual(await vscode.env.clipboard.readText(), 'session-123');
  });
});
