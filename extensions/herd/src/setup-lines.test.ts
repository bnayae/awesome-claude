import { expect, test } from 'vitest';
import { commandLines } from './setup-lines.js';

test('Install with the old plugin present removes it first', () => {
  expect(commandLines('missing', 'bnayae/awesome-claude', true)).toEqual([
    'claude plugin uninstall fleet@fleet-local',
    'claude plugin marketplace remove fleet-local',
    'claude plugin marketplace add bnayae/awesome-claude',
    'claude plugin install herd@awesome-claude',
  ]);
});

test('Install without the old plugin is unchanged', () => {
  expect(commandLines('missing', 'bnayae/awesome-claude', false)).toEqual([
    'claude plugin marketplace add bnayae/awesome-claude',
    'claude plugin install herd@awesome-claude',
  ]);
});
