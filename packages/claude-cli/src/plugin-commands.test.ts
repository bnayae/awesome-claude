import { describe, expect, it } from 'vitest';
import { commandText, pluginCommand } from './plugin-commands.js';
import type { Exec, ExecOptions } from './run.js';

interface Call {
  readonly file: string;
  readonly args: readonly string[];
  readonly options: ExecOptions | undefined;
}

function fake(calls: Call[], fail?: string): Exec {
  return (file, args, options) => {
    calls.push({ file, args, options });
    return fail === undefined ? Promise.resolve({ stdout: '' }) : Promise.reject(new Error(fail));
  };
}

describe('pluginCommand', () => {
  it('pluginCommand passes --scope and cwd', async () => {
    const calls: Call[] = [];
    expect(await pluginCommand(fake(calls), 'disable', 'p@m', 'project', '/r')).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.file).toBe('claude');
    expect(calls[0]?.args).toEqual(['plugin', 'disable', 'p@m', '--scope', 'project']);
    expect(calls[0]?.options?.cwd).toBe('/r');
  });

  it('returns the Error of a failed command', async () => {
    const result = await pluginCommand(fake([], 'boom'), 'enable', 'p@m', 'user', '/home');
    expect(result).toBeInstanceOf(Error);
    expect(result instanceof Error ? result.message : '').toContain('boom');
  });

  it('refuses project or local scope with no folder', async () => {
    const calls: Call[] = [];
    expect(await pluginCommand(fake(calls), 'enable', 'p@m', 'local', null)).toBeInstanceOf(Error);
    expect(calls).toEqual([]);
  });

  it('refuses an id that reads as an option', async () => {
    const calls: Call[] = [];
    expect(await pluginCommand(fake(calls), 'enable', '--all', 'user', '/home')).toBeInstanceOf(Error);
    expect(calls).toEqual([]);
  });
});

describe('commandText', () => {
  it('shows the exact command', () => {
    expect(commandText('install', 'p@m', 'local')).toBe('claude plugin install p@m --scope local');
  });
});
