import { computeSetup, execFileRunner, installCommands, listPlugins, type PartState, type SetupState } from '@fleet/claude-cli';
import * as vscode from 'vscode';

const PLUGIN_VERSION = '0.0.1';
const DEFAULT_SOURCE = 'bnayae/claude-for-vs-code';
const ICONS: Readonly<Record<PartState, string>> = {
  ready: '$(check)',
  missing: '$(circle-large-outline)',
  disabled: '$(circle-slash)',
  outdated: '$(arrow-up)',
  unknown: '$(question)',
};
const WORDS: Readonly<Record<PartState, string>> = {
  ready: 'ready',
  missing: 'not installed',
  disabled: 'installed, turned off',
  outdated: 'needs an update',
  unknown: 'unknown (is `claude` on your PATH?)',
};

interface Row extends vscode.QuickPickItem {
  readonly part: keyof SetupState;
  readonly state: PartState;
}

/** POSIX shell quoting for the setup terminal. Windows support comes later (spec 3). */
function shellQuote(arg: string): string {
  return /^[\w@./:-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;
}

/** "Fleet: Check setup" (spec 5.5). The panel card arrives with the agent view in M2. */
export async function checkSetup(log: (line: string) => void): Promise<void> {
  const setup = computeSetup(await listPlugins(execFileRunner), PLUGIN_VERSION);
  const rows: Row[] = [
    { part: 'extension', state: setup.extension, label: `${ICONS[setup.extension]} VS Code extension`, description: WORDS[setup.extension], detail: 'Status bar, agent view, badge, history, background sessions.' },
    { part: 'reporter', state: setup.reporter, label: `${ICONS[setup.reporter]} Reporter plugin`, description: WORDS[setup.reporter], detail: 'Every session live: needs you, current step, subagents, progress. User level: all Claude Code sessions on this machine.' },
    { part: 'mod', state: setup.mod, label: `${ICONS[setup.mod]} Fleet mod`, description: WORDS[setup.mod], detail: 'The agent view inside Claude itself (arrives in M4). Ships in the same plugin.' },
  ];
  const ready = rows.filter((r) => r.state === 'ready').length;
  const picked = await vscode.window.showQuickPick(rows, { title: `Fleet setup: ${String(ready)}/3 ready`, placeHolder: 'Pick a part that is not ready to install it' });
  if (picked === undefined || picked.state === 'ready' || picked.part === 'extension') return;

  // Only the user's own (global) value counts: a cloned repository's settings must not choose
  // where a plugin gets installed from. The manifest also scopes this setting to `machine`.
  const inspected = vscode.workspace.getConfiguration('fleet').inspect<string>('marketplaceSource');
  const source = inspected?.globalValue ?? inspected?.defaultValue ?? DEFAULT_SOURCE;
  const commands = installCommands(source).map((args) => args.map(shellQuote).join(' '));
  const choice = await vscode.window.showInformationMessage(
    'Install the Fleet plugin for Claude Code?',
    { modal: true, detail: `${source === DEFAULT_SOURCE ? '' : `Marketplace source is not the default: ${source}\n\n`}This runs, in a terminal:\n\n${commands.join('\n')}\n\nRunning sessions then need /reload-plugins or a restart. Claude Desktop needs a restart.` },
    'Install',
  );
  if (choice !== 'Install') return;
  log(`Running setup: ${commands.join(' && ')}`);
  const terminal = vscode.window.createTerminal({ name: 'Fleet setup' });
  terminal.show();
  terminal.sendText(commands.join(' && '));
}
