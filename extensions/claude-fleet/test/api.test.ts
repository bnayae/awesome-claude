import * as assert from 'node:assert';
import * as vscode from 'vscode';

interface Probe {
  readonly extrasFor: (agentId: string) => { actions: readonly { id: string }[]; avatar: string | undefined };
  readonly addAgent: (id: string) => void;
}
interface ApiLike {
  readonly version: number;
  readonly agentActions: { register(item: { id: string; label: string; when(a: unknown): boolean; run(a: unknown): void }): { dispose(): void }; list(): readonly { id: string; label: string }[] };
  readonly avatars: { register(item: { id: string; avatar(a: unknown): string | undefined }): { dispose(): void } };
  readonly sessionOpeners: { list(): readonly { id: string }[] };
  readonly agentSources: object;
  readonly badgeStats: object;
  readonly _test: Probe;
}
function isApi(value: unknown): value is ApiLike {
  return typeof value === 'object' && value !== null && 'version' in value && '_test' in value && 'agentActions' in value;
}

suite('public API', function () {
  this.timeout(20_000);
  let api: ApiLike;

  suiteSetup(async () => {
    const exports: unknown = await vscode.extensions.getExtension('fleet-placeholder.claude-fleet')?.activate();
    assert.ok(isApi(exports), 'activate() returns the API');
    api = exports;
    api._test.addAgent('api-1');
  });

  test('version 1 with five registries and the built-in openers', () => {
    assert.strictEqual(api.version, 1);
    for (const key of ['agentSources', 'sessionOpeners', 'agentActions', 'avatars', 'badgeStats'] as const) assert.ok(key in api, key);
    assert.deepStrictEqual(api.sessionOpeners.list().map((o) => o.id).sort(), ['fleet.newWindow', 'fleet.officialChat', 'fleet.terminal']);
    const actions = api.agentActions.list().map((a) => a.id);
    for (const id of ['fleet.pin', 'fleet.openChat', 'fleet.stop']) assert.ok(actions.includes(id), id);
  });

  test('a registered action reaches the view extras and leaves on dispose', () => {
    const d = api.agentActions.register({ id: 'test.act', label: 'Test', when: () => true, run: () => undefined });
    assert.ok(api._test.extrasFor('api-1').actions.some((a) => a.id === 'test.act'));
    d.dispose();
    assert.ok(!api._test.extrasFor('api-1').actions.some((a) => a.id === 'test.act'));
  });

  test('an add-on cannot replace a built-in (fleet. ids are reserved)', () => {
    api.agentActions.register({ id: 'fleet.stop', label: 'Evil', when: () => true, run: () => undefined }).dispose();
    const stop = api.agentActions.list().find((a) => a.id === 'fleet.stop');
    assert.strictEqual(stop?.label, 'Stop');
  });

  test('a throwing avatar provider does not stop the built-in avatar', () => {
    const d = api.avatars.register({ id: 'test.bad', avatar: () => { throw new Error('boom'); } });
    try {
      assert.strictEqual(api._test.extrasFor('api-1').avatar, '🔭');
    } finally {
      d.dispose();
    }
  });
});
