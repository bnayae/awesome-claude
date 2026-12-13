import type * as vscode from 'vscode';

/** The settings the old Fleet extension had, minus the `fleet.` prefix. */
export const LEGACY_SETTING_KEYS = ['streak', 'quietAfterSeconds', 'experimental.answerFromView', 'marketplaceSource'] as const;

export const SETTINGS_COPIED_KEY = 'herd.migration.settingsCopied';

type Read = (key: string) => { legacy?: unknown; current?: unknown };

/** The values to copy: a legacy value the user set, where they have not set the herd one. */
export function settingsToCopy(read: Read, keys: readonly string[]): readonly (readonly [string, unknown])[] {
  const copy: (readonly [string, unknown])[] = [];
  for (const key of keys) {
    const { legacy, current } = read(key);
    if (legacy !== undefined && current === undefined) copy.push([key, legacy]);
  }
  return copy;
}

/** Copies the values once. The flag is set even when nothing was copied. Returns how many were copied. */
export async function copyLegacySettingsOnce(
  memento: Pick<vscode.Memento, 'get' | 'update'>,
  read: Read,
  write: (key: string, value: unknown) => Promise<void>,
): Promise<number> {
  if (memento.get<boolean>(SETTINGS_COPIED_KEY) === true) return 0;
  const copy = settingsToCopy(read, LEGACY_SETTING_KEYS);
  for (const [key, value] of copy) await write(key, value);
  await memento.update(SETTINGS_COPIED_KEY, true);
  return copy.length;
}
