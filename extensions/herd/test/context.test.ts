import * as assert from 'node:assert';
import * as vscode from 'vscode';
import { openedBy } from './opened.js';

interface UnitLike {
  readonly id: string;
  readonly name: string;
  readonly segments: { readonly user?: string };
}
interface Probe {
  readonly contextSend: (
    message:
      | { readonly type: 'set'; readonly unitId: string; readonly scope: 'user' | 'project' | 'local'; readonly target: 'on' | 'off' | 'unset'; readonly repo: string | null }
      | { readonly type: 'open-docs'; readonly section: 'context' }
      | { readonly type: 'undo'; readonly unitId: string; readonly repo: string | null },
  ) => Promise<void>;
  readonly contextData: () => { readonly units: readonly UnitLike[]; readonly notes: readonly string[]; readonly repo: string | null } | undefined;
}

function isUnitLike(value: unknown): value is UnitLike {
  return typeof value === 'object' && value !== null && 'id' in value && typeof value.id === 'string' && 'name' in value && typeof value.name === 'string' && 'segments' in value && typeof value.segments === 'object';
}

function isProbe(value: unknown): value is Probe {
  return typeof value === 'object' && value !== null && 'contextData' in value && typeof value.contextData === 'function' && 'contextSend' in value && typeof value.contextSend === 'function';
}

function dataOf(probe: Probe): { units: UnitLike[]; notes: string[]; repo: string | null } | undefined {
  const data: unknown = probe.contextData();
  if (typeof data !== 'object' || data === null || !('units' in data) || !('notes' in data)) return undefined;
  const { units, notes } = data;
  if (!Array.isArray(units) || !Array.isArray(notes)) return undefined;
  const repo = 'repo' in data && typeof data.repo === 'string' ? data.repo : null;
  return { units: units.filter(isUnitLike), notes: notes.filter((n): n is string => typeof n === 'string'), repo };
}

const catalogTabs = (): vscode.Tab[] => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => t.label === 'Context');

async function until(check: () => boolean, timeoutMs: number, what: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

suite('context', function () {
  this.timeout(20_000);
  let probe: Probe;

  suiteSetup(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  suiteSetup(async () => {
    const exports: unknown = await vscode.extensions.getExtension('BnayaEshet.herd')?.activate();
    const candidate = typeof exports === 'object' && exports !== null && '_test' in exports ? exports._test : undefined;
    assert.ok(isProbe(candidate), 'activate() returns the probe under _test');
    probe = candidate;
  });

  test('Context does no work until it opens', () => {
    assert.strictEqual(dataOf(probe), undefined);
    assert.strictEqual(catalogTabs().length, 0);
  });

  test('Open context opens one panel', async () => {
    await vscode.commands.executeCommand('herd.openContext');
    await vscode.commands.executeCommand('herd.openContext');
    await until(() => catalogTabs().length > 0, 5_000, 'Context tab');
    assert.strictEqual(catalogTabs().length, 1);
  });

  test('vscode://BnayaEshet.herd/context opens the Context tab', async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await until(() => catalogTabs().length === 0, 5_000, 'tabs closed');
    await vscode.env.openExternal(vscode.Uri.parse(`${vscode.env.uriScheme}://BnayaEshet.herd/context`));
    await until(() => catalogTabs().length > 0, 5_000, 'Context tab from URI');
  });

  test('Refresh context reloads an open panel', async () => {
    await vscode.commands.executeCommand('herd.refreshContext');
    await until(() => dataOf(probe) !== undefined, 10_000, 'data after refresh');
  });

  test('the panel gets data with units', async () => {
    await vscode.commands.executeCommand('herd.openContext');
    await until(() => dataOf(probe) !== undefined, 10_000, 'data message');
    const data = dataOf(probe);
    // The fake claude (`false`) fails every CLI call: the notes say so, and own skills still show.
    assert.ok(data?.notes.some((n) => n.startsWith('Installed plugins: ')), String(data?.notes));
    assert.ok(data?.units.some((u) => u.id === 'skill:own/user/vt-skill'), String(data?.units.map((u) => u.id)));
  });

  test('Docs in the panel opens its part of the guide', async () => {
    const opened = await openedBy(() => probe.contextSend({ type: 'open-docs', section: 'context' }));
    assert.deepStrictEqual(opened, ['https://github.com/bnayae/awesome-claude/blob/main/extensions/herd/README.md#context']);
  });

  test('a set on an own skill changes the row data and stays busy until the reload', async () => {
    await vscode.commands.executeCommand('herd.openContext');
    await until(() => dataOf(probe)?.units.some((u) => u.id === 'skill:own/user/vt-skill') === true, 10_000, 'own skill');
    await probe.contextSend({ type: 'set', unitId: 'skill:own/user/vt-skill', scope: 'user', target: 'off', repo: dataOf(probe)?.repo ?? null });
    // contextSend resolves after the write and the reload, so the data is already new.
    assert.strictEqual(dataOf(probe)?.units.find((u) => u.id === 'skill:own/user/vt-skill')?.segments.user, 'off');
  });

  test('a second click while the row saves writes nothing', async () => {
    const first = probe.contextSend({ type: 'set', unitId: 'skill:own/user/vt-skill', scope: 'user', target: 'on', repo: dataOf(probe)?.repo ?? null });
    const second = probe.contextSend({ type: 'set', unitId: 'skill:own/user/vt-skill', scope: 'user', target: 'unset', repo: dataOf(probe)?.repo ?? null });
    await Promise.all([first, second]);
    // The second is refused while the first saves: the earlier test left it off, the first gives on, the second writes nothing.
    assert.strictEqual(dataOf(probe)?.units.find((u) => u.id === 'skill:own/user/vt-skill')?.segments.user, 'on');
  });

  test('set writes the target value and the data shows it', async () => {
    await probe.contextSend({ type: 'set', unitId: 'skill:own/user/vt-skill', scope: 'user', target: 'off', repo: dataOf(probe)?.repo ?? null });
    assert.strictEqual(dataOf(probe)?.units.find((u) => u.id === 'skill:own/user/vt-skill')?.segments.user, 'off');
    await probe.contextSend({ type: 'set', unitId: 'skill:own/user/vt-skill', scope: 'user', target: 'unset', repo: dataOf(probe)?.repo ?? null });
    assert.strictEqual(dataOf(probe)?.units.find((u) => u.id === 'skill:own/user/vt-skill')?.segments.user, 'unset');
  });

  test('undo restores an own skill to its first value, after two picks', async () => {
    const id = 'skill:own/user/vt-skill';
    const before = dataOf(probe)?.units.find((u) => u.id === id)?.segments.user;
    await probe.contextSend({ type: 'set', unitId: id, scope: 'user', target: before === 'off' ? 'on' : 'off', repo: dataOf(probe)?.repo ?? null });
    await probe.contextSend({ type: 'set', unitId: id, scope: 'user', target: before === 'unset' ? 'on' : 'unset', repo: dataOf(probe)?.repo ?? null });
    await probe.contextSend({ type: 'undo', unitId: id, repo: dataOf(probe)?.repo ?? null });
    assert.strictEqual(dataOf(probe)?.units.find((u) => u.id === id)?.segments.user, before);
  });

  test('undo for another repository is refused and writes nothing', async () => {
    const id = 'skill:own/user/vt-skill';
    await probe.contextSend({ type: 'set', unitId: id, scope: 'user', target: 'off', repo: dataOf(probe)?.repo ?? null });
    await probe.contextSend({ type: 'undo', unitId: id, repo: '/not/the/current/repo' });
    assert.strictEqual(dataOf(probe)?.units.find((u) => u.id === id)?.segments.user, 'off');
  });

  test('set for another repository is refused and writes nothing', async () => {
    const id = 'skill:own/user/vt-skill';
    await probe.contextSend({ type: 'set', unitId: id, scope: 'user', target: 'off', repo: dataOf(probe)?.repo ?? null });
    await probe.contextSend({ type: 'set', unitId: id, scope: 'user', target: 'on', repo: '/not/the/current/repo' });
    assert.strictEqual(dataOf(probe)?.units.find((u) => u.id === id)?.segments.user, 'off');
  });

  suiteTeardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });
});
