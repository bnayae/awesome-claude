import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { loadSettings, saveSettings } from './settings-store.js';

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
