import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { canSaveSettings, loadSettings, saveSettings, SETTINGS_VERSION } from './settings-store.js';

let home: string;
const log = (): void => undefined;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'herd-settings-'));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

test('settings round trip', () => {
  expect(loadSettings(home, log)).toEqual({});
  saveSettings(home, { chromeProfile: 'Profile 1' });
  expect(loadSettings(home, log)).toEqual({ chromeProfile: 'Profile 1' });
  saveSettings(home, {});
  expect(loadSettings(home, log)).toEqual({});
});

test('unknown settings fields ignored', () => {
  writeFileSync(path.join(home, 'settings.json'), JSON.stringify({ version: 1, chromeProfile: 'Default', theme: 'dark' }));
  expect(loadSettings(home, log)).toEqual({ chromeProfile: 'Default' });
});

test('canSaveSettings: yes for a missing or current file, no for a newer or unreadable one', () => {
  expect(canSaveSettings(home, log)).toBe(true);
  saveSettings(home, { chromeProfile: 'Default' });
  expect(canSaveSettings(home, log)).toBe(true);
  writeFileSync(path.join(home, 'settings.json'), JSON.stringify({ version: SETTINGS_VERSION + 1, chromeProfile: 'Default' }));
  expect(canSaveSettings(home, log)).toBe(false);
  rmSync(path.join(home, 'settings.json'));
  // A directory in the file's place cannot be read as a file.
  mkdirSync(path.join(home, 'settings.json'));
  expect(canSaveSettings(home, log)).toBe(false);
});
