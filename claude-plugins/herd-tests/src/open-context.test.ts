import { expect, test } from 'vitest';
import { contextLine } from '../../herd/scripts/open-context.mjs';

test.each([
  [{ code: true, extension: true }, { open: true, line: 'Opened Context in VS Code.' }],
  [{ code: true, extension: false }, { open: false, line: 'Context needs Herd for VS Code. Install it with: code --install-extension BnayaEshet.herd' }],
  [{ code: false, extension: false }, { open: false, line: 'The Context view needs VS Code.' }],
])('%o', (probe, expected) => {
  expect(contextLine(probe)).toEqual(expected);
});
