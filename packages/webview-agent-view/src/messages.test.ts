import { describe, expect, test } from 'vitest';
import { parseHostMessage, parseViewMessage } from './messages.js';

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

describe('parseViewMessage page-request', () => {
  test('is no longer a message', () => {
    expect(parseViewMessage({ type: 'page-request', agentId: 's1' })).toBeNull();
  });
});

describe('Chrome profiles', () => {
  const chrome = { profiles: [{ dir: 'Default', name: 'Work', email: 'a@example.com' }, { dir: 'Profile 1', name: 'Personal' }], defaultProfile: 'Default' };
  const state = { type: 'state', state: { agents: {}, history: [], today: {}, sources: {}, pids: {}, turnEnded: {}, kinds: {} }, setup: null, connected: true, answerFromView: false, nowMs: 1 };

  test('state carries chrome when sent, and none from an older host', () => {
    expect(parseHostMessage({ ...state, chrome })).toMatchObject({ type: 'state', chrome });
    const old = parseHostMessage(state);
    expect(old?.type === 'state' && 'chrome' in old).toBe(false);
    const bad = parseHostMessage({ ...state, chrome: { profiles: 'x' } });
    expect(bad?.type === 'state' && 'chrome' in bad).toBe(false);
  });

  test('open-page needs an agent id; profile and remember are optional', () => {
    expect(parseViewMessage({ type: 'open-page', agentId: 's1' })).toEqual({ type: 'open-page', agentId: 's1' });
    expect(parseViewMessage({ type: 'open-page', agentId: 's1', profile: 'Default', remember: false })).toEqual({ type: 'open-page', agentId: 's1', profile: 'Default', remember: false });
    expect(parseViewMessage({ type: 'open-page' })).toBeNull();
    expect(parseViewMessage({ type: 'open-page', agentId: 's1', profile: 3 })).toBeNull();
  });

  test('set-chrome-profile takes a profile or null', () => {
    expect(parseViewMessage({ type: 'set-chrome-profile', profile: 'Default' })).toEqual({ type: 'set-chrome-profile', profile: 'Default' });
    expect(parseViewMessage({ type: 'set-chrome-profile', profile: null })).toEqual({ type: 'set-chrome-profile', profile: null });
    expect(parseViewMessage({ type: 'set-chrome-profile' })).toBeNull();
  });
});

describe('parseViewMessage open-monitor', () => {
  test('no where: the external browser; where integrated: the VS Code integrated browser; any other where is refused', () => {
    expect(parseViewMessage({ type: 'open-monitor', agentId: 's1' })).toEqual({ type: 'open-monitor', agentId: 's1' });
    expect(parseViewMessage({ type: 'open-monitor', agentId: 's1', where: 'integrated' })).toEqual({ type: 'open-monitor', agentId: 's1', where: 'integrated' });
    expect(parseViewMessage({ type: 'open-monitor', agentId: 's1', where: 'elsewhere' })).toBeNull();
    expect(parseViewMessage({ type: 'open-monitor' })).toBeNull();
  });
});

describe('parseViewMessage auto-hold', () => {
  test('needs a session and a wait', () => {
    expect(parseViewMessage({ type: 'auto-hold', sessionId: 's1', waitId: 'w1', more: 1 })).toEqual({ type: 'auto-hold', sessionId: 's1', waitId: 'w1' });
    expect(parseViewMessage({ type: 'auto-hold', sessionId: 's1' })).toBeNull();
    expect(parseViewMessage({ type: 'auto-hold', waitId: 'w1' })).toBeNull();
  });
});

describe('parseViewMessage of an answer', () => {
  test('auto-undo needs a session, an answer, and a text that can go to Claude', () => {
    const undo = { type: 'auto-undo', sessionId: 's1', answerId: 'a1', text: 'Stop.' };
    expect(parseViewMessage({ ...undo, more: 1 })).toEqual(undo);
    for (const bad of [{ sessionId: 1 }, { answerId: '' }, { text: ' ' }, { text: '/clear' }]) expect(parseViewMessage({ ...undo, ...bad })).toBeNull();
  });
  test('auto-close needs a session and an answer', () => {
    expect(parseViewMessage({ type: 'auto-close', sessionId: 's1', answerId: 'a1' })).toEqual({ type: 'auto-close', sessionId: 's1', answerId: 'a1' });
    expect(parseViewMessage({ type: 'auto-close', sessionId: 's1' })).toBeNull();
    expect(parseViewMessage({ type: 'auto-close', answerId: 'a1' })).toBeNull();
  });
});

describe('parseViewMessage of a level', () => {
  test('auto-sensitivity needs a session, an item and a known level, and takes no other key', () => {
    const message = { type: 'auto-sensitivity', sessionId: 's1', itemId: 'x1', sensitivity: 'balanced' };
    expect(parseViewMessage(message)).toEqual(message);
    for (const bad of [{ sessionId: '' }, { sessionId: 7 }, { itemId: '' }, { sensitivity: 'loose' }, { sensitivity: undefined }, { scope: 'user' }]) expect(parseViewMessage({ ...message, ...bad })).toBeNull();
  });
});

describe('parseViewMessage open-docs', () => {
  test('takes a known section only, and never an address', () => {
    expect(parseViewMessage({ type: 'open-docs', section: 'agents', url: 'https://evil.example' })).toEqual({ type: 'open-docs', section: 'agents' });
    for (const section of [undefined, 'nope', 'toString', 'https://evil.example', 3]) expect(parseViewMessage({ type: 'open-docs', section })).toBeNull();
  });
});
