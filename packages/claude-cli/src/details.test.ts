import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { parsePluginDetails, pluginDetails, type Exec } from './index.js';

const fixture = (name: string): string => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');

describe('parsePluginDetails', () => {
  test('reads agent-sdk-dev', () => {
    const details = parsePluginDetails(fixture('details-agent-sdk-dev.txt'));
    expect(details).toMatchObject({ name: 'agent-sdk-dev', version: '1.0.1', skills: ['new-sdk-app'], agents: ['agent-sdk-verifier-ts', 'agent-sdk-verifier-py'], hooks: [], mcpServers: [], alwaysOn: 235 });
    expect(details?.description).toBe('Development kit for working with the Claude Agent SDK');
    expect(details?.parts['agent-sdk-verifier-ts']).toEqual({ alwaysOn: 110, onInvoke: 1800 });
    expect(details?.parts['new-sdk-app']).toEqual({ alwaysOn: 30, onInvoke: 2700 });
  });
  test('reads "~1,991" and "~1.3k"', () => {
    const details = parsePluginDetails(fixture('details-two-parts.txt'));
    expect(details?.alwaysOn).toBe(1991);
    expect(details?.parts['alpha-skill']).toEqual({ alwaysOn: 90, onInvoke: 1300 });
    expect(details?.parts['gamma-agent']).toEqual({ alwaysOn: 120, onInvoke: 410 });
  });
  test('reads hooks with the harness note', () => {
    expect(parsePluginDetails(fixture('details-two-parts.txt'))?.hooks).toEqual(['SessionStart', 'SubagentStart', 'UserPromptSubmit', 'SessionEnd']);
  });
  test('returns null when a number is only partly valid', () => {
    expect(parsePluginDetails(fixture('details-two-parts.txt').replace('~1.3k', '~1.2.3'))).toBeNull();
    expect(parsePluginDetails(fixture('details-two-parts.txt').replace('~1,991', '~12abc'))).toBeNull();
  });
  test('reads a hash version from a git-sourced plugin', () => {
    const text = fixture('details-two-parts.txt').replace('two-parts 4.1.0', 'amplitude c4bcb5feff54-f37d92d1');
    expect(parsePluginDetails(text)).toMatchObject({ name: 'amplitude', version: 'c4bcb5feff54-f37d92d1' });
  });
  test('returns null when the first line is not "name version"', () => {
    expect(parsePluginDetails(`Warning: stale\n${fixture('details-two-parts.txt')}`)).toBeNull();
  });
  test('returns null when an inventory count differs from the names', () => {
    expect(parsePluginDetails(fixture('details-two-parts.txt').replace('Skills (2)', 'Skills (3)'))).toBeNull();
  });
  test('part names that match Object.prototype keys are own keys only when listed', () => {
    const base = fixture('details-two-parts.txt');
    const plain = parsePluginDetails(base);
    expect(plain).not.toBeNull();
    expect(Object.hasOwn(plain?.parts ?? {}, 'constructor')).toBe(false);
    const odd = parsePluginDetails(base.replace('gamma-agent                   ~120', '__proto__                     ~120'));
    expect(odd !== null && Object.hasOwn(odd.parts, '__proto__')).toBe(true);
    expect(Object.getOwnPropertyDescriptor(odd?.parts, '__proto__')?.value).toEqual({ alwaysOn: 120, onInvoke: 410 });
  });
  test('returns null for unknown text', () => {
    expect(parsePluginDetails('something else')).toBeNull();
    expect(parsePluginDetails('')).toBeNull();
  });
});

describe('pluginDetails', () => {
  test('runs claude plugin details and parses', async () => {
    const calls: (readonly string[])[] = [];
    const exec: Exec = (file, args) => {
      calls.push([file, ...args]);
      return Promise.resolve({ stdout: fixture('details-agent-sdk-dev.txt') });
    };
    expect(await pluginDetails(exec, 'agent-sdk-dev@claude-plugins-official')).toMatchObject({ name: 'agent-sdk-dev' });
    expect(calls).toEqual([['claude', 'plugin', 'details', 'agent-sdk-dev@claude-plugins-official']]);
  });
  test('gives an Error for unknown text or a failing process', async () => {
    expect(await pluginDetails(() => Promise.resolve({ stdout: 'something else' }), 'x@y')).toBeInstanceOf(Error);
    expect(await pluginDetails(() => Promise.reject(new Error('ENOENT')), 'x@y')).toBeInstanceOf(Error);
  });
});
