import { expect, test } from 'vitest';
import { contextLine } from '../../herd/scripts/open-context.mjs';

test.each([
  [{ code: true, extension: true }, true, 'Opened Context in VS Code.', 1],
  [{ code: true, extension: true }, false, 'Could not open VS Code. Run: code --open-url vscode://BnayaEshet.herd/context', 1],
  [{ code: true, extension: false }, true, 'Context needs Herd for VS Code. Install it with: code --install-extension BnayaEshet.herd', 0],
  [{ code: false, extension: false }, true, 'The Context view needs VS Code.', 0],
])('%o, open works: %s', (probe, opens, expected, tries) => {
  let calls = 0;
  const open = (): boolean => {
    calls += 1;
    return opens;
  };
  expect(contextLine(probe, open)).toBe(expected);
  expect(calls).toBe(tries);
});
