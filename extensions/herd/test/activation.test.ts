import * as assert from 'node:assert';
import * as vscode from 'vscode';

suite('activation', () => {
  test('extension is present and activates', async () => {
    const ext = vscode.extensions.getExtension('BnayaEshet.herd');
    assert.ok(ext, 'extension not found');
    await ext.activate();
    assert.strictEqual(ext.isActive, true);
  });

  test('one extension, both tabs', async () => {
    const ext = vscode.extensions.getExtension('BnayaEshet.herd');
    assert.ok(ext);
    const cmds = await vscode.commands.getCommands(true);
    for (const c of ['herd.openAgents', 'herd.openAgentsInTab', 'herd.openContext', 'herd.refreshContext', 'herd.checkSetup']) assert.ok(cmds.includes(c), c);
    assert.ok(!cmds.some((c) => c.startsWith('fleet.') || c.startsWith('context.')));
  });

  test('activation opens no Herd tab by itself', () => {
    // VS Code may show its own welcome tab, so only Herd-owned tabs are checked.
    const labels = vscode.window.tabGroups.all.flatMap((g) => g.tabs).map((t) => t.label);
    assert.ok(!labels.some((l) => /herd|agents/i.test(l)), `unexpected tabs: ${labels.join(', ')}`);
  });
});
