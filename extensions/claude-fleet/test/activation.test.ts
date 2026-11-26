import * as assert from 'node:assert';
import * as vscode from 'vscode';

suite('activation', () => {
  test('extension is present and activates', async () => {
    const ext = vscode.extensions.getExtension('fleet-placeholder.claude-fleet');
    assert.ok(ext, 'extension not found');
    await ext.activate();
    assert.strictEqual(ext.isActive, true);
  });

  test('activation opens no Fleet tab by itself', () => {
    // VS Code may show its own welcome tab, so only Fleet-owned tabs are checked.
    const labels = vscode.window.tabGroups.all.flatMap((g) => g.tabs).map((t) => t.label);
    assert.ok(!labels.some((l) => /fleet|agents/i.test(l)), `unexpected tabs: ${labels.join(', ')}`);
  });
});
