import { describe, expect, test } from 'vitest';
import { parseHostMessage } from './messages.js';

const stored = { grouping: 'repo', order: 'needs', filter: '', pinned: ['a'], expanded: [], collapsedRepos: [] };

describe('parseHostMessage ui', () => {
  test('old UI state with mode still loads, and the mode is dropped', () => {
    const msg = parseHostMessage({ type: 'ui', ui: { mode: 'agents', ...stored } });
    expect(msg).toMatchObject({ type: 'ui', ui: { grouping: 'repo', order: 'needs', pinned: ['a'] } });
    expect(msg?.type === 'ui' && 'mode' in msg.ui).toBe(false);
  });
  test('state without mode loads', () => {
    expect(parseHostMessage({ type: 'ui', ui: stored })).toMatchObject({ type: 'ui', ui: { grouping: 'repo' } });
  });
});
