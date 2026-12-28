import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { pageAnswer, questionsOf, sleep, stopFamily, until } from './real-run-drive.ts';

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
    expect(await stopFamily([parent.pid ?? 0])).toEqual([]);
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
