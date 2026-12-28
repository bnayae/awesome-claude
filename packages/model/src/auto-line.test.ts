import { expect, test } from 'vitest';
import type { Agent, AutoWait } from './agent.js';
import { AUTO_WAIT_WORDS, autoLineLeft, autoLineStep, cardAutoWait, nextAutoLine, questionAutoWait, waitRingSvg, waitTooltip } from './auto-line.js';

const T = 1_800_000_000_000;
const wait: AutoWait = { id: 'w1', openedAt: T, endsAt: T + 90_000 };
const agent = (over: Partial<Agent> = {}): Agent => ({
  id: 's1', kind: 'session', sessionId: 's1', name: 'Notes', repo: { name: 'notes', root: '/r' }, place: { kind: 'branch', name: 'main', path: '/r' },
  startedAt: T, lastStepAt: T, toolCalls: 0, errors: 0, recentSteps: [], activity: [], ...over,
});
const spec = { kind: 'choice', question: 'Which storage?', options: ['One file', 'Many files'] } as const;

test('the words are exactly the ones the owner picked', () => {
  expect(AUTO_WAIT_WORDS).toEqual({ line: 'Automation may answer', hold: "I'll answer" });
});

test('questionAutoWait: the wait of a dialog, a decided chat question and a page question', () => {
  expect(questionAutoWait(agent({ question: 'Which color?', dialogQuestion: true, autoWait: wait }))).toEqual(wait);
  expect(questionAutoWait(agent({ question: 'Which color?', turnQuestion: { text: 'Which color?', endedAt: T, counted: true }, stoppedAt: T, autoWait: wait }))).toEqual(wait);
  expect(questionAutoWait(agent({ question: 'Which storage?', ask: { id: 'a', spec, openedAt: T }, autoWait: wait }))).toEqual(wait);
  expect(questionAutoWait(agent({ question: 'Which color?', dialogQuestion: true }))).toBeUndefined();
});

test('questionAutoWait: none for a chat question the agent has not read yet, also under a notification', () => {
  expect(questionAutoWait(agent({ stoppedAt: T, autoWait: wait }))).toBeUndefined();
  expect(questionAutoWait(agent({ question: 'Claude is waiting for your input', stoppedAt: T, autoWait: wait }))).toBeUndefined();
});

test('a permission prompt or a dialog over an open page question: the wait stays with the page question', () => {
  const ask = { id: 'a', spec, openedAt: T };
  const permission = agent({ question: 'Allow Bash: ls?', ask, autoWait: wait });
  expect(questionAutoWait(permission)).toBeUndefined();
  expect(cardAutoWait(permission, ask)).toEqual(wait);
  const dialog = agent({ question: 'Which color?', dialogQuestion: true, ask, autoWait: { ...wait, id: 'w2', openedAt: T + 5 } });
  expect(questionAutoWait(dialog)?.id).toBe('w2');
  expect(cardAutoWait(dialog, ask)).toBeUndefined();
  expect(cardAutoWait(agent({ question: 'Which color?', dialogQuestion: true, autoWait: wait }), null)).toEqual(wait);
  expect(cardAutoWait(null, null)).toBeUndefined();
});

test('a wait of a wrong shape is no wait', () => {
  const bad: unknown = JSON.parse('{"id":"w1","openedAt":1,"endsAt":"soon"}');
  const session = { ...agent({ question: 'Which color?', dialogQuestion: true }), autoWait: bad };
  expect(questionAutoWait(session)).toBeUndefined();
});

test('the ring empties to the end and never below', () => {
  const line = nextAutoLine(undefined, 'Q', wait, T + 30_000);
  expect(line).toEqual({ question: 'Q', waitId: 'w1', startsAt: T, endsAt: T + 90_000, over: false });
  if (line === undefined) throw new Error('no line');
  expect(autoLineLeft(line, T + 30_000)).toBeCloseTo(2 / 3);
  expect(autoLineLeft(line, T + 200_000)).toBe(0);
  expect(autoLineLeft(line, T - 5_000)).toBe(1);
});

test('four still steps, then empty', () => {
  const line = { startsAt: T, endsAt: T + 100 };
  expect([0, 24, 25, 50, 75, 99, 100, 500].map((ms) => autoLineStep(line, T + ms))).toEqual([4, 4, 3, 2, 1, 1, 0, 0]);
});

test.each([['shorter', 30_000], ['longer', 600_000]])('an end that moves to a %s time goes on from the drawn place', (_name, ms) => {
  const first = nextAutoLine(undefined, 'Q', wait, T);
  const now = T + 9_000;
  const moved = nextAutoLine(first, 'Q', { ...wait, endsAt: T + ms }, now);
  if (moved === undefined) throw new Error('no line');
  expect(autoLineLeft(moved, now)).toBeCloseTo(0.9);
  expect(moved.endsAt).toBe(T + ms);
  expect(autoLineLeft(moved, T + ms)).toBe(0);
});

test('the same wait gives the same line; a new wait starts its own', () => {
  const first = nextAutoLine(undefined, 'Q', wait, T);
  expect(nextAutoLine(first, 'Q', wait, T + 5_000)).toBe(first);
  expect(nextAutoLine(first, 'Q', { ...wait, id: 'w2', openedAt: T + 10, endsAt: T + 50 }, T + 10)).toMatchObject({ waitId: 'w2', startsAt: T + 10 });
});

test('a wait that ends leaves its line, over, until the card changes', () => {
  const first = nextAutoLine(undefined, 'Q', wait, T);
  const over = nextAutoLine(first, 'Q', undefined, T + 1);
  expect(over).toMatchObject({ waitId: 'w1', over: true });
  expect(nextAutoLine(over, 'Q', undefined, T + 2)).toBe(over);
  expect(nextAutoLine(over, 'Another', undefined, T + 3)).toBeUndefined();
  expect(nextAutoLine(over, undefined, undefined, T + 3)).toBeUndefined();
  expect(nextAutoLine(undefined, 'Q', undefined, T)).toBeUndefined();
});

test('the same wait back after a lost connection goes on from its place, also when its end moved before or meanwhile', () => {
  const first = nextAutoLine(undefined, 'Q', wait, T);
  const long = { ...wait, endsAt: T + 600_000 };
  const moved = nextAutoLine(first, 'Q', long, T + 45_000);
  const lost = nextAutoLine(moved, 'Q', undefined, T + 50_000);
  const back = nextAutoLine(lost, 'Q', long, T + 60_000);
  if (moved === undefined || back === undefined) throw new Error('no line');
  expect(back).toEqual(moved);
  expect(autoLineLeft(back, T + 60_000)).toBeCloseTo(0.5 * (540 / 555));
  // The end moved while the connection was gone: from the place that was drawn.
  const lostFirst = nextAutoLine(first, 'Q', undefined, T + 40_000);
  const backMoved = nextAutoLine(lostFirst, 'Q', long, T + 45_000);
  if (backMoved === undefined) throw new Error('no line');
  expect(backMoved.over).toBe(false);
  expect(autoLineLeft(backMoved, T + 45_000)).toBeCloseTo(0.5);
});

test('the tooltip counts whole seconds, and says nothing once the time is over', () => {
  expect(waitTooltip(T + 90_000, T + 30_500)).toBe('60 s left');
  expect(waitTooltip(T + 90_000, T + 89_999)).toBe('1 s left');
  expect(waitTooltip(T + 90_000, T + 90_000)).toBeUndefined();
  expect(waitTooltip(T + 90_000, T + 95_000)).toBeUndefined();
});

test('waitRingSvg: 14 px, a 2 px stroke, a quarter for each step, and no arc when empty', () => {
  const half = waitRingSvg(2, '45 s left');
  expect(half).toMatchObject({ width: 14, height: 14, alt: '45 s left' });
  expect(half.source).toContain('stroke-width="2"');
  expect(half.source).toContain('stroke-dasharray="50 100"');
  expect(waitRingSvg(0, 'x').source).not.toContain('dasharray');
});
