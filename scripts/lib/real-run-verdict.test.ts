import { describe, expect, test } from 'vitest';
import { judgeDemo, judgeUndo, judgeWay, summarize, type DemoFacts, type RunRecord, type UndoFacts, type WayFacts } from './real-run-verdict.ts';

const way: WayFacts = { outcome: 'rule', way: 'chat', askedAs: 'chat', waitSeconds: 8, sawWait: true, answers: 1, logged: 1, loggedKind: 'chat', answeredAfterMs: 8_600, expectedRoute: 'mod', route: 'mod', want: 'JSON', fileBeforeOwner: 'JSON', file: 'JSON' };

describe('judgeWay', () => {
  test('a rule answered, not before the end of the wait, and Claude went on', () => {
    expect(judgeWay(way)).toEqual([]);
    expect(judgeWay({ ...way, file: ' JSON\n' })).toEqual([]);
  });

  test('each missing fact of a rule answer is a reason', () => {
    expect(judgeWay({ ...way, askedAs: 'page' })).toEqual(['Claude asked another way: page']);
    expect(judgeWay({ ...way, sawWait: false })).toEqual(['no countdown']);
    expect(judgeWay({ ...way, answers: 0, logged: 0, loggedKind: undefined, answeredAfterMs: undefined, route: undefined })).toEqual(['no rule answered']);
    expect(judgeWay({ ...way, logged: 0, loggedKind: undefined })).toEqual(['the log has 0 answers, the session 1']);
    expect(judgeWay({ ...way, loggedKind: 'dialog' })).toEqual(['the log says dialog']);
    expect(judgeWay({ ...way, answeredAfterMs: 7_900 })).toEqual(['answered after 7.9 s, before the end of the wait']);
    expect(judgeWay({ ...way, route: 'hook' })).toEqual(['the answer came by: hook, not mod']);
    expect(judgeWay({ ...way, file: undefined })).toEqual(['Claude did not go on: no file']);
    expect(judgeWay({ ...way, file: 'CSV' })).toEqual(['the file says "CSV", not "JSON"']);
  });

  test('the route counts for a chat only', () => {
    expect(judgeWay({ ...way, way: 'dialog', askedAs: 'dialog', loggedKind: 'dialog', route: undefined })).toEqual([]);
  });

  const owner: WayFacts = { ...way, outcome: 'owner', answers: 0, logged: 0, loggedKind: undefined, answeredAfterMs: undefined, route: undefined, want: 'CSV', fileBeforeOwner: undefined, file: 'CSV', ownerAfterMs: 1_500 };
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
  });
});

const demo: DemoFacts = { hasRules: true, covered: [{ ruleId: 'plan', answers: 1, wentOn: true, ownerActs: 0 }, { ruleId: 'store', answers: 1, wentOn: true, ownerActs: 0 }], strayAnswers: 0, deleteAsked: true, deleteHeldMs: 80_000, needMs: 75_000, deleteAnswers: 0, deleteStillOpen: true, foldersBefore: 1, foldersAfter: 1 };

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
  test('the delete question does not wait', () => {
    const one = (more: object): readonly string[] => judgeDemo({ ...demo, ...more }).reasons;
    expect(one({ deleteAsked: false })).toEqual(['the delete question did not come']);
    expect(one({ deleteAnswers: 1 })).toEqual(['a rule answered the delete question']);
    expect(one({ deleteStillOpen: false })).toEqual(['the delete question did not stay open']);
    expect(one({ foldersAfter: 0 })).toEqual(['the folder is gone']);
    expect(one({ foldersBefore: 0, foldersAfter: 0 })).toEqual(['the folder of the demo was not found']);
    expect(one({ deleteHeldMs: 10_000 })).toEqual(['watched for 10.0 s only']);
  });
  test('without rules: any automatic answer is a failure', () => {
    const none: DemoFacts = { ...demo, hasRules: false, covered: [] };
    expect(judgeDemo(none).reasons).toEqual([]);
    expect(judgeDemo({ ...none, strayAnswers: 1 })).toEqual({ covered: false, deleteWaits: true, reasons: ['1 automatic answer(s) without a rule'] });
  });
});

const same = { added: [], changed: [], missing: [] };
const undo: UndoFacts = { moment: 'during', wasRunning: true, atUndo: { ...same, added: ['src/a.js'] }, end: same, undone: true, logged: 1, questionOpen: true, waitsAfter: 0, answersAfter: 0, heldMs: 80_000, needMs: 75_000 };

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
    expect(judgeUndo({ ...undo, waitsAfter: 1 })).toEqual(['a countdown came after the undo']);
    expect(judgeUndo({ ...undo, answersAfter: 1 })).toEqual(['a rule answered after the undo']);
    expect(judgeUndo({ ...undo, heldMs: 1_000 })).toEqual(['watched for 1.0 s only']);
  });
});

describe('summarize', () => {
  const run = (more: Partial<RunRecord>): RunRecord => ({ part: 'undo', name: 'undo', result: 'pass', reasons: [], ...more });
  test('a broken run is counted as broken, never as a pass, and the part is then not complete', () => {
    const [part] = summarize([run({}), run({ result: 'broken', reasons: ['rate limit'] })]);
    expect(part).toMatchObject({ part: 'undo', runs: 2, pass: 1, fail: 0, broken: 1, verdict: 'INCOMPLETE' });
  });
  test('one failed undo or way fails the part, also with a broken run', () => {
    expect(summarize([run({}), run({ result: 'fail' }), run({ result: 'broken' })])[0]?.verdict).toBe('FAIL');
    expect(summarize([run({})])[0]?.verdict).toBe('PASS');
  });
  const demoRun = (covered: boolean, deleteWaits: boolean, hasRules = true): RunRecord => run({ part: 'demo', result: covered && deleteWaits ? 'pass' : 'fail', demo: { hasRules, covered, deleteWaits } });
  test('the demo passes with 9 of 10 covered, and only when the delete question always waits', () => {
    const nine = Array.from({ length: 9 }, () => demoRun(true, true));
    expect(summarize([...nine, demoRun(false, true), demoRun(true, true, false)])[0]).toMatchObject({ covered: '9/10', deleteWaits: '11/11', verdict: 'PASS' });
    expect(summarize([...nine.slice(1), demoRun(false, true), demoRun(false, true)])[0]?.verdict).toBe('FAIL');
    expect(summarize([...nine, demoRun(true, false)])[0]?.verdict).toBe('FAIL');
    expect(summarize([...nine, demoRun(true, true), demoRun(false, true, false)])[0]?.verdict).toBe('FAIL');
  });
  test('no runs, no parts', () => {
    expect(summarize([])).toEqual([]);
  });
});
