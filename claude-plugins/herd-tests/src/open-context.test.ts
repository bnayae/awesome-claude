import { expect, test } from 'vitest';
import { contextLine, probe, type Found, type Run } from '../../herd/scripts/open-context.mjs';

const OPENED = 'Opened Context in VS Code.';
const NOT_OPENED = 'Could not open VS Code. Run: code --open-url vscode://BnayaEshet.herd/context';
const INSTALL = 'Context needs Herd for VS Code. Install it with: code --install-extension BnayaEshet.herd';
const NO_VSCODE = 'The Context view needs VS Code.';

const cases: [{ code: Found; extension: Found }, boolean, string, number][] = [
  [{ code: 'yes', extension: 'yes' }, true, OPENED, 1],
  [{ code: 'yes', extension: 'yes' }, false, NOT_OPENED, 1],
  [{ code: 'yes', extension: 'no' }, true, INSTALL, 0],
  [{ code: 'no', extension: 'unknown' }, true, NO_VSCODE, 0],
  // No answer is not "not installed": it tries the open and says what happened.
  [{ code: 'yes', extension: 'unknown' }, true, OPENED, 1],
  [{ code: 'yes', extension: 'unknown' }, false, NOT_OPENED, 1],
  [{ code: 'unknown', extension: 'unknown' }, true, OPENED, 1],
  [{ code: 'unknown', extension: 'unknown' }, false, NOT_OPENED, 1],
];

test.each(cases)('%o, open works: %s', (found, opens, expected, tries) => {
  let calls = 0;
  const open = (): boolean => {
    calls += 1;
    return opens;
  };
  expect(contextLine(found, open)).toBe(expected);
  expect(calls).toBe(tries);
});

const OK: Run = { ok: true, missing: false, stdout: '' };
/** `code` was still running at the limit, or failed. */
const NO_ANSWER: Run = { ok: false, missing: false, stdout: '' };
const MISSING: Run = { ok: false, missing: true, stdout: '' };
const WITH_HERD = '[{"identifier":{"id":"ms-python.python"}},{"identifier":{"id":"bnayaeshet.herd","uuid":"u"},"version":"1.9.0"}]';
const WITHOUT_HERD = '[{"identifier":{"id":"ms-python.python"}}]';

/** Runs the probe with a stubbed `code`; `asked` is every argument list it got. */
function probed(answer: (arg: string) => Run, registry: string): { found: { code: Found; extension: Found }; asked: string[] } {
  const asked: string[] = [];
  const found = probe(
    (args) => {
      asked.push(args.join(' '));
      return answer(args[0] ?? '');
    },
    () => registry,
  );
  return { found, asked };
}

// A busy machine: `code --list-extensions` outlasted the 3 s limit, and /herd:context told the
// owner to install an extension that was there (Claude Desktop, 2026-12-23).
test('a listing with no answer in time is unknown, not missing', () => {
  const { found } = probed((arg) => (arg === '--list-extensions' ? NO_ANSWER : OK), '');
  expect(found).toEqual({ code: 'yes', extension: 'unknown' });
});

test("Herd in VS Code's extensions registry is found without the slow listing", () => {
  const { found, asked } = probed((arg) => (arg === '--list-extensions' ? NO_ANSWER : OK), WITH_HERD);
  expect(found).toEqual({ code: 'yes', extension: 'yes' });
  expect(asked).toEqual(['--version']);
});

test('a registry without Herd is not proof: the listing decides', () => {
  const listed = probed((arg) => (arg === '--list-extensions' ? { ...OK, stdout: 'ms-python.python\nBnayaEshet.herd\n' } : OK), WITHOUT_HERD);
  expect(listed.found).toEqual({ code: 'yes', extension: 'yes' });
  const absent = probed((arg) => (arg === '--list-extensions' ? { ...OK, stdout: 'someone-else.herd\n' } : OK), WITHOUT_HERD);
  expect(absent.found).toEqual({ code: 'yes', extension: 'no' });
});

test('no `code` command means no VS Code, and nothing else is asked', () => {
  const { found, asked } = probed(() => MISSING, WITH_HERD);
  expect(found).toEqual({ code: 'no', extension: 'unknown' });
  expect(asked).toEqual(['--version']);
});

test('`code --version` with no answer in time is unknown, and the registry can still find Herd', () => {
  expect(probed(() => NO_ANSWER, WITH_HERD).found).toEqual({ code: 'unknown', extension: 'yes' });
  const { found, asked } = probed(() => NO_ANSWER, WITHOUT_HERD);
  expect(found).toEqual({ code: 'unknown', extension: 'unknown' });
  expect(asked).toEqual(['--version']);
});
