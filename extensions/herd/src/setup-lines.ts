import { legacyRemoveCommands, setupCommands, type PartState } from '@herd/claude-cli';

export const DEFAULT_SOURCE = 'bnayae/awesome-claude';

/** POSIX shell quoting for the setup terminal. Windows support comes later (spec 3). */
function shellQuote(arg: string): string {
  return /^[\w@./:-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;
}

/** Shell lines for the plugin's state. With the old Fleet plugin present, its removal comes first. */
export function commandLines(state: PartState, source: string, legacy: boolean): readonly string[] {
  return setupCommands(state, source, legacy).map((args) => args.map(shellQuote).join(' '));
}

/** The exact commands that remove the old Fleet plugin. */
export function legacyRemoveLines(): readonly string[] {
  return legacyRemoveCommands().map((args) => args.map(shellQuote).join(' '));
}
