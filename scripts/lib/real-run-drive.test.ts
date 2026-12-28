import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { ownerServices, pageAnswer, processOf, questionsOf, sleep, stopFamily, until, watchOpen } from './real-run-drive.ts';

const never = new AbortController().signal;

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test('stopFamily ends a process and its children, also one that ignores the kind way', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'real-run-'));
  const file = path.join(dir, 'pid');
  const other = spawn('sleep', ['30']);
  const parent = spawn('sh', ['-c', `(trap '' TERM; while :; do sleep 1; done) & echo $! > '${file}'; wait`]);
  try {
    const child = await until(() => {
      try {
        return Number(readFileSync(file, 'utf8')) || undefined;
      } catch {
        return undefined;
      }
    }, 4_000, never, 50);
    expect(child).toBeDefined();
    const ended = once(parent, 'exit');
    const root = await processOf(parent.pid ?? 0);
    if (root === undefined) throw new Error('no process');
    // The pid now belongs to a process that started at another time: it is not ours.
    expect(await stopFamily([{ ...root, start: 'Mon Jan  1 00:00:00 2024' }])).toEqual([]);
    expect(isAlive(root.pid)).toBe(true);
    expect(await stopFamily([root])).toEqual([]);
    await ended;
    expect(isAlive(child ?? 0)).toBe(false);
    expect(isAlive(other.pid ?? 0)).toBe(true);
  } finally {
    other.kill();
    parent.kill('SIGKILL');
    rmSync(dir, { recursive: true, force: true });
  }
}, 20_000);

test('until gives the first value, undefined after its time, and an error when the run stops', async () => {
  const nothing = (): string | undefined => undefined;
  let calls = 0;
  expect(await until(() => (++calls === 3 ? 'x' : undefined), 1_000, never, 1)).toBe('x');
  expect(await until(nothing, 5, never, 1)).toBeUndefined();
  const stop = new AbortController();
  const waiting = until(nothing, 60_000, stop.signal);
  stop.abort(new Error('by hand'));
  await expect(waiting).rejects.toThrow('by hand');
  await expect(sleep(60_000, stop.signal)).rejects.toThrow('by hand');
});

test('questionsOf reads the dialog, and pageAnswer fits the kind of the question', () => {
  expect(questionsOf({ questions: [{ question: 'Q?', options: [{ label: 'A' }, { label: 'B' }] }] })).toEqual([{ question: 'Q?', options: ['A', 'B'] }]);
  expect(questionsOf({})).toEqual([]);
  expect(pageAnswer('approval', 'x')).toEqual({ kind: 'approval', decision: 'approve' });
  expect(pageAnswer('choice', 'A')).toEqual({ kind: 'choice', choice: 'A' });
  expect(pageAnswer('text', 'x')).toEqual({ kind: 'text', text: 'x' });
});

describe('watchOpen', () => {
  const view = (isOpen: boolean): { readonly isOpen: boolean } => ({ isOpen });
  const watch = (look: () => { readonly isOpen: boolean } | undefined, ms: number): ReturnType<typeof watchOpen> => watchOpen(() => Promise.resolve(look()), (seen: { readonly isOpen: boolean }) => seen.isOpen, { ms, blindMs: 40, everyMs: 5, signal: never });
  test('open to the end, or closed', async () => {
    expect(await watch(() => view(true), 60)).toMatchObject({ isOpen: true, isLost: false });
    let calls = 0;
    const closed = await watch(() => view(++calls < 4), 5_000);
    expect(closed).toMatchObject({ isOpen: false, isLost: false });
    expect(closed.heldMs).toBeLessThan(4_000);
  });
  test('a session that Herd does not show is not an open question', async () => {
    const lost = await watch(() => undefined, 5_000);
    expect(lost).toMatchObject({ isOpen: false, isLost: true });
    expect(lost.heldMs).toBeLessThan(4_000);
    let calls = 0;
    expect(await watch(() => (++calls % 2 === 0 ? view(true) : undefined), 100)).toMatchObject({ isOpen: true, isLost: false });
  });
});

test('ownerServices sees a service with the home of the owner, not one with a home of its own', async () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'real-run-')));
  mkdirSync(path.join(dir, 'mine'));
  const script = path.join(dir, 'herd-service.cjs');
  writeFileSync(script, 'setTimeout(() => {}, 20000);');
  writeFileSync(path.join(dir, 'mine', 'herd-service.cjs'), 'setTimeout(() => {}, 20000);');
  const { HERD_HOME: _own, ...env } = process.env;
  const started = [spawn(process.execPath, [script], { env }), spawn(process.execPath, [script], { env: { ...env, HERD_HOME: dir } }), spawn(process.execPath, [path.join(dir, 'mine', 'herd-service.cjs')], { env })];
  try {
    const [theirs, test, mine] = started.map(({ pid }) => pid ?? 0);
    const pids = await until(async () => {
      const found = (await ownerServices(path.join(dir, 'mine'))).map(({ pid }) => pid);
      return theirs !== undefined && found.includes(theirs) ? found : undefined;
    }, 10_000, never, 100);
    expect(pids).toContain(theirs);
    expect(pids).not.toContain(test);
    expect(pids).not.toContain(mine);
  } finally {
    for (const child of started) child.kill();
    rmSync(dir, { recursive: true, force: true });
  }
}, 20_000);
