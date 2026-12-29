// @vitest-environment happy-dom
import type { Unit, Usage } from '@herd/context-model';
import { DOCS_WORDS, HERD_DOCS } from '@herd/model';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { CatalogView } from './app.js';
import type { FromWebview, ToWebview } from './messages.js';
import { STYLES } from './styles.js';

function unit(over: Partial<Unit> & Pick<Unit, 'id' | 'kind' | 'name'>): Unit {
  return { description: '', installed: true, segments: { user: 'on', project: 'unset', local: 'unset' }, effective: true, switchable: 'yes', usageKey: `${over.kind}:${over.name}`, favorite: false, ...over };
}
const caveman = unit({ id: 'plugin:caveman@mk', kind: 'plugin', name: 'caveman', marketplace: 'mk', description: 'Short answers', cost: 1200, installCount: 900, addedAt: '2026-11-01T00:00:00Z' });
const review = unit({ id: 'skill:caveman@mk/caveman-review', kind: 'skill', name: 'caveman-review', plugin: 'caveman', marketplace: 'mk', switchable: 'plugin-only', cost: 60, usageKey: 'skill:caveman:caveman-review' });
const own = unit({ id: 'skill:own/user/pr', kind: 'skill', name: 'pr', description: 'Write a PR body', segments: { user: 'off', project: 'on', local: 'unset' }, effective: true });
const github = unit({ id: 'mcp:own/project/github', kind: 'mcp', name: 'github', segments: { project: 'on' }, switchable: 'read-only', readOnlyReason: 'switch it in Claude Code with /mcp (M5)' });
const managed = unit({ id: 'plugin:corp@mk', kind: 'plugin', name: 'corp', marketplace: 'mk', switchable: 'read-only', readOnlyReason: 'managed by your organization' });
const codeReview = unit({ id: 'plugin:code-review@official', kind: 'plugin', name: 'code-review', marketplace: 'official', description: 'Reviews code', installed: false, segments: {}, effective: null });
const UNITS = [caveman, review, own, github, managed, codeReview];

const dataMsg = (over: Partial<Extract<ToWebview, { type: 'data' }>> = {}): ToWebview => ({ type: 'data', units: UNITS, usage: null, repos: ['/r/api'], repo: '/r/api', notes: [], refreshedAt: 0, scopeErrors: {}, undo: {}, userFile: '~/.claude/settings.json', ...over });

let view: CatalogView;
let sent: FromWebview[];
beforeEach(() => {
  sent = [];
  view = new CatalogView();
  view.post = (m) => { sent.push(m); };
  document.body.append(view);
});
afterEach(() => {
  view.remove();
  vi.useRealTimers();
});

async function show(...messages: unknown[]): Promise<void> {
  for (const m of messages) view.receive(m);
  await view.updateComplete;
}
const q = (sel: string): Element | null => view.querySelector(sel);
const qa = (sel: string): Element[] => [...view.querySelectorAll(sel)];
function el(sel: string): HTMLElement {
  const found = q(sel);
  if (!(found instanceof HTMLElement)) throw new Error(`no element ${sel}`);
  return found;
}
const text = (sel: string): string => (q(sel)?.textContent ?? '').replace(/\s+/g, ' ').trim();
const names = (): string[] => qa('.row .name').map((n) => n.textContent.trim());
async function type(line: string): Promise<void> {
  const input = el('input.q');
  if (!(input instanceof HTMLInputElement)) throw new Error('no input');
  input.value = line;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await view.updateComplete;
}
async function click(sel: string): Promise<void> {
  el(sel).click();
  await view.updateComplete;
}
const lastUi = (): Extract<FromWebview, { type: 'ui' }> | undefined => sent.filter((m): m is Extract<FromWebview, { type: 'ui' }> => m.type === 'ui').at(-1);

describe('catalog view', () => {
  test('the Docs link is in the header from the start and names its section, not an address', async () => {
    await view.updateComplete;
    const link = el('.head > [data-act=docs]');
    expect([link.textContent, link.getAttribute('aria-label'), link.title]).toEqual([DOCS_WORDS.label, DOCS_WORDS.name, DOCS_WORDS.name]);
    expect(document.activeElement).toBe(document.body);
    await show(dataMsg());
    expect(sent).toEqual([]);
    await click('.head > [data-act=docs]');
    expect(sent).toEqual([{ type: 'open-docs', section: 'context' }]);
    expect(HERD_DOCS.context).toMatch(/\/extensions\/herd\/README\.md#context$/);
  });

  test('posts ready is main.ts job; shows installed units A-Z by default', async () => {
    await show(dataMsg());
    expect(names()).toEqual(['caveman', 'caveman-review', 'corp', 'github', 'pr']);
    expect(text('.sortb')).toBe('⇅ A–Z ▾');
  });

  test('typing filters rows live', async () => {
    await show(dataMsg());
    const before = qa('.row').length;
    await type('c');
    const after = qa('.row').length;
    expect(after).toBeLessThan(before);
    await type('caveman-r');
    expect(names()).toEqual(['caveman-review']);
  });

  test('typing posts ui once, 150 ms after the last keystroke', async () => {
    vi.useFakeTimers();
    await show(dataMsg());
    await type('c');
    await type('ca');
    vi.advanceTimersByTime(149);
    expect(lastUi()).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(sent.filter((m) => m.type === 'ui')).toHaveLength(1);
    expect(lastUi()?.ui.line).toBe('ca');
  });

  test('clicking a chip updates the line text', async () => {
    await show(dataMsg());
    await click('[data-chip="kind:skill"]');
    expect(el('input.q')).toHaveProperty('value', 'type:skill');
    expect(names()).toEqual(['caveman-review', 'pr']);
    expect(lastUi()?.ui.line).toBe('type:skill');
    await click('[data-chip="state:not-installed"]');
    expect(lastUi()?.ui.line).toBe('type:skill is:active,inactive,not-installed');
  });

  test('chips show the default states as on and live counts', async () => {
    await show(dataMsg());
    expect(el('[data-chip="state:active"]').classList.contains('on')).toBe(true);
    expect(el('[data-chip="state:not-installed"]').classList.contains('on')).toBe(false);
    expect(el('[data-chip="state:not-installed"]').textContent).toContain('1');
    expect(el('[data-chip="kind:all"]').classList.contains('on')).toBe(true);
  });

  test('plugin picker filters type-ahead and writes plugin: into the line', async () => {
    await show(dataMsg());
    await click('[data-picker="plugin"]');
    const input = el('.picker input');
    if (!(input instanceof HTMLInputElement)) throw new Error('no input');
    input.value = 'cave';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await view.updateComplete;
    expect(qa('.picker .opt').map((o) => o.textContent.trim())).toEqual(['caveman']);
    await click('.picker .opt');
    expect(lastUi()?.ui.line).toBe('plugin:caveman');
    expect(names()).toEqual(['caveman', 'caveman-review']);
  });

  test('favorites header folds and posts ui', async () => {
    const fav = { ...own, favorite: true };
    await show(dataMsg({ units: [caveman, fav] }));
    expect(text('.favh')).toBe('▾ ★ Favorites (1)');
    expect(qa('.shelf .row')).toHaveLength(1);
    await click('.favh');
    expect(text('.favh')).toBe('▸ ★ Favorites (1)');
    expect(qa('.shelf .row')).toHaveLength(0);
    expect(lastUi()?.ui.favoritesOpen).toBe(false);
  });

  test('sort menu lists labels, notes missing usage, and posts the choice', async () => {
    await show(dataMsg());
    await click('.sortb');
    expect(qa('.sortmenu .opt').map((o) => o.getAttribute('data-sort'))).toEqual(['best', 'az', 'popularity', 'most-used', 'cost', 'least-used', 'recent']);
    expect(text('.sortmenu [data-sort="most-used"]')).toBe('Most used needs Herd or an import');
    expect(text('.sortmenu [data-sort="least-used"]')).toBe('Least used needs Herd or an import');
    expect(text('.sortmenu [data-sort="recent"]')).toBe('Recently added or updated');
    await click('.sortmenu [data-sort="cost"]');
    expect(lastUi()?.ui.sort).toBe('cost');
    expect(text('.sortb')).toBe('⇅ Context cost ▾');
    expect(q('.sortmenu')).toBeNull();
  });

  test('Least used with partial usage shows the partial note', async () => {
    const counts = { 'skill:pr': 7 };
    await show(dataMsg({ usage: { counts, partial: true } }));
    view.receive({ type: 'ui', ui: { line: '', sort: 'least-used', favoritesOpen: true, expanded: null } });
    await view.updateComplete;
    expect(text('.partialnote')).toBe('Partial usage: some calls may be missing');
    view.receive({ type: 'ui', ui: { line: '', sort: 'most-used', favoritesOpen: true, expanded: null } });
    await view.updateComplete;
    expect(q('.partialnote')).toBeNull();
    view.receive(dataMsg({ usage: { counts, partial: false } }));
    view.receive({ type: 'ui', ui: { line: '', sort: 'least-used', favoritesOpen: true, expanded: null } });
    await view.updateComplete;
    expect(q('.partialnote')).toBeNull();
  });

  test('metric shows in amber per sort', async () => {
    const usage: Usage = { counts: { 'skill:pr': 7, 'plugin:caveman': 2 }, partial: false };
    await show(dataMsg({ usage }));
    const metricOf = (name: string): string => {
      const row = qa('.row').find((r) => r.querySelector('.name')?.textContent.trim() === name);
      return (row?.querySelector('.metric')?.textContent ?? '').trim();
    };
    view.receive({ type: 'ui', ui: { line: '', sort: 'cost', favoritesOpen: true, expanded: null } });
    await view.updateComplete;
    expect(metricOf('caveman')).toBe('~1.2k tok');
    view.receive({ type: 'ui', ui: { line: '', sort: 'most-used', favoritesOpen: true, expanded: null } });
    await view.updateComplete;
    expect(metricOf('pr')).toBe('7 calls');
    view.receive({ type: 'ui', ui: { line: '', sort: 'popularity', favoritesOpen: true, expanded: null } });
    await view.updateComplete;
    expect(metricOf('caveman')).toBe('900 installs');
    expect(STYLES).toMatch(/\.metric\s*\{[^}]*color:\s*#e2b86f/);
  });

  test('row shows kind tag, via text and cost', async () => {
    await show(dataMsg());
    const row = qa('.row').find((r) => r.querySelector('.name')?.textContent.trim() === 'caveman-review');
    expect(row?.querySelector('.kind')?.textContent).toBe('skill');
    expect(row?.querySelector('.via')?.textContent).toBe('in caveman');
    expect(row?.querySelector('.cost')?.textContent).toBe('~60 tok');
    const mine = qa('.row').find((r) => r.querySelector('.name')?.textContent.trim() === 'pr');
    expect(mine?.querySelector('.via')?.textContent).toBe('your skill');
    expect(mine?.querySelector('.cost')?.textContent).toBe('—');
  });

  const ownAgent = unit({ id: 'agent:own/user/rev', kind: 'agent', name: 'rev', segments: { user: 'unset', project: 'unset', local: 'unset' }, effective: true });
  const tipOf = (target: string): string => el(`.smenu .mi[data-target="${target}"] .info`).getAttribute('data-tip') ?? '';
  const itemLabels = (): string[] => qa('.smenu .mi .lb').map((x) => x.textContent.trim());

  test('scope buttons show an icon for on and off, and none for not set', async () => {
    await show(dataMsg({ units: [unit({ id: 'plugin:a@m', kind: 'plugin', name: 'a', segments: { user: 'on', project: 'off', local: 'unset' } })] }));
    expect(qa('.row .st button').map((b) => b.textContent.trim())).toEqual(['U ✓ ▾', 'P ✕ ▾', 'L ▾']);
    const mine = '.row[data-id="skill:own/user/pr"]';
    await show(dataMsg());
    expect(qa(`${mine} .st button`).map((b) => b.textContent.trim())).toEqual(['U ✕ ▾', 'P ✓ ▾', 'L ▾']);
  });

  test('a click on a scope button opens the menu, posts nothing and does not expand the row', async () => {
    await show(dataMsg({ units: [caveman] }));
    await click(`.row[data-id="${caveman.id}"] [data-scope="project"]`);
    expect(sent.some((m) => m.type === 'set')).toBe(false);
    expect(sent.some((m) => m.type === 'ui')).toBe(false);
    expect(q('.detail')).toBeNull();
    expect(itemLabels()).toEqual(['On', 'Off', 'Not set']);
    expect(qa('.smenu .mi .info')).toHaveLength(3);
    expect(qa('.smenu .mi .tag').map((x) => x.closest('.mi')?.getAttribute('data-target'))).toEqual(['unset']);
    expect(el(`.row[data-id="${caveman.id}"] [data-scope="project"]`).getAttribute('aria-expanded')).toBe('true');
    expect(q('.smenu')?.previousElementSibling?.getAttribute('data-scope')).toBe('project');
  });

  test('a click on a menu item or on its info icon does not expand the row', async () => {
    await show(dataMsg({ units: [caveman] }));
    await click(`.row[data-id="${caveman.id}"] [data-scope="project"]`);
    await click('.smenu .mi[data-target="on"] .info');
    expect(q('.smenu')).not.toBeNull();
    expect(sent.some((m) => m.type === 'set' || m.type === 'ui')).toBe(false);
    await click('.smenu .mi[data-target="on"]');
    expect(sent.some((m) => m.type === 'ui')).toBe(false);
    expect(q('.detail')).toBeNull();
  });

  test('a click on the menu container itself keeps the menu open and does not expand or collapse the row', async () => {
    await show(dataMsg({ units: [caveman] }));
    await click(`.row[data-id="${caveman.id}"] [data-scope="project"]`);
    await click('.smenu');
    expect(sent.some((m) => m.type === 'ui' || m.type === 'set')).toBe(false);
    expect(q('.detail')).toBeNull();
    expect(q('.smenu')).not.toBeNull();
    await click(`.row[data-id="${caveman.id}"] .tgl`);
    await click(`.row[data-id="${caveman.id}"] .st [data-scope="local"]`);
    sent.length = 0;
    await click('.row .st .smenu');
    await click('.detail [data-scope="user"]');
    await click('.detail .smenu');
    expect(sent.some((m) => m.type === 'ui')).toBe(false);
    expect(q('.detail')).not.toBeNull();
    expect(q('.detail .smenu')).not.toBeNull();
  });

  test('a pick posts set with the target and closes the menu', async () => {
    await show(dataMsg({ units: [caveman] }));
    await click(`.row[data-id="${caveman.id}"] [data-scope="project"]`);
    await click('.smenu .mi[data-target="off"]');
    expect(sent).toContainEqual({ type: 'set', unitId: caveman.id, scope: 'project', target: 'off', repo: '/r/api' });
    expect(q('.smenu')).toBeNull();
  });

  test('a pick with no repository posts set with repo null', async () => {
    await show(dataMsg({ units: [caveman], repo: null }));
    await click(`.row[data-id="${caveman.id}"] [data-scope="user"]`);
    await click('.smenu .mi[data-target="off"]');
    expect(sent).toContainEqual({ type: 'set', unitId: caveman.id, scope: 'user', target: 'off', repo: null });
  });

  test('scope buttons carry state classes and a title naming scope, value and reach', async () => {
    await show(dataMsg());
    const row = '.row[data-id="skill:own/user/pr"]';
    expect(el(`${row} [data-scope="user"]`).className).toContain('off');
    expect(el(`${row} [data-scope="project"]`).className).toContain('on');
    expect(el(`${row} [data-scope="local"]`).className).toContain('unset');
    expect(el(`${row} [data-scope="user"]`).getAttribute('title')).toBe('User: off. Applies everywhere. Click to change.');
    expect(el(`${row} [data-scope="project"]`).getAttribute('title')).toBe('Project: on. Applies for this repository, for everyone. Click to change.');
    expect(el(`${row} [data-scope="local"]`).getAttribute('title')).toBe('Local: not set. Applies for this repository, just for you. Click to change.');
  });

  test('an item tooltip names the file and says which stronger scope wins', async () => {
    await show(dataMsg({ units: [own] }));
    await click(`.row[data-id="${own.id}"] [data-scope="user"]`);
    expect(tipOf('on')).toContain('~/.claude/settings.json');
    expect(tipOf('on')).toContain('Project is set to on and wins in this repository.');
    await click(`.row[data-id="${own.id}"] [data-scope="local"]`);
    expect(tipOf('on')).toContain('.claude/settings.local.json');
    expect(tipOf('on')).not.toContain('wins');
  });

  test('a scope button title and aria-label are the same text', async () => {
    await show(dataMsg());
    const p = el('.row[data-id="plugin:caveman@mk"] [data-scope="project"]');
    expect(p.getAttribute('aria-label')).toBe(p.getAttribute('title'));
    expect(p.getAttribute('aria-haspopup')).toBe('menu');
    expect(p.getAttribute('aria-expanded')).toBe('false');
  });

  test('segments show only the scopes the unit has', async () => {
    await show(dataMsg());
    const row = qa('.row').find((r) => r.querySelector('.name')?.textContent.trim() === 'github');
    expect([...(row?.querySelectorAll('.st [data-scope]') ?? [])].map((b) => b.getAttribute('data-scope'))).toEqual(['project']);
  });

  test('the current item and a refused item post nothing; the refused one says why', async () => {
    await show(dataMsg({ units: [ownAgent] }));
    await click(`.row[data-id="${ownAgent.id}"] [data-scope="user"]`);
    const on = el('.smenu .mi[data-target="on"]');
    expect(on.getAttribute('aria-disabled')).toBe('true');
    expect(tipOf('on').endsWith('Not available: Claude Code has no setting that forces an agent on. "Not set" removes the block.')).toBe(true);
    await click('.smenu .mi[data-target="on"]');
    expect(q('.smenu')).not.toBeNull();
    const current = el('.smenu .mi[data-target="unset"]');
    expect(current.getAttribute('aria-checked')).toBe('true');
    expect(current.getAttribute('aria-disabled')).toBe('false');
    await click('.smenu .mi[data-target="unset"]');
    expect(sent.some((m) => m.type === 'set')).toBe(false);
  });

  test('every item aria-label is its label plus its tooltip', async () => {
    await show(dataMsg({ units: [caveman] }));
    await click(`.row[data-id="${caveman.id}"] [data-scope="user"]`);
    for (const item of qa('.smenu .mi')) {
      const label = item.querySelector('.lb')?.textContent.trim() ?? '';
      expect(item.getAttribute('aria-label')).toBe(`${label}. ${item.querySelector('.info')?.getAttribute('data-tip') ?? ''}`);
    }
  });

  test('with no repository the P and L menus open with three refused items', async () => {
    // As the host sends it with no repository: only a user segment.
    const noRepo: Unit[] = [{ ...caveman, segments: { user: 'on' } }, { ...own, segments: { user: 'off' } }, github];
    await show(dataMsg({ repo: null, units: noRepo }));
    const row = '.row[data-id="skill:own/user/pr"]';
    expect(qa(`${row} .st [data-scope]`).map((b) => b.getAttribute('data-scope'))).toEqual(['user', 'project', 'local']);
    expect(el(`${row} [data-scope="user"]`).className).not.toContain('dis');
    expect(el(`${row} [data-scope="project"]`).className).toContain('dis');
    expect(el(`${row} [data-scope="local"]`).hasAttribute('disabled')).toBe(false);
    for (const scope of ['project', 'local']) {
      await click(`${row} [data-scope="${scope}"]`);
      expect(qa('.smenu .mi').map((i) => i.getAttribute('aria-disabled'))).toEqual(['true', 'true', 'true']);
      for (const target of ['on', 'off', 'unset']) expect(tipOf(target).endsWith('Not available: Choose a repository first.')).toBe(true);
      await click('.smenu .mi[data-target="on"]');
    }
    expect(sent.some((m) => m.type === 'set')).toBe(false);
    await click(`${row} [data-scope="user"]`);
    expect(el('.smenu .mi[data-target="on"]').getAttribute('aria-disabled')).toBe('false');
    const plugin = q('.row[data-id="plugin:caveman@mk"]');
    expect([...(plugin?.querySelectorAll('.st [data-scope]') ?? [])].map((b) => b.getAttribute('data-scope'))).toEqual(['user', 'project', 'local']);
  });

  test('without repo, MCP servers get no P or L segments', async () => {
    await show(dataMsg({ repo: null, units: [{ ...github, segments: {} }] }));
    expect(qa('.st [data-scope]')).toHaveLength(0);
  });

  test('a scope with a file error refuses its three items with the error text', async () => {
    await show(dataMsg({ units: [caveman], scopeErrors: { project: 'Cannot change project settings: .claude/settings.json does not parse' } }));
    await click(`.row[data-id="${caveman.id}"] [data-scope="project"]`);
    expect(qa('.smenu .mi').map((i) => i.getAttribute('aria-disabled'))).toEqual(['true', 'true', 'true']);
    expect(tipOf('off').endsWith('Not available: Cannot change project settings: .claude/settings.json does not parse')).toBe(true);
    await click('.smenu .mi[data-target="off"]');
    expect(sent.some((m) => m.type === 'set')).toBe(false);
    await click(`.row[data-id="${caveman.id}"] [data-scope="local"]`);
    expect(el('.smenu .mi[data-target="off"]').getAttribute('aria-disabled')).toBe('false');
  });

  test('read-only units open a menu with three refused items that give the reason', async () => {
    await show(dataMsg());
    const button = el('.row[data-id="plugin:corp@mk"] [data-scope="user"]');
    expect(button.hasAttribute('disabled')).toBe(false);
    expect(button.className).toContain('dis');
    await click('.row[data-id="plugin:corp@mk"] [data-scope="user"]');
    expect(qa('.smenu .mi').map((i) => i.getAttribute('aria-disabled'))).toEqual(['true', 'true', 'true']);
    expect(tipOf('on').endsWith('Not available: managed by your organization')).toBe(true);
    await click('.smenu .mi[data-target="off"]');
    expect(sent.some((m) => m.type === 'set')).toBe(false);
  });

  test('a locked scope refuses its three items', async () => {
    const locked = unit({ id: 'skill:own/user/x', kind: 'skill', name: 'x', segments: { user: 'locked' } });
    await show(dataMsg({ units: [locked] }));
    expect(el('[data-scope="user"]').className).toContain('dis');
    expect(el('[data-scope="user"]').getAttribute('title')).toBe('User: locked. Applies everywhere. Click to change.');
    await click('[data-scope="user"]');
    expect(qa('.smenu .mi').map((i) => i.getAttribute('aria-disabled'))).toEqual(['true', 'true', 'true']);
    expect(tipOf('off').endsWith('Not available: The file holds a value Herd does not change.')).toBe(true);
  });

  test('Escape and a click outside close the menu; a second menu closes the first', async () => {
    await show(dataMsg({ units: [caveman, own] }));
    await click(`.row[data-id="${caveman.id}"] [data-scope="project"]`);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await view.updateComplete;
    expect(q('.smenu')).toBeNull();
    await click(`.row[data-id="${caveman.id}"] [data-scope="project"]`);
    document.body.click();
    await view.updateComplete;
    expect(q('.smenu')).toBeNull();
    await click(`.row[data-id="${caveman.id}"] [data-scope="project"]`);
    await click(`.row[data-id="${own.id}"] [data-scope="local"]`);
    expect(qa('.smenu')).toHaveLength(1);
    expect(q(`.row[data-id="${own.id}"] .smenu`)).not.toBeNull();
    await click(`.row[data-id="${own.id}"] [data-scope="local"]`);
    expect(q('.smenu')).toBeNull();
  });

  test('Escape returns the focus to the scope button', async () => {
    await show(dataMsg({ units: [caveman] }));
    await click(`.row[data-id="${caveman.id}"] [data-scope="project"]`);
    el('.smenu .mi').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await view.updateComplete;
    await view.updateComplete;
    expect(document.activeElement).toBe(el(`.row[data-id="${caveman.id}"] [data-scope="project"]`));
  });

  test('a menu closes when data for another repository arrives', async () => {
    await show(dataMsg({ units: [caveman] }));
    await click(`.row[data-id="${caveman.id}"] [data-scope="project"]`);
    await show(dataMsg({ units: [caveman] }));
    expect(q('.smenu')).not.toBeNull();
    await show(dataMsg({ units: [caveman], repo: '/r/web', repos: ['/r/api', '/r/web'] }));
    expect(q('.smenu')).toBeNull();
  });

  test('Enter and Space on a focused item pick it; the arrow keys move between items', async () => {
    await show(dataMsg({ units: [caveman] }));
    await click(`.row[data-id="${caveman.id}"] [data-scope="project"]`);
    const key = async (sel: string, k: string): Promise<void> => {
      el(sel).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
      await view.updateComplete;
    };
    await key('.smenu .mi[data-target="on"]', 'ArrowDown');
    expect(document.activeElement).toBe(el('.smenu .mi[data-target="off"]'));
    await key('.smenu .mi[data-target="off"]', 'ArrowUp');
    expect(document.activeElement).toBe(el('.smenu .mi[data-target="on"]'));
    await key('.smenu .mi[data-target="on"]', 'Enter');
    expect(sent).toContainEqual({ type: 'set', unitId: caveman.id, scope: 'project', target: 'on', repo: '/r/api' });
    expect(q('.smenu')).toBeNull();
    await click(`.row[data-id="${caveman.id}"] [data-scope="local"]`);
    await key('.smenu .mi[data-target="off"]', ' ');
    expect(sent).toContainEqual({ type: 'set', unitId: caveman.id, scope: 'local', target: 'off', repo: '/r/api' });
  });

  test('the expanded row shows User, Project and Local controls that open the same menu', async () => {
    await show(dataMsg({ units: [caveman] }));
    await click(`.row[data-id="${caveman.id}"] .tgl`);
    expect(qa('.detail [data-where="detail"]').map((b) => b.textContent.replace(/\s+/g, ' ').trim())).toEqual(['User ✓ ▾', 'Project ▾', 'Local ▾']);
    expect(qa('.detail .sline')).toHaveLength(1);
    expect(qa('.detail .sline > .seg')).toHaveLength(3);
    expect(q('.detail .file')).toBeNull();
    expect(el('.detail [data-scope="user"]').title).toBe('User: on. Applies everywhere. File: ~/.claude/settings.json. Click to change.');
    expect(el('.detail [data-scope="project"]').title).toBe('Project: not set. Applies for this repository, for everyone. File: .claude/settings.json. Click to change.');
    expect(el('.detail [data-scope="local"]').title).toBe('Local: not set. Applies for this repository, just for you. File: .claude/settings.local.json. Click to change.');
    expect(el('.detail [data-scope="user"]').getAttribute('aria-label')).toBe(el('.detail [data-scope="user"]').title);
    expect(el('.row .st [data-scope="user"]').title).toBe('User: on. Applies everywhere. Click to change.');
    await click('.detail [data-scope="local"]');
    expect(qa('.row .st .smenu')).toHaveLength(0);
    expect(itemLabels()).toEqual(['On', 'Off', 'Not set']);
    await click('.smenu .mi[data-target="on"]');
    expect(sent).toContainEqual({ type: 'set', unitId: caveman.id, scope: 'local', target: 'on', repo: '/r/api' });
  });

  test('a user file from the host shows in the User button tooltip, the User item tooltips, the Add choice and the Undo confirm', async () => {
    const userFile = '/x/cfg/settings.json';
    await show(dataMsg({ units: [caveman], userFile }));
    await click(`.row[data-id="${caveman.id}"] .tgl`);
    expect(el('.detail [data-scope="user"]').title).toBe(`User: on. Applies everywhere. File: ${userFile}. Click to change.`);
    await click('.detail [data-scope="user"]');
    expect(tipOf('off')).toBe(`Turns caveman off everywhere. Writes ${userFile}.`);
    expect(tipOf('unset')).toContain(`Removes the entry from ${userFile}.`);
    await click('.detail [data-scope="project"]');
    expect(tipOf('on')).toContain('Writes .claude/settings.json.');
    await click('.detail [data-scope="local"]');
    expect(tipOf('on')).toContain('Writes .claude/settings.local.json.');

    await show(dataMsg({ units: [codeReview], userFile }));
    await click('[data-chip="state:not-installed"]');
    await click('.add');
    expect(el('.confirm [data-add-scope="user"]').getAttribute('title')).toBe(`User (everywhere): ${userFile}`);
    expect(text('.confirm [data-add-scope="user"] .via')).toBe(userFile);
    expect(text('.confirm [data-add-scope="project"] .via')).toBe('.claude/settings.json');
  });

  test('the Undo confirm names the user file from the host', async () => {
    await show(dataMsg({ units: [caveman], userFile: '/x/cfg/settings.json', undo: { [caveman.id]: [{ scope: 'user', from: 'off', to: 'on' }, { scope: 'project', from: 'off', to: 'unset' }] } }));
    await click(`.row[data-id="${caveman.id}"] .undo`);
    expect(qa('.confirm.undoing .change').map((c) => c.textContent.trim())).toEqual(['User: off → on (/x/cfg/settings.json)', 'Project: off → not set (.claude/settings.json)']);
  });

  test('the row menu and the detail menu of one scope open one at a time', async () => {
    await show(dataMsg({ units: [caveman] }));
    await click(`.row[data-id="${caveman.id}"] .tgl`);
    await click(`.row[data-id="${caveman.id}"] .st [data-scope="local"]`);
    expect(qa('.st .smenu')).toHaveLength(1);
    await click('.detail [data-scope="local"]');
    expect(qa('.st .smenu')).toHaveLength(0);
    expect(qa('.detail .smenu')).toHaveLength(1);
  });

  test('the scope lines of a plugin part stay out of the expanded row', async () => {
    await show(dataMsg({ units: [caveman, review] }));
    await click('.row[data-id="skill:caveman@mk/caveman-review"] .l1');
    expect(qa('.detail .sline')).toHaveLength(0);
  });

  test('the tooltip bubble is CSS only, on the info icon, and the status box does not clip the menu', () => {
    expect(STYLES).toMatch(/\.info:hover::after,\s*\.info:focus::after\s*\{[^}]*content:\s*attr\(data-tip\)/);
    expect(STYLES).toMatch(/\.info:hover::after[^{]*\{[^}]*max-width:\s*\d+px/);
    expect(STYLES).toMatch(/\.info:hover::after[^{]*\{[^}]*z-index:\s*\d+/);
    expect(STYLES).not.toMatch(/\.mi:hover::after/);
    expect(STYLES).not.toMatch(/\.st\s*\{[^}]*overflow:\s*hidden/);
  });

  test('in the expanded row the tooltip bubble opens under the menu, from its left edge', () => {
    expect(STYLES).toMatch(/\.detail \.smenu \.info\s*\{[^}]*position:\s*static/);
    expect(STYLES).toMatch(/\.detail \.info:hover::after,\s*\.detail \.info:focus::after\s*\{[^}]*left:\s*0;[^}]*top:\s*calc\(100% \+ 4px\);[^}]*transform:\s*none/);
    expect(STYLES).not.toMatch(/\.detail \.info:hover::after[^{]*\{[^}]*left:\s*calc\(100% \+ 8px\)/);
  });

  test('every button and menu item has a tooltip', async () => {
    const extra = Array.from({ length: 205 }, (_, i) => unit({ id: `plugin:z${String(i).padStart(3, '0')}@mk`, kind: 'plugin', name: `z${String(i).padStart(3, '0')}`, marketplace: 'mk' }));
    await show(dataMsg({ units: [{ ...caveman, web: 'https://github.com/o/caveman' }, review, own, ownAgent, github, managed, codeReview, ...extra] }));
    const untitled = (): string[] => [
      ...qa('button, [role="button"]').filter((b) => (b.getAttribute('title') ?? '').trim() === '').map((b) => `${b.className} ${b.textContent.trim()}`),
      ...qa('.mi').filter((m) => (m.querySelector('.info')?.getAttribute('data-tip') ?? '').trim() === '').map((m) => `mi ${m.textContent.trim()}`),
    ];
    const checked = (): number => qa('button, [role="button"], .mi').length;
    // Rows, chips, header, favorites-free list, Show more.
    expect(q('.more')).not.toBeNull();
    expect(untitled()).toEqual([]);
    const base = checked();
    expect(base).toBeGreaterThan(20);
    // An expanded row and its scope menu, in the row and in the details.
    await click(`.row[data-id="${caveman.id}"] .tgl`);
    await click(`.row[data-id="${caveman.id}"] .st [data-scope="user"]`);
    expect(qa('.smenu .mi')).toHaveLength(3);
    expect(untitled()).toEqual([]);
    await click(`.row[data-id="${caveman.id}"] .detail [data-scope="project"]`);
    expect(qa('.detail .smenu .mi')).toHaveLength(3);
    expect(untitled()).toEqual([]);
    // Menus of an own agent and of a read-only row.
    await click(`.row[data-id="${ownAgent.id}"] [data-scope="user"]`);
    expect(untitled()).toEqual([]);
    await click(`.row[data-id="${managed.id}"] [data-scope="user"]`);
    expect(untitled()).toEqual([]);
    // The sort menu and a picker.
    await click('.sortb');
    expect(qa('.sortmenu .opt').length).toBeGreaterThan(0);
    expect(untitled()).toEqual([]);
    await click('[data-picker="plugin"]');
    expect(qa('.picker .opt').length).toBeGreaterThan(0);
    expect(untitled()).toEqual([]);
    // The favorites header and a star.
    await show(dataMsg({ units: [{ ...own, favorite: true }, caveman] }));
    expect(q('.favh')).not.toBeNull();
    expect(untitled()).toEqual([]);
    expect(el('.row[data-id="skill:own/user/pr"] .star').getAttribute('title')).toBe('Remove from favorites');
    expect(el('.row[data-id="plugin:caveman@mk"] .star').getAttribute('title')).toBe('Add to favorites');
    // The Add confirm.
    await click('[data-chip="state:not-installed"]');
    await show(dataMsg({ units: [codeReview] }));
    await click('.add');
    expect(q('.confirm')).not.toBeNull();
    expect(untitled()).toEqual([]);
    // The Undo control and its confirm.
    await click('[data-chip="state:not-installed"]');
    await show(dataMsg({ units: [caveman], undo: { [caveman.id]: [{ scope: 'project', from: 'off', to: 'unset' }] } }));
    expect(q('.undo')).not.toBeNull();
    expect(untitled()).toEqual([]);
    await click('.undo');
    expect(qa('.confirm.undoing .acts button')).toHaveLength(2);
    expect(untitled()).toEqual([]);
  });

  test('a click on the plugin-only switch expands the parent plugin', async () => {
    await show(dataMsg());
    await click('.row[data-id="skill:caveman@mk/caveman-review"] .only');
    expect(lastUi()?.ui.expanded).toBe('plugin:caveman@mk');
    expect(q('.row[data-id="plugin:caveman@mk"] .detail')).not.toBeNull();
  });

  test('plugin-only switch is dimmed and says "only with its plugin: <p>"', async () => {
    await show(dataMsg());
    const row = qa('.row').find((r) => r.querySelector('.name')?.textContent.trim() === 'caveman-review');
    expect(row?.querySelector('.sw.locked')).not.toBeNull();
    expect(row?.querySelector('[data-scope]')).toBeNull();
    expect((row?.querySelector('.only')?.textContent ?? '').trim()).toBe('only with its plugin: caveman');
  });

  test('a plugin skill row has block controls with the spec wording', async () => {
    const part = unit({ id: 'skill:caveman@mk/caveman-review', kind: 'skill', name: 'caveman-review', plugin: 'caveman', marketplace: 'mk', switchable: 'plugin-only', block: { user: 'unset', project: 'off', local: 'unset' } });
    await show(dataMsg({ units: [caveman, part] }));
    const row = `.row[data-id="${part.id}"]`;
    expect(qa(`${row} .st button`).map((b) => b.textContent.trim())).toEqual(['U ▾', 'P ⊘ ▾', 'L ▾']);
    expect(text(`${row} .tag-blocked`)).toBe('blocked');
    expect(q(`${row} .only`)).toBeNull();
    expect(text(`${row} .plink`)).toBe('with its plugin: caveman');
    await click(`${row} [data-scope="local"]`);
    expect(qa('.smenu .mi .lb').map((x) => x.textContent.trim())).toEqual(['On', 'Blocked', 'Not set']);
    expect(el('.smenu .mi[data-target="on"]').getAttribute('aria-disabled')).toBe('true');
    await click('.smenu .mi[data-target="off"]');
    expect(sent).toContainEqual({ type: 'set', unitId: part.id, scope: 'local', target: 'off', repo: '/r/api' });
  });

  test('a scope a wider Skill rule blocks shows ⊘, and every item is disabled with the rule in the tooltip', async () => {
    const part = unit({ id: 'skill:caveman@mk/caveman-review', kind: 'skill', name: 'caveman-review', plugin: 'caveman', marketplace: 'mk', switchable: 'plugin-only', block: { user: 'off', project: 'unset', local: 'unset' }, blockedBy: { user: 'Skill(caveman:*)' } });
    await show(dataMsg({ units: [caveman, part], userFile: '~/cfg/settings.json' }), { type: 'ui', ui: { line: '', sort: null, favoritesOpen: true, expanded: part.id } });
    const row = `.row[data-id="${part.id}"]`;
    expect(qa(`${row} .st button`).map((b) => b.textContent.trim())).toEqual(['U ⊘ ▾', 'P ▾', 'L ▾']);
    expect(qa(`${row} .detail .sline button`).map((b) => b.textContent.trim())).toEqual(['User ⊘ ▾', 'Project ▾', 'Local ▾']);
    expect(text(`${row} .tag-blocked`)).toBe('blocked');
    await click(`${row} .st [data-scope="user"]`);
    const why = 'Not available: Blocked by the rule Skill(caveman:*) in ~/cfg/settings.json. Herd does not change that rule.';
    for (const target of ['on', 'off', 'unset']) {
      expect(el(`.smenu .mi[data-target="${target}"]`).getAttribute('aria-disabled')).toBe('true');
      expect(el(`.smenu .mi[data-target="${target}"] .info`).dataset['tip']).toContain(why);
    }
    await click('.smenu .mi[data-target="unset"]');
    expect(sent.filter((m) => m.type === 'set')).toEqual([]);
  });

  test('a plugin skill shows the scope lines when expanded, and the link jumps to its plugin', async () => {
    const part = unit({ id: 'skill:caveman@mk/caveman-review', kind: 'skill', name: 'caveman-review', plugin: 'caveman', marketplace: 'mk', switchable: 'plugin-only', block: { user: 'unset', project: 'off', local: 'unset' } });
    await show(dataMsg({ units: [caveman, part] }), { type: 'ui', ui: { line: '', sort: null, favoritesOpen: true, expanded: part.id } });
    const detail = `.row[data-id="${part.id}"] .detail`;
    expect(qa(`${detail} .sline button`).map((b) => b.textContent.trim())).toEqual(['User ▾', 'Project ⊘ ▾', 'Local ▾']);
    await click(`${detail} .plink`);
    expect(lastUi()?.ui.expanded).toBe('plugin:caveman@mk');
  });

  test('no blocked tag when no scope holds the rule or the plugin is off', async () => {
    const free = unit({ id: 'skill:caveman@mk/a', kind: 'skill', name: 'a', plugin: 'caveman', marketplace: 'mk', switchable: 'plugin-only', block: { user: 'unset', project: 'unset' } });
    const held = unit({ id: 'skill:caveman@mk/b', kind: 'skill', name: 'b', plugin: 'caveman', marketplace: 'mk', switchable: 'plugin-only', block: { project: 'off' } });
    await show(dataMsg({ units: [caveman, free, held] }));
    expect(qa('.tag-blocked')).toHaveLength(1);
    const off = unit({ ...caveman, segments: { user: 'off' }, effective: false });
    await show(dataMsg({ units: [off, free, held] }));
    expect(qa('.tag-blocked')).toHaveLength(0);
  });

  test('a plugin agent row keeps "only with its plugin" and has no scope buttons', async () => {
    const agent = unit({ id: 'agent:caveman@mk/helper', kind: 'agent', name: 'helper', plugin: 'caveman', marketplace: 'mk', switchable: 'plugin-only' });
    await show(dataMsg({ units: [caveman, agent] }));
    const row = `.row[data-id="${agent.id}"]`;
    expect(q(`${row} [data-scope]`)).toBeNull();
    expect(text(`${row} .only`)).toBe('only with its plugin: caveman');
  });

  test('+ Add posts add only after the confirm shows the command', async () => {
    await show(dataMsg({ units: [codeReview] }));
    await click('[data-chip="state:not-installed"]');
    expect(names()).toEqual(['code-review']);
    await click('.add');
    expect(sent.some((m) => m.type === 'add')).toBe(false);
    expect(text('.confirm')).toContain('claude plugin install code-review@official --scope user');
    expect(text('.confirm')).toContain('Repository: all repositories');
    expect(qa('.confirm [data-add-scope]').map((b) => b.getAttribute('data-add-scope'))).toEqual(['user', 'project', 'local']);
    await click('.confirm [data-add-scope="local"]');
    expect(text('.confirm .cmd')).toBe('claude plugin install code-review@official --scope local');
    expect(text('.confirm')).toContain('Repository: api');
    expect(sent.some((m) => m.type === 'add')).toBe(false);
    await click('.confirm .go');
    expect(sent).toContainEqual({ type: 'add', unitId: codeReview.id, scope: 'local', repo: '/r/api' });
    expect(q('.confirm')).toBeNull();
  });

  test('+ Add can be cancelled', async () => {
    await show(dataMsg({ units: [codeReview] }));
    await click('[data-chip="state:not-installed"]');
    await click('.add');
    await click('.confirm .cancel');
    expect(q('.confirm')).toBeNull();
    expect(sent.some((m) => m.type === 'add')).toBe(false);
  });

  test('without a repo the + Add confirm offers user only', async () => {
    await show(dataMsg({ units: [codeReview], repo: null }));
    await click('[data-chip="state:not-installed"]');
    await click('.add');
    expect(el('.confirm [data-add-scope="project"]').hasAttribute('disabled')).toBe(true);
    expect(el('.confirm [data-add-scope="user"]').hasAttribute('disabled')).toBe(false);
  });

  test('row click expands and posts ui; expanded line shows description, scopes, parts, usage and actions', async () => {
    const usage: Usage = { counts: { 'skill:caveman:caveman-review': 3, 'plugin:caveman': 1 }, partial: false };
    await show(dataMsg({ usage }));
    await click('.row[data-id="plugin:caveman@mk"] .l1');
    expect(lastUi()?.ui.expanded).toBe('plugin:caveman@mk');
    expect(text('.detail')).toContain('Short answers');
    expect(qa('.detail .sline')).toHaveLength(1);
    expect(qa('.detail .sline button').map((b) => b.textContent.replace(/\s+/g, ' ').trim())).toEqual(['User ✓ ▾', 'Project ▾', 'Local ▾']);
    expect(qa('.detail .parts li').map((li) => li.textContent.replace(/\s+/g, ' ').trim())).toEqual(['skill caveman-review ~60 tok']);
    expect(text('.detail .usage')).toBe('4 calls in 30 days');
    await click('.row[data-id="plugin:caveman@mk"] .l1');
    expect(lastUi()?.ui.expanded).toBeNull();
    expect(q('.detail')).toBeNull();
  });

  test('the expanded plugin lists its hooks, read-only', async () => {
    await show(dataMsg({ units: [{ ...caveman, hooks: ['SessionStart'] }, review] }));
    await click('.row[data-id="plugin:caveman@mk"] .l1');
    expect(qa('.detail .parts li').map((li) => li.textContent.replace(/\s+/g, ' ').trim())).toEqual(['skill caveman-review ~60 tok', 'hook SessionStart']);
    expect(qa('.detail .parts button, .detail .parts [data-scope]')).toHaveLength(0);
  });

  test('failed details: the cost cell and the expanded line say so', async () => {
    const broken = unit({ id: 'plugin:broken@mk', kind: 'plugin', name: 'broken', marketplace: 'mk', detailsError: true });
    await show(dataMsg({ units: [broken] }));
    expect(text('.row .cost')).toBe('details unavailable');
    await click('.row[data-id="plugin:broken@mk"] .l1');
    expect(text('.detail')).toContain('Parts unavailable: details failed');
  });

  test('expanded line says what is missing', async () => {
    await show(dataMsg({ units: [codeReview] }));
    await click('[data-chip="state:not-installed"]');
    await click('.l1');
    expect(text('.detail')).toContain('Parts are listed after install.');
    expect(text('.detail .usage')).toBe('Usage: needs Herd or an import');
  });

  test('busy rows refuse every item of their menus', async () => {
    const button = '.row[data-id="skill:own/user/pr"] [data-scope="user"]';
    await show(dataMsg(), { type: 'busy', unitId: own.id, busy: true });
    expect(el(button).className).toContain('dis');
    await click(button);
    expect(qa('.smenu .mi').map((i) => i.getAttribute('aria-disabled'))).toEqual(['true', 'true', 'true']);
    expect(tipOf('on').endsWith('Not available: Saving.')).toBe(true);
    await click('.smenu .mi[data-target="on"]');
    expect(sent.some((m) => m.type === 'set')).toBe(false);
    await show({ type: 'busy', unitId: own.id, busy: false });
    expect(el(button).className).not.toContain('dis');
    expect(el('.smenu .mi[data-target="on"]').getAttribute('aria-disabled')).toBe('false');
  });

  test('star posts favorite without expanding', async () => {
    await show(dataMsg());
    await click('.row[data-id="skill:own/user/pr"] .star');
    expect(sent).toContainEqual({ type: 'favorite', unitId: own.id });
    expect(q('.detail')).toBeNull();
  });

  test('header: repo picker, refresh, import usage and notes post their messages', async () => {
    await show(dataMsg({ notes: ['plugin details unavailable for x'], refreshedAt: Date.UTC(2026, 10, 30, 12, 0) }));
    expect(text('.notes')).toContain('plugin details unavailable for x');
    const select = el('select.repo');
    if (!(select instanceof HTMLSelectElement)) throw new Error('no select');
    select.value = '';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(sent).toContainEqual({ type: 'repo', repo: null });
    await click('[data-act="add-repo"]');
    await click('[data-act="refresh"]');
    await click('[data-act="import-usage"]');
    expect(sent.map((m) => m.type)).toEqual(expect.arrayContaining(['add-repo', 'refresh', 'import-usage']));
  });

  test('ignores malformed messages', async () => {
    await show({ type: 'bogus' }, null, { type: 'data' });
    expect(qa('.row')).toHaveLength(0);
  });

  test('caps "Everything else" at 200 rows and Show more adds 200 per click', async () => {
    const many = Array.from({ length: 4000 }, (_, i) => unit({ id: `plugin:p${String(i).padStart(4, '0')}@mk`, kind: 'plugin', name: `p${String(i).padStart(4, '0')}`, installed: false, segments: {}, effective: null }));
    await show(dataMsg({ units: many }));
    await click('[data-chip="state:not-installed"]');
    expect(qa('.row')).toHaveLength(200);
    expect(text('.more')).toBe('Show more (3800)');
    await click('.more');
    expect(qa('.row')).toHaveLength(400);
    expect(text('.more')).toBe('Show more (3600)');
    await type('p0 is:active,inactive,not-installed');
    expect(qa('.row')).toHaveLength(200);
    expect(q('.more')).not.toBeNull();
    await type('p0000 is:active,inactive,not-installed');
    expect(qa('.row')).toHaveLength(1);
    await type('is:active,inactive,not-installed');
    expect(qa('.row')).toHaveLength(200);
  });

  test('cap resets when the sort changes', async () => {
    const many = Array.from({ length: 300 }, (_, i) => unit({ id: `plugin:p${String(i).padStart(3, '0')}@mk`, kind: 'plugin', name: `p${String(i).padStart(3, '0')}` }));
    await show(dataMsg({ units: many }));
    await click('.more');
    expect(qa('.row')).toHaveLength(300);
    await click('.sortb');
    await click('.sortmenu [data-sort="cost"]');
    expect(qa('.row')).toHaveLength(200);
  });

  test('pickers list at most 50 options before typing, with a hint', async () => {
    const many = Array.from({ length: 4000 }, (_, i) => unit({ id: `plugin:p${String(i).padStart(4, '0')}@mk`, kind: 'plugin', name: `p${String(i).padStart(4, '0')}` }));
    await show(dataMsg({ units: many }));
    await click('[data-picker="plugin"]');
    expect(qa('.picker .opt')).toHaveLength(50);
    expect(text('.picker .hint')).toBe('3950 more… type to filter');
    const input = el('.picker input');
    if (!(input instanceof HTMLInputElement)) throw new Error('no input');
    input.value = 'p0001';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await view.updateComplete;
    expect(qa('.picker .opt')).toHaveLength(1);
    expect(q('.picker .hint')).toBeNull();
  });

  test('a host ui echo does not overwrite the line while a line post is pending', async () => {
    vi.useFakeTimers();
    await show(dataMsg());
    await type('abc');
    view.receive({ type: 'ui', ui: { line: 'ab', sort: 'cost', favoritesOpen: false, expanded: null } });
    await view.updateComplete;
    expect(el('input.q')).toHaveProperty('value', 'abc');
    expect(text('.sortb')).toBe('⇅ Context cost ▾');
    vi.advanceTimersByTime(150);
    expect(lastUi()?.ui.line).toBe('abc');
    expect(lastUi()?.ui.sort).toBe('cost');
    view.receive({ type: 'ui', ui: { line: 'zz', sort: null, favoritesOpen: true, expanded: null } });
    await view.updateComplete;
    expect(el('input.q')).toHaveProperty('value', 'zz');
  });

  test('a host ui echo does not overwrite the line while the input has focus', async () => {
    vi.useFakeTimers();
    await show(dataMsg());
    await type('abc');
    vi.advanceTimersByTime(150);
    expect(lastUi()?.ui.line).toBe('abc');
    el('input.q').focus();
    expect(document.activeElement).toBe(el('input.q'));
    await show({ type: 'ui', ui: { line: 'ab', sort: null, favoritesOpen: true, expanded: null } });
    expect(el('input.q')).toHaveProperty('value', 'abc');
  });

  test('toggling chips back to the default states leaves no is: in the line', async () => {
    await show(dataMsg());
    await click('[data-chip="state:active"]');
    expect(lastUi()?.ui.line).toBe('is:inactive');
    await click('[data-chip="state:active"]');
    expect(lastUi()?.ui.line).toBe('');
    expect(el('input.q')).toHaveProperty('value', '');
  });

  test('row toggle element is a keyboard button: Enter and Space toggle expand', async () => {
    await show(dataMsg());
    const row = '.row[data-id="plugin:caveman@mk"]';
    const l1 = el(`${row} .l1`);
    expect(l1.getAttribute('role')).toBeNull();
    expect(l1.getAttribute('tabindex')).toBeNull();
    const toggle = el(`${row} .tgl`);
    expect(toggle.getAttribute('tabindex')).toBe('0');
    expect(toggle.getAttribute('role')).toBe('button');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    toggle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await view.updateComplete;
    expect(lastUi()?.ui.expanded).toBe('plugin:caveman@mk');
    expect(el(`${row} .tgl`).getAttribute('aria-expanded')).toBe('true');
    el(`${row} .tgl`).dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    await view.updateComplete;
    expect(lastUi()?.ui.expanded).toBeNull();
  });

  test('toggle element wraps name, via and metric; the star stays a separate button outside it', async () => {
    await show(dataMsg());
    const row = '.row[data-id="skill:own/user/pr"]';
    const toggle = el(`${row} .tgl`);
    expect(toggle.querySelector('.name')).not.toBeNull();
    expect(toggle.querySelector('.via')).not.toBeNull();
    expect(toggle.querySelector('.metric')).not.toBeNull();
    const star = el(`${row} .star`);
    expect(star.tagName).toBe('BUTTON');
    expect(toggle.contains(star)).toBe(false);
    expect(toggle.querySelector('button')).toBeNull();
  });

  test('clicking the row outside the toggle still expands it', async () => {
    await show(dataMsg());
    await click('.row[data-id="skill:own/user/pr"] .cost');
    expect(lastUi()?.ui.expanded).toBe('skill:own/user/pr');
  });

  test('keys on inner buttons do not expand the row', async () => {
    await show(dataMsg());
    const star = el('.row[data-id="skill:own/user/pr"] .star');
    star.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await view.updateComplete;
    expect(sent.some((m) => m.type === 'ui')).toBe(false);
  });

  test('styles use no inline style attributes in the DOM', async () => {
    await show(dataMsg());
    expect(qa('[style]')).toHaveLength(0);
  });

  test('managed plugins and units that are not plugins show no action buttons', async () => {
    await show(dataMsg());
    await click('.row[data-id="plugin:corp@mk"] .l1');
    expect(qa('.detail [data-act]')).toEqual([]);
    await click('.row[data-id="skill:own/user/pr"] .l1');
    expect(qa('.detail [data-act]')).toEqual([]);
  });

  test('a new repository closes the Add dialog', async () => {
    await show(dataMsg({ units: [caveman, codeReview] }));
    await click('[data-chip="state:not-installed"]');
    await click('.add');
    expect(q('.confirm')).not.toBeNull();
    await show(dataMsg({ units: [caveman, codeReview], repo: '/r/web', repos: ['/r/api', '/r/web'] }));
    expect(q('.confirm')).toBeNull();
  });

  test('the expanded row has no Move and no Clear button', async () => {
    await show(dataMsg({ units: [caveman] }));
    await click(`.row[data-id="${caveman.id}"] .l1`);
    expect(q('[data-act="move"]')).toBeNull();
    expect(q('[data-act="clear"]')).toBeNull();
  });

  describe('one plugin name in two marketplaces', () => {
    const plugins = [
      unit({ id: 'plugin:mp@official', kind: 'plugin', name: 'mp', marketplace: 'official' }),
      unit({ id: 'plugin:mp@other', kind: 'plugin', name: 'mp', marketplace: 'other' }),
    ];
    const partsOf = (marketplace: string): Unit[] =>
      ['a', 'b', 'c', 'd', 'e', 'f'].map((n) => unit({ id: `skill:mp@${marketplace}/${n}`, kind: 'skill', name: n, plugin: 'mp', marketplace, switchable: 'plugin-only' }));

    test('draws every row when two marketplaces ship one plugin name', async () => {
      await show(dataMsg({ units: plugins }));
      expect(qa('.row').length).toBe(2);
      const first = [...plugins, ...partsOf('official')];
      await show(dataMsg({ units: first }));
      expect(qa('.row').length).toBe(first.length);
      const both = [...plugins, ...partsOf('official'), ...partsOf('other')];
      await show(dataMsg({ units: both }));
      expect(qa('.row').length).toBe(both.length);
    });

    test('a plugin detail lists only its own marketplace parts', async () => {
      await show(dataMsg({ units: [...plugins, ...partsOf('official'), ...partsOf('other')] }));
      await click('.row[data-id="plugin:mp@official"] .l1');
      expect(qa('.detail .parts li').length).toBe(6);
    });
  });
  describe('row feedback', () => {
    test('an ok note shows on the row and goes away after 4 s', async () => {
      vi.useFakeTimers();
      await show(dataMsg(), { type: 'note', unitId: own.id, kind: 'ok', text: 'Turned off in project · api' });
      expect(text(`.row[data-id="${own.id}"] .rownote.ok`)).toBe('Turned off in project · api');
      vi.advanceTimersByTime(4000);
      await view.updateComplete;
      expect(q(`.row[data-id="${own.id}"] .rownote`)).toBeNull();
    });
    test('an error note stays until the next click on that row', async () => {
      await show(dataMsg(), { type: 'note', unitId: own.id, kind: 'error', text: 'Cannot change project settings' });
      expect(q(`.row[data-id="${own.id}"] .rownote.error`)).not.toBeNull();
      await click(`.row[data-id="${own.id}"] [data-scope="local"]`);
      expect(q(`.row[data-id="${own.id}"] .rownote.error`)).not.toBeNull();
      await click('.smenu .mi[data-target="on"]');
      expect(q(`.row[data-id="${own.id}"] .rownote`)).toBeNull();
      expect(sent).toContainEqual({ type: 'set', unitId: own.id, scope: 'local', target: 'on', repo: '/r/api' });
    });
    test('a busy row shows "saving…" and its scope buttons are dimmed', async () => {
      await show(dataMsg(), { type: 'busy', unitId: own.id, busy: true });
      expect(text(`.row[data-id="${own.id}"] .saving`)).toBe('saving…');
      expect(el(`.row[data-id="${own.id}"] [data-scope="user"]`).className).toContain('dis');
    });
    test('a message that does not parse is reported to the host', async () => {
      await show(dataMsg());
      view.receive({ type: 'data', units: 'nope' });
      expect(sent).toContainEqual({ type: 'dropped', messageType: 'data' });
      sent.length = 0;
      view.receive(42);
      expect(sent).toEqual([]);
    });
  });
});

describe('row undo', () => {
  const undoMsg = (): ToWebview => dataMsg({ undo: { [caveman.id]: [{ scope: 'project', from: 'off', to: 'unset' }] } });

  test('a changed row shows the undo control after the scope buttons; other rows do not', async () => {
    await show(undoMsg());
    const row = el(`.row[data-id="${caveman.id}"]`);
    expect(row.querySelector('.st + .undo')?.textContent.trim()).toBe('Undo row');
    expect(row.querySelector('.undo svg')).not.toBeNull();
    expect(row.querySelector('.undo')?.getAttribute('title')).toBe('Undo all changes to this row since the panel opened.');
    expect(q(`.row[data-id="${own.id}"] .undo`)).toBeNull();
  });

  test('the undo style is a quiet link, 22px after the scope buttons (14px plus the 8px row gap), amber on hover and focus', () => {
    expect(STYLES).toMatch(/\.undo\s*\{[^}]*margin-left:\s*14px/);
    expect(STYLES).toMatch(/\.undo\s*\{[^}]*border:\s*none/);
    expect(STYLES).toMatch(/\.undo\s*\{[^}]*background:\s*none/);
    expect(STYLES).toMatch(/\.undo:hover,\s*\.undo:focus-visible\s*\{[^}]*color:\s*var\(--amber\)[^}]*text-decoration:\s*underline/);
    expect(STYLES).toMatch(/\.undo svg\s*\{[^}]*stroke:\s*currentColor/);
  });

  test('the undo control opens a confirm and posts nothing', async () => {
    await show(undoMsg());
    await click(`.row[data-id="${caveman.id}"] .undo`);
    expect(sent.some((m) => m.type === 'undo')).toBe(false);
    expect(text('.confirm.undoing')).toContain('This undoes every change to caveman since the panel opened, not only the last one.');
    expect(text('.confirm.undoing .change')).toBe('Project: off → not set (.claude/settings.json)');
    expect(qa('.confirm.undoing .acts button').map((b) => b.textContent.trim())).toEqual(['Undo row', 'Cancel']);
  });

  test('a click on the undo control or the confirm does not expand the row', async () => {
    await show(undoMsg());
    await click(`.row[data-id="${caveman.id}"] .undo`);
    await click('.confirm.undoing .cancel');
    expect(sent.some((m) => m.type === 'ui')).toBe(false);
  });

  test('opening the undo confirm closes an open scope menu', async () => {
    await show(undoMsg());
    await click(`.row[data-id="${caveman.id}"] [data-scope="user"]`);
    expect(q('.smenu')).not.toBeNull();
    await click(`.row[data-id="${caveman.id}"] .undo`);
    expect(q('.smenu')).toBeNull();
    expect(q('.confirm.undoing')).not.toBeNull();
  });

  test('"Undo row" posts undo with the repository; "Cancel" closes and posts nothing', async () => {
    await show(undoMsg());
    await click(`.row[data-id="${caveman.id}"] .undo`);
    await click('.confirm.undoing .go');
    expect(sent).toContainEqual({ type: 'undo', unitId: caveman.id, repo: '/r/api' });
    expect(q('.confirm.undoing')).toBeNull();
    sent = [];
    await click(`.row[data-id="${caveman.id}"] .undo`);
    await click('.confirm.undoing .cancel');
    expect(q('.confirm.undoing')).toBeNull();
    expect(sent).toEqual([]);
  });

  test('a change that cannot be restored shows its reason, and "Undo row" is disabled when none can', async () => {
    const cannot = 'Choose a repository first.';
    await show(dataMsg({ undo: { [caveman.id]: [{ scope: 'project', from: 'off', to: 'unset', cannot }] } }));
    await click(`.row[data-id="${caveman.id}"] .undo`);
    expect(text('.confirm.undoing .change')).toBe('Project: off → not set (.claude/settings.json). Cannot restore: Choose a repository first.');
    expect(el('.confirm.undoing .go').hasAttribute('disabled')).toBe(true);
    await show(dataMsg({ undo: { [caveman.id]: [{ scope: 'project', from: 'off', to: 'unset', cannot }, { scope: 'local', from: 'on', to: 'unset' }] } }));
    expect(el('.confirm.undoing .go').hasAttribute('disabled')).toBe(false);
  });

  test('the undo confirm closes when the repository changes or the row has no changes left', async () => {
    await show(undoMsg());
    await click(`.row[data-id="${caveman.id}"] .undo`);
    await show(dataMsg({ repo: '/r/other', repos: ['/r/api', '/r/other'], undo: { [caveman.id]: [{ scope: 'project', from: 'off', to: 'unset' }] } }));
    expect(q('.confirm.undoing')).toBeNull();
    await click(`.row[data-id="${caveman.id}"] .undo`);
    expect(q('.confirm.undoing')).not.toBeNull();
    await show(dataMsg({ repo: '/r/other', repos: ['/r/api', '/r/other'] }));
    expect(q('.confirm.undoing')).toBeNull();
    expect(q('.undo')).toBeNull();
  });

  test('a blocked skill reads "blocked" in the confirm, not "off"', async () => {
    const part = unit({ id: 'skill:caveman@mk/caveman-review', kind: 'skill', name: 'caveman-review', plugin: 'caveman', marketplace: 'mk', switchable: 'plugin-only', block: { user: 'unset', project: 'off', local: 'unset' } });
    await show(dataMsg({ units: [caveman, part], undo: { [part.id]: [{ scope: 'project', from: 'off', to: 'unset' }, { scope: 'local', from: 'unset', to: 'off' }] } }));
    await click(`.row[data-id="${part.id}"] .undo`);
    expect(qa('.confirm.undoing .change').map((c) => c.textContent.trim())).toEqual(['Project: blocked → not set (.claude/settings.json)', 'Local: not set → blocked (.claude/settings.local.json)']);
  });
});

describe('the Learn more link', () => {
  const linked = { ...caveman, web: 'https://github.com/JuliusBrussee/caveman' };
  test('a plugin row shows its page and posts open-link with the unit id', async () => {
    await show(dataMsg({ units: [linked, review] }));
    await click(`.row[data-id="${linked.id}"] .tgl`);
    expect(text('.detail .web')).toBe('Learn more: github.com/JuliusBrussee/caveman ↗');
    expect(el('.detail .wlink').title).toBe('Opens https://github.com/JuliusBrussee/caveman in your browser.');
    await click('.detail .wlink');
    expect(sent).toContainEqual({ type: 'open-link', unitId: linked.id });
    expect(q('.detail')).not.toBeNull();
  });
  test('a part shows the page of its plugin', async () => {
    await show(dataMsg({ units: [linked, review] }));
    await click(`.row[data-id="${review.id}"] .tgl`);
    expect(text('.detail .web')).toBe('Learn more (plugin caveman): github.com/JuliusBrussee/caveman ↗');
    await click('.detail .wlink');
    expect(sent).toContainEqual({ type: 'open-link', unitId: review.id });
  });
  test('a plugin that is not installed shows its page', async () => {
    await show(dataMsg({ units: [{ ...codeReview, web: 'https://github.com/o/code-review' }] }));
    await click('[data-chip="state:not-installed"]');
    await click(`.row[data-id="${codeReview.id}"] .tgl`);
    expect(text('.detail .web')).toBe('Learn more: github.com/o/code-review ↗');
  });
  test('no line for an own skill or a plugin with no page', async () => {
    await show(dataMsg({ units: [caveman, own] }));
    await click(`.row[data-id="${own.id}"] .tgl`);
    expect(q('.detail .web')).toBeNull();
    await click(`.row[data-id="${caveman.id}"] .tgl`);
    expect(q('.detail .web')).toBeNull();
  });
});
