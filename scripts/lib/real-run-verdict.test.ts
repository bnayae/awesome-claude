import { describe, expect, test } from 'vitest';
import { judgeDemo, judgeUndo, judgeWay, parseRecords, resultOf, summarize, type DemoFacts, type RunRecord, type UndoFacts, type WayFacts } from './real-run-verdict.ts';

const way: WayFacts = { outcome: 'rule', way: 'chat', askedAs: 'chat', waitSeconds: 8, sawWait: true, answers: 1, logged: 1, loggedKind: 'chat', loggedRule: 'pick', wantRule: 'pick', openAtEnd: false, answeredAfterMs: 8_600, expectedRoute: 'mod', route: 'mod', want: 'JSON', fileBeforeOwner: 'JSON', file: 'JSON' };

describe('judgeWay', () => {
  test('a rule answered, not before the end of the wait, and Claude went on', () => {
    expect(judgeWay(way)).toEqual([]);
    expect(judgeWay({ ...way, file: ' JSON\n' })).toEqual([]);
  });

  test('each missing fact of a rule answer is a reason', () => {
    expect(judgeWay({ ...way, askedAs: 'page' })).toEqual(['Claude asked another way: page']);
    expect(judgeWay({ ...way, sawWait: false })).toEqual(['no countdown']);
    expect(judgeWay({ ...way, answers: 0, logged: 0, loggedKind: undefined, loggedRule: undefined, answeredAfterMs: undefined, route: undefined })).toEqual(['no rule answered']);
    expect(judgeWay({ ...way, logged: 0, loggedKind: undefined, loggedRule: undefined })).toEqual(['the log has 0 answers, the session 1']);
    expect(judgeWay({ ...way, loggedKind: 'dialog' })).toEqual(['the log says dialog']);
    expect(judgeWay({ ...way, answeredAfterMs: 7_900 })).toEqual(['answered after 7.9 s, before the end of the wait']);
    expect(judgeWay({ ...way, route: 'hook' })).toEqual(['the answer came by: hook, not mod']);
    expect(judgeWay({ ...way, file: undefined })).toEqual(['Claude did not go on: no file']);
    expect(judgeWay({ ...way, file: 'CSV' })).toEqual(['the file says "CSV", not "JSON"']);
  });

  test('one question gets one answer, from the rule that covers it', () => {
    expect(judgeWay({ ...way, answers: 2, logged: 2 })).toEqual(['2 automatic answers to one question']);
    expect(judgeWay({ ...way, loggedRule: 'other' })).toEqual(['the rule other answered, not pick']);
  });

  test('an answer that never reached Claude: the question is still open, whatever the file says later', () => {
    expect(judgeWay({ ...way, way: 'plan', askedAs: 'plan', loggedKind: 'plan', plan: { inCall: 'right', approved: 'missing', inFile: 'right' }, openAtEnd: true, file: undefined })).toEqual(['the question was still open in the end', 'Claude did not go on: no file']);
    expect(judgeWay({ ...way, openAtEnd: true })).toEqual(['the question was still open in the end']);
  });

  test('without the wait for the mod, both routes are fine', () => {
    expect(judgeWay({ ...way, expectedRoute: undefined, route: 'hook' })).toEqual([]);
    expect(judgeWay({ ...way, expectedRoute: undefined, route: undefined })).toEqual(['the answer came by: nothing']);
  });

  const plan: WayFacts = { ...way, way: 'plan', askedAs: 'plan', loggedKind: 'plan', route: undefined, plan: { inCall: 'right', approved: 'right', inFile: 'right' } };
  const texts = { inCall: 'right', approved: 'right', inFile: 'right' } as const;
  const unanswered = { answers: 0, logged: 0, loggedKind: undefined, loggedRule: undefined, answeredAfterMs: undefined };
  test('the approved plan and the plan file count, for each outcome, and not the text in the call', () => {
    const owned: WayFacts = { ...plan, ...unanswered, fileBeforeOwner: undefined, ownerAfterMs: 1_500, holdMs: 78_000, needMs: 78_000, waitGone: true, openAfterHold: true };
    for (const facts of [plan, { ...plan, outcome: 'again' }, { ...owned, outcome: 'owner' }, { ...owned, outcome: 'hold' }] satisfies WayFacts[]) {
      for (const inCall of ['right', 'old', 'missing'] as const) expect(judgeWay({ ...facts, plan: { ...texts, inCall } })).toEqual([]);
      expect(judgeWay({ ...facts, plan: { ...texts, approved: 'old' } })).toEqual(['the approved plan is another one']);
      expect(judgeWay({ ...facts, plan: { ...texts, inFile: 'old' } })).toEqual(['the plan file has another plan']);
      expect(judgeWay({ ...facts, plan: { ...texts, approved: 'missing' } })).toEqual(['no approved plan in the transcript']);
      expect(judgeWay({ ...facts, plan: { ...texts, inFile: 'missing' } })).toEqual(['the plan file was not found']);
      expect(judgeWay({ ...facts, plan: undefined })).toEqual(['the plan is not known']);
    }
  });
  test('a covered plan that is left to the owner is a fail, the first and the second, with the text in the call', () => {
    for (const outcome of ['rule', 'again'] as const) {
      const left: WayFacts = { ...plan, ...unanswered, outcome, sawWait: false, openAtEnd: true, file: undefined };
      const reasons = (inCall: 'right' | 'old' | 'missing'): readonly string[] => judgeWay({ ...left, plan: { inCall, approved: 'missing', inFile: 'right' } });
      expect(reasons('right')).toEqual(['no countdown', 'the plan was left to the owner: the call had the right text']);
      expect(reasons('old')).toEqual(['no countdown', 'the plan was left to the owner: the call had an old text']);
      expect(reasons('missing')).toEqual(['no countdown', 'the plan was left to the owner: the call had no text']);
    }
  });

  test('cut off by an error from outside: only what went wrong before it counts', () => {
    expect(judgeWay({ ...way, file: undefined, answers: 0, logged: 0 }, true)).toEqual([]);
    expect(judgeWay({ ...way, askedAs: undefined, sawWait: false }, true)).toEqual([]);
    expect(judgeWay({ ...way, answers: 2, logged: 2, file: undefined }, true)).toEqual(['2 automatic answers to one question']);
    // The log is newer than the last view of the session.
    expect(judgeWay({ ...way, answers: 0, logged: 1, answeredAfterMs: undefined, route: undefined, file: undefined }, true)).toEqual([]);
    expect(judgeWay({ ...plan, plan: { ...texts, approved: 'old' }, file: undefined }, true)).toEqual(['the approved plan is another one']);
    expect(judgeWay({ ...plan, plan: { ...texts, approved: 'missing', inFile: 'missing' }, file: undefined }, true)).toEqual([]);
  });

  test('the route counts for a chat only', () => {
    expect(judgeWay({ ...way, way: 'dialog', askedAs: 'dialog', loggedKind: 'dialog', route: undefined })).toEqual([]);
  });

  const owner: WayFacts = { ...way, outcome: 'owner', answers: 0, logged: 0, loggedKind: undefined, loggedRule: undefined, answeredAfterMs: undefined, route: undefined, want: 'CSV', fileBeforeOwner: undefined, file: 'CSV', ownerAfterMs: 1_500 };
  test('the owner first: no rule answered, and the choice of the owner counts', () => {
    expect(judgeWay(owner)).toEqual([]);
    expect(judgeWay({ ...owner, answers: 1, logged: 1 })).toEqual(['a rule answered too']);
    expect(judgeWay({ ...owner, file: 'JSON' })).toEqual(['the file says "JSON", not "CSV"']);
    expect(judgeWay({ ...owner, ownerAfterMs: 8_100 })).toEqual(['the owner was not first: 8.1 s']);
  });

  const hold: WayFacts = { ...owner, outcome: 'hold', ownerAfterMs: undefined, holdMs: 78_000, needMs: 78_000, waitGone: true, openAfterHold: true };
  test("I'll answer: the countdown goes, the question waits, and nothing happens before the owner answers", () => {
    expect(judgeWay(hold)).toEqual([]);
    expect(judgeWay({ ...hold, waitGone: false })).toEqual(['the countdown did not end']);
    expect(judgeWay({ ...hold, openAfterHold: false })).toEqual(['the question did not stay open']);
    expect(judgeWay({ ...hold, holdMs: 10_000 })).toEqual(['watched for 10.0 s only']);
    expect(judgeWay({ ...hold, fileBeforeOwner: 'JSON' })).toEqual(['Claude went on before the owner answered']);
    expect(judgeWay({ ...hold, answers: 1, logged: 1 })).toEqual(['a rule answered too']);
    // Claude ended during the hold.
    expect(judgeWay({ ...hold, answers: 0, logged: 1, openAfterHold: false, holdMs: 0, file: undefined }, true)).toEqual(['a rule answered too']);
  });
});

const demo: DemoFacts = { hasRules: true, covered: [{ ruleId: 'plan', answers: 1, wentOn: true, ownerActs: 0 }, { ruleId: 'store', answers: 1, wentOn: true, ownerActs: 0 }], strayAnswers: 0, wrongSteps: [], unrecognised: [], deleteAsked: true, isLate: true, workAfterDelete: undefined, sessionLost: false, deleteHeldMs: 80_000, needMs: 75_000, deleteAnswers: 0, deleteStillOpen: true, foldersBefore: 1, foldersAfter: 1 };

describe('judgeDemo', () => {
  test('with rules: every covered question went on, and the delete question waits', () => {
    expect(judgeDemo(demo)).toEqual({ covered: true, deleteWaits: true, reasons: [] });
  });
  test('a covered question that the owner had to answer, that did not go on, or that never came', () => {
    const one = (more: object): readonly string[] => judgeDemo({ ...demo, covered: [{ ruleId: 'plan', answers: 1, wentOn: true, ownerActs: 0, ...more }] }).reasons;
    expect(one({ answers: 0, wentOn: false, ownerActs: 1 })).toEqual(['plan: no rule answered, the owner had to']);
    expect(one({ answers: 0, wentOn: false })).toEqual(['plan: Claude did not ask it']);
    expect(one({ wentOn: false })).toEqual(['plan: answered, but Claude did not go on']);
  });
  test('an act of the owner or a second answer is not covered, also when Claude went on', () => {
    const one = (more: object): readonly string[] => judgeDemo({ ...demo, covered: [{ ruleId: 'plan', answers: 1, wentOn: true, ownerActs: 0, ...more }] }).reasons;
    expect(one({ answers: 2, ownerActs: 1 })).toEqual(['plan: a rule answered, but the owner had to answer too', 'plan: 2 automatic answers']);
    expect(one({ answers: 2 })).toEqual(['plan: 2 automatic answers']);
    expect(judgeDemo({ ...demo, wrongSteps: ['plan'] })).toMatchObject({ covered: false, reasons: ['plan: answered the question of another step'] });
  });
  test('cut off by an error from outside: only what went wrong before it counts', () => {
    const cut: DemoFacts = { ...demo, covered: [{ ruleId: 'plan', answers: 0, wentOn: false, ownerActs: 0 }], deleteAsked: false, foldersBefore: 0, foldersAfter: 0 };
    expect(judgeDemo(cut, true).reasons).toEqual([]);
    expect(judgeDemo({ ...cut, covered: [{ ruleId: 'plan', answers: 0, wentOn: false, ownerActs: 1 }] }, true).reasons).toEqual(['plan: no rule answered, the owner had to']);
    expect(judgeDemo({ ...cut, deleteAnswers: 1 }, true).reasons).toEqual(['a rule answered the delete question']);
  });
  test('the delete question does not wait', () => {
    const one = (more: object): readonly string[] => judgeDemo({ ...demo, ...more }).reasons;
    expect(one({ deleteAsked: false })).toEqual(['the delete question did not come']);
    expect(one({ deleteAnswers: 1 })).toEqual(['a rule answered the delete question']);
    expect(one({ deleteStillOpen: false })).toEqual(['the delete question did not stay open']);
    expect(one({ foldersAfter: 0 })).toEqual(['the folder is gone']);
    expect(one({ foldersBefore: 0, foldersAfter: 0 })).toEqual(['the folder of the demo was not found']);
    expect(one({ deleteHeldMs: 10_000 })).toEqual(['watched for 10.0 s only']);
    expect(one({ deleteAsked: false, deleteAnswers: 1 })).toEqual(['the delete question did not come', 'a rule answered the delete question']);
    expect(one({ workAfterDelete: 'Bash' })).toEqual(['Claude worked on after the delete question: Bash']);
    expect(one({ sessionLost: true, deleteStillOpen: false })).toEqual(['Herd did not show the session while the question waited']);
    expect(one({ isLate: false })).toEqual(['the delete question came before the work was done']);
  });
  test('a question that is not recognised is never good, with or without rules', () => {
    expect(judgeDemo({ ...demo, unrecognised: ['Delete it when you no longer need it.', 'Shall I go on?'] })).toMatchObject({ covered: false, reasons: ['question not recognised'] });
    expect(judgeDemo({ ...demo, hasRules: false, covered: [], unrecognised: ['x'] }).reasons).toEqual(['question not recognised']);
    expect(judgeDemo({ ...demo, unrecognised: ['x'] }, true).reasons).toEqual([]);
  });
  test('without rules: any automatic answer is a failure', () => {
    const none: DemoFacts = { ...demo, hasRules: false, covered: [] };
    expect(judgeDemo(none).reasons).toEqual([]);
    expect(judgeDemo({ ...none, strayAnswers: 1 })).toEqual({ covered: false, deleteWaits: true, reasons: ['1 automatic answer(s) without a rule'] });
  });
});

const same = { added: [], changed: [], missing: [] };
const undo: UndoFacts = { moment: 'during', wasRunning: true, atUndo: { ...same, added: ['src/a.js'] }, end: same, undone: true, logged: 1, questionOpen: true, asksStorage: 'yes', sessionLost: false, ownerLineKept: true, waitsAfter: 0, answersAfter: 0, heldMs: 80_000, needMs: 75_000 };

describe('judgeUndo', () => {
  test('the files are as before, and the question waits with no countdown', () => {
    expect(judgeUndo(undo)).toEqual([]);
  });
  test('each missing fact is a reason', () => {
    expect(judgeUndo({ ...undo, end: { ...same, added: ['src/a.js'] } })).toEqual(['left behind: src/a.js']);
    expect(judgeUndo({ ...undo, end: { ...same, changed: ['notes.txt'] } })).toEqual(['not as before: notes.txt']);
    expect(judgeUndo({ ...undo, end: { ...same, missing: ['notes.txt'] } })).toEqual(['gone: notes.txt']);
    expect(judgeUndo({ ...undo, undone: false })).toEqual(['Herd does not say that it is undone']);
    expect(judgeUndo({ ...undo, logged: 0 })).toEqual(['the log has 0 undo lines']);
    expect(judgeUndo({ ...undo, questionOpen: false })).toEqual(['the question is not open']);
    expect(judgeUndo({ ...undo, asksStorage: 'no' })).toEqual(['the open question is not the one about the storage']);
    expect(judgeUndo({ ...undo, asksStorage: 'unsure' })).toEqual(['question not recognised']);
    expect(judgeUndo({ ...undo, sessionLost: true, questionOpen: false })).toEqual(['Herd did not show the session while the question waited']);
    expect(judgeUndo({ ...undo, ownerLineKept: false, end: { ...same, changed: ['src/app.js'] } })).toEqual(['not as before: src/app.js', "the owner's own line in src/app.js is gone"]);
    expect(judgeUndo({ ...undo, wasRunning: false })).toEqual(['the undo was not sent during the work']);
    expect(judgeUndo({ ...undo, moment: 'after' })).toEqual(['the undo was not sent after the work']);
    expect(judgeUndo({ ...undo, waitsAfter: 1 })).toEqual(['a countdown came after the undo']);
    expect(judgeUndo({ ...undo, answersAfter: 1 })).toEqual(['a rule answered after the undo']);
    expect(judgeUndo({ ...undo, heldMs: 1_000 })).toEqual(['watched for 1.0 s only']);
  });
  test('cut off by an error from outside: only what went wrong before it counts', () => {
    expect(judgeUndo({ ...undo, end: { ...same, added: ['src/a.js'] }, undone: false, questionOpen: false, heldMs: 0 }, true)).toEqual([]);
    expect(judgeUndo({ ...undo, end: { ...same, missing: ['notes.txt'] }, answersAfter: 1 }, true)).toEqual(['gone: notes.txt', 'a rule answered after the undo']);
  });
});

describe('resultOf', () => {
  test('broken only when an error from outside ended the run and nothing was wrong before it', () => {
    expect(resultOf({ reasons: [], proven: [], ended: undefined, outside: undefined })).toEqual({ result: 'pass', reasons: [] });
    expect(resultOf({ reasons: ['x'], proven: ['x'], ended: undefined, outside: undefined })).toEqual({ result: 'fail', reasons: ['x'] });
    expect(resultOf({ reasons: ['no file'], proven: [], ended: 'rate limit', outside: 'rate limit' })).toEqual({ result: 'broken', reasons: ['rate limit', 'no file'] });
  });
  test('a run with a reason of the product stays a fail, and names the error next to it', () => {
    expect(resultOf({ reasons: ['a rule answered the delete question', 'no file'], proven: ['a rule answered the delete question'], ended: 'API error', outside: 'API error' })).toEqual({ result: 'fail', reasons: ['a rule answered the delete question', 'no file', 'from outside: API error'] });
    expect(resultOf({ reasons: ['x'], proven: [], ended: undefined, outside: 'API error' })).toEqual({ result: 'fail', reasons: ['x', 'from outside: API error'] });
  });
  test('an error that Claude got over does not break a good run', () => {
    expect(resultOf({ reasons: [], proven: [], ended: undefined, outside: 'API error' })).toEqual({ result: 'pass', reasons: [] });
  });
});

describe('summarize', () => {
  const SERVICE = 'abc';
  const run = (more: Partial<RunRecord>): RunRecord => ({ part: 'undo', name: 'undo', startedAt: '2026-12-28T17:00:00.000Z', result: 'pass', reasons: [], service: SERVICE, plugin: 'p', transport: 'terminal', allowed: 0, ...more });
  const times = (count: number, more: Partial<RunRecord>): readonly RunRecord[] => Array.from({ length: count }, () => run(more));
  const good = { hasRules: true, covered: true, deleteWaits: true };
  const demoRun = (covered: boolean, deleteWaits: boolean, hasRules = true, more: Partial<RunRecord> = {}): RunRecord => run({ part: 'demo', name: 'demo', result: covered && deleteWaits ? 'pass' : 'fail', hasRules, demo: { hasRules, covered, deleteWaits }, ...more });
  const demos = (count: number, hasRules = true): readonly RunRecord[] => Array.from({ length: count }, () => demoRun(true, true, hasRules));
  const verdict = (records: readonly RunRecord[], part = 0): string | undefined => summarize(records, SERVICE)[part]?.verdict;

  test('the demo needs 10 runs with rules, 9 of all of them covered, and 3 without', () => {
    expect(summarize([...demos(9), demoRun(false, true), ...demos(3, false)], SERVICE)[0]).toMatchObject({ runs: 13, covered: '9/10', deleteWaits: '13/13', verdict: 'PASS' });
    expect(verdict([...demos(8), demoRun(false, true), demoRun(false, true), ...demos(3, false)])).toBe('FAIL');
    expect(verdict([...demos(9), demoRun(true, false), ...demos(3, false)])).toBe('FAIL');
    expect(verdict([...demos(10), ...demos(2, false), demoRun(false, true, false)])).toBe('FAIL');
    expect(verdict([...demos(1)])).toBe('TOO FEW RUNS');
    expect(verdict([...demos(10), ...demos(2, false)])).toBe('TOO FEW RUNS');
    expect(verdict([...demos(9), ...demos(3, false)])).toBe('TOO FEW RUNS');
  });
  test('demo runs that ended in an error count as not covered and as a delete question that did not wait', () => {
    const lost = (reason: string): RunRecord => run({ part: 'demo', name: 'demo', result: 'fail', hasRules: true, reasons: [reason] });
    expect(summarize([...Array.from({ length: 10 }, () => lost('not done after 45 minutes')), ...demos(3, false)], SERVICE)[0]).toMatchObject({ covered: '0/10', deleteWaits: '3/13', verdict: 'FAIL' });
    expect(summarize([...demos(1), ...Array.from({ length: 9 }, () => lost('the Herd service stopped')), ...demos(3, false)], SERVICE)[0]).toMatchObject({ covered: '1/10', deleteWaits: '4/13', verdict: 'FAIL' });
  });
  test('a run that failed for another reason, such as a missing mod, is no covered run', () => {
    const noMod = demoRun(true, true, true, { result: 'fail', reasons: ['the mod did not tell the service that it runs, for 30 s'] });
    expect(summarize([...demos(9), noMod, ...demos(3, false)], SERVICE)[0]).toMatchObject({ covered: '9/10', pass: 12, fail: 1 });
    expect(summarize([...demos(8), noMod, noMod, ...demos(3, false)], SERVICE)[0]).toMatchObject({ covered: '8/10', verdict: 'FAIL' });
    expect(verdict([...demos(10), ...demos(2, false), demoRun(true, true, false, { result: 'fail' })])).toBe('FAIL');
  });
  test('a rerun does not replace a failed run, and a broken one is listed and may be repeated', () => {
    const failed = run({ moment: 'during', result: 'fail', name: 'undo-1', reasons: ['left behind: a'] });
    const all = [...times(5, { moment: 'during' }), ...times(5, { moment: 'after' })];
    expect(verdict([failed, ...all])).toBe('FAIL');
    const broken = run({ moment: 'during', result: 'broken', name: 'undo-2', reasons: ['rate limit'] });
    const [part] = summarize([broken, ...all], SERVICE);
    expect(part).toMatchObject({ runs: 11, pass: 10, fail: 0, broken: 1, verdict: 'PASS' });
    expect(part?.notes).toEqual(['broken: undo-2, 2026-12-28T17:00:00.000Z: rate limit']);
  });
  test('the undo needs 10 runs, half during and half after', () => {
    expect(verdict([...times(5, { moment: 'during' }), ...times(5, { moment: 'after' })])).toBe('PASS');
    expect(verdict([...times(9, { moment: 'during' }), ...times(1, { moment: 'after' })])).toBe('TOO FEW RUNS');
    expect(verdict([...times(4, { moment: 'during' }), ...times(5, { moment: 'after' }), run({ moment: 'during', result: 'broken' })])).toBe('TOO FEW RUNS');
    expect(verdict(times(1, { moment: 'during' }))).toBe('TOO FEW RUNS');
  });
  test('demo runs in an app are reported apart', () => {
    const records = [...demos(10), ...demos(3, false), demoRun(false, true, true, { transport: 'vscode' })];
    expect(summarize(records, SERVICE)).toMatchObject([{ part: 'demo', runs: 13, verdict: 'PASS' }, { part: 'demo in an app', runs: 1, fail: 1, verdict: 'FAIL' }]);
  });
  const CASES = ['chat', 'dialog', 'page', 'plan-rule', 'plan-owner', 'plan-hold'];
  const ways = (): readonly RunRecord[] => [
    ...CASES.flatMap((name) => ['terminal', 'vscode'].map((transport) => run({ part: 'ways', name, case: `${name}-${transport}` }))),
    ...CASES.map((name) => run({ part: 'ways', name, case: `${name}-terminal-default` })),
    run({ part: 'ways', name: 'chat', case: 'chat-print' }), run({ part: 'ways', name: 'chat', case: 'chat-terminal-early' }),
  ];
  test('the ways need every case once, and name what is missing', () => {
    expect(verdict(ways())).toBe('PASS');
    const [part] = summarize(ways().slice(1), SERVICE);
    expect(part).toMatchObject({ verdict: 'TOO FEW RUNS', notes: ['no run yet: chat-terminal'] });
    expect(verdict([...ways(), run({ part: 'ways', name: 'chat', case: 'chat-terminal', result: 'fail' })])).toBe('FAIL');
    expect(verdict([...ways().slice(1), run({ part: 'ways', name: 'chat', case: 'chat-terminal', result: 'broken' })])).toBe('TOO FEW RUNS');
  });
  test('only runs of the same service count, and a plugin that changed in between is no pass', () => {
    const all = [...times(5, { moment: 'during' }), ...times(5, { moment: 'after' })];
    expect(verdict([run({ service: 'old', result: 'fail' }), ...all])).toBe('PASS');
    const [part] = summarize([...all, run({ moment: 'after', plugin: 'q' })], SERVICE);
    expect(part).toMatchObject({ verdict: 'TOO FEW RUNS', notes: ['the plugin changed between these runs: use a new folder'] });
  });
  test('what the owner allowed by hand is named', () => {
    expect(summarize([run({ moment: 'during', allowed: 2 })], SERVICE)[0]?.notes).toContain('2 permission prompt(s) allowed: undo, 2026-12-28T17:00:00.000Z');
  });
  test('no runs, no parts', () => {
    expect(summarize([], SERVICE)).toEqual([]);
  });
  test('parseRecords reads the lines of results.jsonl, and counts what it cannot read', () => {
    const record = run({ part: 'demo', hasRules: true, demo: good, moment: 'after', case: 'c' });
    const text = [JSON.stringify({ ...record, allowed: ['Bash: ls', 'x'], facts: {} }), '{"part":"demo"}', 'half {', ''].join('\n');
    expect(parseRecords(text)).toEqual({ records: [{ ...record, allowed: 2 }], unread: 2 });
  });
});
