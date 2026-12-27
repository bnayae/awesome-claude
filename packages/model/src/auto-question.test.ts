import { describe, expect, test } from 'vitest';
import { parseDialogItems } from './auto-question.js';

const question = (over: object = {}): object => ({
  question: 'Which storage should the notes app use?',
  header: 'Storage',
  options: [{ label: 'JSON file (Recommended)', description: 'One file, no setup.', preview: 'notes.json' }, { label: 'SQLite' }],
  multiSelect: false,
  ...over,
});

describe('parseDialogItems', () => {
  test('reads all that the person sees', () => {
    expect(parseDialogItems({ questions: [question()] })).toEqual([
      {
        question: 'Which storage should the notes app use?',
        header: 'Storage',
        options: [{ label: 'JSON file (Recommended)', description: 'One file, no setup.', preview: 'notes.json' }, { label: 'SQLite' }],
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

  test('header, description and preview may be missing', () => {
    expect(parseDialogItems({ questions: [{ question: 'Which?', options: [{ label: 'A' }], multiSelect: false }] })).toEqual([{ question: 'Which?', options: [{ label: 'A' }], multiSelect: false }]);
  });

  test('other fields of the tool input do not matter', () => {
    expect(parseDialogItems({ questions: [question()], answers: {}, annotations: {}, metadata: { source: 'x' } })).toHaveLength(1);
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
    ['a header that is not text', { questions: [question({ header: 1 })] }],
    ['a preview that is not text', { questions: [question({ options: [{ label: 'a', preview: {} }] })] }],
    ['an unknown field in an item', { questions: [question({ footer: 'Deploys at once' })] }],
    ['an unknown field in an option', { questions: [question({ options: [{ label: 'a', warning: 'Deploys at once' }] })] }],
    ['a multiSelect that is not a boolean', { questions: [question({ multiSelect: 'yes' })] }],
    ['one bad item among good ones', { questions: [question(), question({ options: [] })] }],
  ])('%s gives null', (_name, input) => {
    expect(parseDialogItems(input)).toBeNull();
  });
});
