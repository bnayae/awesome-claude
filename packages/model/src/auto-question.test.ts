import { describe, expect, test } from 'vitest';
import { parseDialogItems } from './auto-question.js';

const question = (over: object = {}): object => ({
  question: 'Which storage should the notes app use?',
  header: 'Storage',
  options: [{ label: 'JSON file (Recommended)', description: 'One file, no setup.' }, { label: 'SQLite' }],
  multiSelect: false,
  ...over,
});

describe('parseDialogItems', () => {
  test('reads the question, the options and multiSelect, and drops other fields', () => {
    expect(parseDialogItems({ questions: [question()] })).toEqual([
      {
        question: 'Which storage should the notes app use?',
        options: [{ label: 'JSON file (Recommended)', description: 'One file, no setup.' }, { label: 'SQLite' }],
        multiSelect: false,
      },
    ]);
  });

  test('keeps the order of several items', () => {
    const items = parseDialogItems({ questions: [question(), question({ question: 'Which parts?', multiSelect: true })] });
    expect(items?.map((item) => [item.question, item.multiSelect])).toEqual([['Which storage should the notes app use?', false], ['Which parts?', true]]);
  });

  test('a missing multiSelect is single choice, as in the tool itself', () => {
    expect(parseDialogItems({ questions: [question({ multiSelect: undefined })] })?.[0]?.multiSelect).toBe(false);
  });

  test.each([
    ['no object', 'text'],
    ['null', null],
    ['no questions', {}],
    ['questions not a list', { questions: 'Which?' }],
    ['no items', { questions: [] }],
    ['an item that is not an object', { questions: ['Which?'] }],
    ['a question that is not text', { questions: [question({ question: 1 })] }],
    ['a blank question', { questions: [question({ question: ' ' })] }],
    ['options not a list', { questions: [question({ options: 'a, b' })] }],
    ['no options', { questions: [question({ options: [] })] }],
    ['an option that is only text', { questions: [question({ options: ['a'] })] }],
    ['a blank label', { questions: [question({ options: [{ label: '' }] })] }],
    ['a description that is not text', { questions: [question({ options: [{ label: 'a', description: 1 }] })] }],
    ['a multiSelect that is not a boolean', { questions: [question({ multiSelect: 'yes' })] }],
    ['one bad item among good ones', { questions: [question(), question({ options: [] })] }],
  ])('%s gives null', (_name, input) => {
    expect(parseDialogItems(input)).toBeNull();
  });
});
