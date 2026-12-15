import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { chromeOpenCommand, findChromeExe, localStatePath, parseLocalState, readChromeProfiles } from './chrome-profiles.js';

const URL = 'https://claude.ai/code/session_1';

test('parses profiles with name and email', () => {
  const json: unknown = {
    profile: {
      info_cache: {
        'Profile 1': { name: 'Work', user_name: 'a@b.com' },
        Default: { name: 'Person 1', user_name: '' },
        Broken: { user_name: 'x@y.com' },
        Worse: 5,
      },
    },
  };
  expect(parseLocalState(json)).toEqual([
    { dir: 'Default', name: 'Person 1' },
    { dir: 'Profile 1', name: 'Work', email: 'a@b.com' },
  ]);
});

test('malformed Local State gives no profiles', () => {
  expect(parseLocalState(null)).toEqual([]);
  expect(parseLocalState([])).toEqual([]);
  expect(parseLocalState({ profile: 1 })).toEqual([]);
  expect(parseLocalState({ profile: { info_cache: [] } })).toEqual([]);
  const dir = mkdtempSync(path.join(tmpdir(), 'herd-chrome-'));
  try {
    const file = path.join(dir, 'Local State');
    writeFileSync(file, '{not json');
    expect(readChromeProfiles(file)).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('missing file gives no profiles', () => {
  expect(readChromeProfiles('/nonexistent/herd/Local State')).toEqual([]);
  expect(readChromeProfiles(null)).toEqual([]);
});

test('reads a real file', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'herd-chrome-'));
  try {
    const file = path.join(dir, 'Local State');
    writeFileSync(file, JSON.stringify({ profile: { info_cache: { Default: { name: 'P', user_name: 'p@q.r' } } } }));
    expect(readChromeProfiles(file)).toEqual([{ dir: 'Default', name: 'P', email: 'p@q.r' }]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('paths per platform', () => {
  expect(localStatePath('darwin', {}, '/Users/u')).toBe(path.join('/Users/u', 'Library', 'Application Support', 'Google', 'Chrome', 'Local State'));
  expect(localStatePath('linux', {}, '/home/u')).toBe(path.join('/home/u', '.config', 'google-chrome', 'Local State'));
  expect(localStatePath('win32', { LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' }, 'C:\\Users\\u')).toBe(
    path.join('C:\\Users\\u\\AppData\\Local', 'Google', 'Chrome', 'User Data', 'Local State'),
  );
  expect(localStatePath('win32', {}, 'C:\\Users\\u')).toBeNull();
  expect(localStatePath('freebsd', {}, '/home/u')).toBeNull();
});

test('open command per platform puts the dir and url as single argv items', () => {
  expect(chromeOpenCommand('darwin', null, 'Profile 1', URL)).toEqual(['open', '-na', 'Google Chrome', '--args', '--profile-directory=Profile 1', URL]);
  expect(chromeOpenCommand('win32', 'C:\\chrome.exe', 'Profile 1', URL)).toEqual(['C:\\chrome.exe', '--profile-directory=Profile 1', URL]);
  expect(chromeOpenCommand('linux', null, 'Profile 1', URL)).toEqual(['google-chrome', '--profile-directory=Profile 1', URL]);
  expect(chromeOpenCommand('freebsd', null, 'Default', URL)).toBeNull();
});

test('windows without chrome.exe gives null', () => {
  expect(chromeOpenCommand('win32', null, 'Default', URL)).toBeNull();
  expect(findChromeExe({ ProgramFiles: 'C:\\PF' }, () => false)).toBeNull();
});

test('findChromeExe takes the first existing path', () => {
  const env = { ProgramFiles: 'C:\\PF', 'ProgramFiles(x86)': 'C:\\PF86', LOCALAPPDATA: 'C:\\LA' };
  const tail = path.join('Google', 'Chrome', 'Application', 'chrome.exe');
  const second = path.join('C:\\PF86', tail);
  expect(findChromeExe(env, (p) => p === second || p === path.join('C:\\LA', tail))).toBe(second);
  expect(findChromeExe(env, (p) => p === path.join('C:\\LA', tail))).toBe(path.join('C:\\LA', tail));
});
