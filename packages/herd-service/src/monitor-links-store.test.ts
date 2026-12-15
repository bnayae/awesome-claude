import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { loadMonitorLinks, MONITOR_LINK_MAX_AGE_MS, MONITOR_LINKS_VERSION, saveMonitorLinks } from './monitor-links-store.js';

let home: string;
const log = (): void => undefined;
const URL_OK = 'https://claude.ai/artifact/abc';
const NOW = 2_000_000_000_000;
const file = (): string => path.join(home, 'monitor-links.json');

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'herd-links-'));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

test('link saved and loaded back', () => {
  expect(loadMonitorLinks(home, NOW, log)).toEqual({ links: {}, writable: true });
  saveMonitorLinks(home, { s1: { url: URL_OK, savedAt: NOW - 1000 } });
  expect(loadMonitorLinks(home, NOW, log)).toEqual({ links: { s1: { url: URL_OK, savedAt: NOW - 1000 } }, writable: true });
});

test('old entries dropped', () => {
  saveMonitorLinks(home, {
    old: { url: URL_OK, savedAt: NOW - MONITOR_LINK_MAX_AGE_MS - 1 },
    edge: { url: URL_OK, savedAt: NOW - MONITOR_LINK_MAX_AGE_MS },
  });
  expect(Object.keys(loadMonitorLinks(home, NOW, log).links)).toEqual(['edge']);
});

test('entries with a bad URL or shape dropped', () => {
  writeFileSync(
    file(),
    JSON.stringify({
      version: 1,
      links: {
        evil: { url: 'https://claude.ai.evil.com/artifact/x', savedAt: NOW },
        js: { url: 'javascript:alert(1)', savedAt: NOW },
        noTime: { url: URL_OK },
        text: 'nope',
        good: { url: URL_OK, savedAt: NOW },
      },
    }),
  );
  expect(Object.keys(loadMonitorLinks(home, NOW, log).links)).toEqual(['good']);
});

test('bad file ignored and kept as .bad', () => {
  writeFileSync(file(), '{not json');
  expect(loadMonitorLinks(home, NOW, log)).toEqual({ links: {}, writable: true });
  expect(readFileSync(`${file()}.bad`, 'utf8')).toBe('{not json');
  writeFileSync(file(), JSON.stringify({ version: 1, links: [1, 2] }));
  expect(loadMonitorLinks(home, NOW, log).links).toEqual({});
});

test('a newer file is not read and not writable', () => {
  writeFileSync(file(), JSON.stringify({ version: MONITOR_LINKS_VERSION + 1, links: { s1: { url: URL_OK, savedAt: NOW } } }));
  expect(loadMonitorLinks(home, NOW, log)).toEqual({ links: {}, writable: false });
});
