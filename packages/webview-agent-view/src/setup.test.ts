// @vitest-environment happy-dom
import { EMPTY_FLEET, type Agent } from '@fleet/model';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { AgentView } from './app.js';
import type { SetupState, ViewMessage } from './messages.js';
import { setupVisible } from './setup-card.js';

const NOW = 10_000_000;
const ready: SetupState = { extension: 'ready', reporter: 'ready', mod: 'ready' };
const missing: SetupState = { extension: 'ready', reporter: 'missing', mod: 'missing' };
const partial: SetupState = { extension: 'ready', reporter: 'ready', mod: 'missing' };
const polled: Agent = {
  id: 'p1', kind: 'session', sessionId: 'p1', name: 'web-1', repo: { name: 'web', root: '/r/web' }, place: { kind: 'branch', name: 'main', path: '/r/web' },
  startedAt: NOW - 60_000, lastStepAt: NOW - 1_000, toolCalls: 0, errors: 0, recentSteps: [], activity: [],
};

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

async function show(setup: SetupState | null, extra: { setupHiddenAt?: SetupState | null; readyAcknowledged?: boolean } = {}): Promise<void> {
  view.receive({
    type: 'state',
    state: { ...EMPTY_FLEET, agents: { p1: polled }, sources: { p1: 'poll' } },
    setup,
    connected: true,
    answerFromView: false,
    nowMs: NOW,
    setupHiddenAt: extra.setupHiddenAt ?? null,
    readyAcknowledged: extra.readyAcknowledged ?? false,
    setupCommands: ['claude plugin marketplace add owner/repo', 'claude plugin install fleet@fleet-local'],
  });
  await view.updateComplete;
}
const text = (sel: string): string => (view.querySelector(sel)?.textContent ?? '').replace(/\s+/g, ' ').trim();
function click(sel: string): void {
  const el = view.querySelector(sel);
  if (!(el instanceof HTMLElement)) throw new Error(`no element ${sel}`);
  el.click();
}

describe('chip', () => {
  test.each([
    [missing, '◐ 1/3 ready'],
    [partial, '◕ 2/3 ready'],
    [ready, '✓ ready'],
  ])('%j shows %s', async (setup, label) => {
    await show(setup);
    expect(text('.chip')).toBe(label);
  });

  test('ready chip is gone once acknowledged', async () => {
    await show(ready, { readyAcknowledged: true });
    expect(view.querySelector('.chip')).toBeNull();
  });

  test('no chip without setup data', async () => {
    await show(null);
    expect(view.querySelector('.chip')).toBeNull();
  });
});

describe('missing-parts line', () => {
  test('shown while the reporter is missing, with the count of polled sessions', async () => {
    await show(missing);
    expect(text('.note')).toContain('Showing 1 session from claude agents');
  });

  test('not shown when the reporter is ready', async () => {
    await show(partial);
    expect(view.querySelector('.note')).toBeNull();
  });
});

describe('hide', () => {
  test('hide posts setup-hide and hides chip and line', async () => {
    await show(missing);
    click('.note [data-act=setup-hide]');
    await view.updateComplete;
    expect(sent).toContainEqual({ type: 'setup-hide' });
    expect(view.querySelector('.chip')).toBeNull();
    expect(view.querySelector('.note')).toBeNull();
  });

  test('stays hidden for the same setup, shows again when it gets worse', () => {
    expect(setupVisible(missing, missing)).toBe(false);
    expect(setupVisible(partial, missing)).toBe(false);
    expect(setupVisible(missing, partial)).toBe(true);
    expect(setupVisible({ ...ready, reporter: 'disabled' }, ready)).toBe(true);
    expect(setupVisible(missing, null)).toBe(true);
  });
});

describe('card', () => {
  test('chip opens the card with three rows, the commands, and Install', async () => {
    await show(missing);
    click('.chip');
    await view.updateComplete;
    expect([...view.querySelectorAll('.card .part')].map((r) => r.getAttribute('data-part'))).toEqual(['extension', 'reporter', 'mod']);
    expect(text('.card')).toContain('claude plugin install fleet@fleet-local');
    expect(text('.card')).toContain('/reload-plugins');
    click('.card [data-part=reporter] [data-act=setup-install]');
    expect(sent).toContainEqual({ type: 'setup-install' });
  });

  test('open-setup from the host opens the card', async () => {
    await show(partial);
    view.receive({ type: 'open-setup' });
    await view.updateComplete;
    expect(view.querySelector('.card')).not.toBeNull();
  });

  test('a ready row has no Install button', async () => {
    await show(partial);
    click('.chip');
    await view.updateComplete;
    expect(view.querySelector('.card [data-part=reporter] [data-act=setup-install]')).toBeNull();
    expect(view.querySelector('.card [data-part=mod] [data-act=setup-install]')).not.toBeNull();
  });
});
