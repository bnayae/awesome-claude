// @vitest-environment happy-dom
import { EMPTY_HERD, type Agent, type BadgeStats } from '@herd/model';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { AgentView } from './app.js';
import type { Extras, ViewMessage } from './messages.js';

const NOW = 10_000_000;
const a1: Agent = {
  id: 'a1', kind: 'session', sessionId: 'a1', name: 'Fix login', repo: { name: 'api', root: '/r/api' }, place: { kind: 'branch', name: 'main', path: '/r/api' },
  startedAt: NOW - 60_000, lastStepAt: NOW - 1_000, toolCalls: 1, errors: 0, recentSteps: [], activity: [],
};
const badge: BadgeStats = { shipped: 12, successPercent: 92, streak: 4, fastestMs: 72_000, agentMs: 5_400_000 };
const none: Extras = { actions: {}, openers: {}, avatars: {}, stats: [] };
// Streak and Fastest come from Herd's own badge-stat providers (spec 8), as the host sends them.
const builtinStats = [{ id: 'herd.streak', label: 'Streak', value: '🔥 4 days' }, { id: 'herd.fastest', label: 'Fastest', value: '⚡ 1m' }];

let view: AgentView;
let sent: ViewMessage[];
beforeEach(() => {
  sent = [];
  view = new AgentView();
  view.post = (m) => { sent.push(m); };
  document.body.append(view);
});
afterEach(() => {
  view.remove();
});

async function show(b: BadgeStats | null, extras: Extras = { ...none, stats: builtinStats }, expanded: string[] = []): Promise<void> {
  view.receive({ type: 'state', state: { ...EMPTY_HERD, agents: { a1 } }, setup: null, connected: true, answerFromView: false, nowMs: NOW, setupHiddenAt: null, readyAcknowledged: false, setupCommands: [], legacyCommands: [], quietAfterMs: 25_000, badge: b, extras });
  view.receive({ type: 'ui', ui: { grouping: 'flat', order: 'needs', filter: '', pinned: [], expanded, collapsedRepos: [] } });
  await view.updateComplete;
}
const text = (sel: string): string => (view.querySelector(sel)?.textContent ?? '').replace(/\s+/g, ' ').trim();
function click(sel: string): void {
  const el = view.querySelector(sel);
  if (!(el instanceof HTMLElement)) throw new Error(`no element ${sel}`);
  el.click();
}

describe('badge card', () => {
  test('click the badge: the six fields, no tokens row without tokens', async () => {
    await show(badge);
    click('.badge');
    await view.updateComplete;
    const labels = [...view.querySelectorAll('.card-stats .k')].map((k) => k.textContent);
    expect(labels).toEqual(['Shipped', 'Success', 'Streak', 'Fastest', 'Agent time']);
    expect(text('.card-stats')).toContain('12');
    expect(text('.card-stats')).toContain('92%');
    expect(text('.card-stats')).toContain('🔥 4 days');
    expect(text('.card-stats')).toContain('⚡ 1m');
    expect(text('.card-stats')).toContain('1h 30m');
  });

  test('agent time is whole minutes, never seconds', async () => {
    await show({ ...badge, agentMs: 312_000 });
    click('.badge');
    await view.updateComplete;
    expect(text('.card-stats')).toContain('5m');
    expect(text('.card-stats')).not.toMatch(/\d+s\b/);
  });

  test('tokens show when known', async () => {
    await show({ ...badge, tokens: 418_000 });
    click('.badge');
    await view.updateComplete;
    expect(text('.card-stats')).toContain('Tokens');
  });

  test('copy posts the exact Markdown', async () => {
    await show(badge);
    click('.badge');
    await view.updateComplete;
    click('[data-act=copy-badge]');
    expect(sent).toContainEqual({ type: 'copy', text: '![agents](https://img.shields.io/badge/agents-12%20shipped%20%C2%B7%2092%25-4cc283)' });
  });

  test('add-on stat rows show', async () => {
    await show({ ...badge, tokens: 5 }, { ...none, stats: [...builtinStats, { id: 'x.coffee', label: 'Coffee', value: '3 cups' }] });
    click('.badge');
    await view.updateComplete;
    // Spec 6.5 order: Shipped, Success, Streak, Fastest, Agent time, Tokens; add-on rows after.
    expect([...view.querySelectorAll('.card-stats .k')].map((k) => k.textContent)).toEqual(['Shipped', 'Success', 'Streak', 'Fastest', 'Agent time', 'Tokens', 'Coffee']);
    expect(text('.card-stats')).toContain('3 cups');
  });

  test('Escape closes the card', async () => {
    await show(badge);
    click('.badge');
    await view.updateComplete;
    view.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await view.updateComplete;
    expect(view.querySelector('.card-stats')).toBeNull();
  });
});

describe('add-on extras in the view', () => {
  test('an action button posts action; danger is red', async () => {
    await show(badge, { ...none, actions: { a1: [{ id: 'x.copy', label: 'Copy id', danger: false }, { id: 'herd.stop', label: 'Stop', danger: true }] } }, ['a1']);
    click('.rib[data-id="a1"] [data-act=menu]');
    await view.updateComplete;
    expect(view.querySelector('[data-action="herd.stop"]')?.classList.contains('dng')).toBe(true);
    click('[data-action="x.copy"]');
    expect(sent).toContainEqual({ type: 'action', agentId: 'a1', actionId: 'x.copy' });
  });

  test('"Open in X" posts open-with', async () => {
    await show(badge, { ...none, openers: { a1: [{ id: 'x.finder', label: 'Finder' }] } }, ['a1']);
    click('.rib[data-id="a1"] [data-act=menu]');
    await view.updateComplete;
    expect(text('[data-mi="opener:x.finder"]')).toBe('Open in Finder');
    click('[data-mi="opener:x.finder"]');
    expect(sent).toContainEqual({ type: 'open-with', agentId: 'a1', openerId: 'x.finder' });
  });

  test('an avatar from an add-on replaces the built-in one', async () => {
    await show(badge, { ...none, avatars: { a1: '🦊' } });
    expect(text('.rib[data-id="a1"] .av')).toBe('🦊');
  });
});

describe('built-in actions through the registry (follow-up)', () => {
  const actions = { a1: [
    { id: 'x.copy', label: 'Copy id', danger: false },
    { id: 'herd.stop', label: 'Stop', danger: true },
    { id: 'herd.openChat', label: 'Open chat', danger: false },
    { id: 'herd.pin', label: 'Pin', danger: false },
  ] };

  test('Pin and Open chat are on the line; the menu lists Stop first, then add-ons', async () => {
    await show(badge, { ...none, actions }, ['a1']);
    click('.rib[data-id="a1"] [data-act=menu]');
    await view.updateComplete;
    expect([...view.querySelectorAll('.rib[data-id="a1"] .menu [data-action]')].map((b) => b.getAttribute('data-action'))).toEqual(['herd.stop', 'x.copy']);
    expect(view.querySelector('.rib[data-id="a1"] .menu [data-mi=chat]')).not.toBeNull();
    expect(view.querySelector('.rib[data-id="a1"] [data-act=pin]')).not.toBeNull();
  });

  test('Pin says Unpin on hover when pinned', async () => {
    view.receive({ type: 'state', state: { ...EMPTY_HERD, agents: { a1 } }, setup: null, connected: true, answerFromView: false, nowMs: NOW, setupHiddenAt: null, readyAcknowledged: false, setupCommands: [], legacyCommands: [], quietAfterMs: 25_000, badge, extras: { ...none, actions } });
    view.receive({ type: 'ui', ui: { grouping: 'flat', order: 'needs', filter: '', pinned: ['a1'], expanded: [], collapsedRepos: [] } });
    await view.updateComplete;
    expect(view.querySelector('[data-act=pin]')?.getAttribute('title')).toBe('Unpin (p)');
  });

  test('toggle-pin from the host toggles the pin and stores it', async () => {
    await show(badge, { ...none, actions }, ['a1']);
    view.receive({ type: 'toggle-pin', id: 'a1' });
    await view.updateComplete;
    expect(sent.at(-1)).toMatchObject({ type: 'ui', ui: { pinned: ['a1'] } });
    expect(view.querySelector('.rib[data-id="a1"] .pinm')).not.toBeNull();
  });
});
