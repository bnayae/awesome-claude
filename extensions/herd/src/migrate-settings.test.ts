import { expect, test } from 'vitest';
import type * as vscode from 'vscode';
import { copyLegacySettingsOnce, LEGACY_SETTING_KEYS, settingsToCopy } from './migrate-settings.js';

type Read = (key: string) => { legacy?: unknown; current?: unknown };

function fakeMemento(): Pick<vscode.Memento, 'get' | 'update'> {
  const store = new Map<string, unknown>();
  return {
    get: (key: string) => store.get(key),
    update: (key, value) => {
      store.set(key, value);
      return Promise.resolve();
    },
  };
}

const noWrite = (): Promise<void> => Promise.resolve();

test('copies only legacy values the user has not set under herd', () => {
  const table: Record<string, { legacy?: unknown; current?: unknown }> = { streak: { legacy: 'workdays' }, quietAfterSeconds: { legacy: 40, current: 30 } };
  const read: Read = (k) => table[k] ?? {};
  expect(settingsToCopy(read, LEGACY_SETTING_KEYS)).toEqual([['streak', 'workdays']]);
});

test('copies once: a second run copies nothing, even after the user removed the copied value', async () => {
  const memento = fakeMemento();
  const read: Read = () => ({ legacy: 'workdays' });
  expect(await copyLegacySettingsOnce(memento, read, noWrite)).toBe(4);
  expect(await copyLegacySettingsOnce(memento, read, noWrite)).toBe(0);
});

test('writes each copied value, and sets the flag even when nothing was copied', async () => {
  const memento = fakeMemento();
  const written: [string, unknown][] = [];
  expect(await copyLegacySettingsOnce(memento, () => ({}), (k, v) => { written.push([k, v]); return Promise.resolve(); })).toBe(0);
  expect(written).toEqual([]);
  expect(memento.get('herd.migration.settingsCopied')).toBe(true);
});
