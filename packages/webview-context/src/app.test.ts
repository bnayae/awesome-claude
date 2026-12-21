// @vitest-environment happy-dom
import type { Unit, Usage } from '@herd/context-model';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { CatalogView } from './app.js';
import { DEFAULT_UI, type FromWebview, type ToWebview } from './messages.js';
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

const dataMsg = (over: Partial<Extract<ToWebview, { type: 'data' }>> = {}): ToWebview => ({ type: 'data', units: UNITS, usage: null, repos: ['/r/api'], repo: '/r/api', notes: [], refreshedAt: 0, ...over });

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

  test('scope segment click posts toggle with scope and does not expand the row', async () => {
    await show(dataMsg());
    const row = qa('.row').find((r) => r.querySelector('.name')?.textContent.trim() === 'pr');
    const seg = row?.querySelector('.st [data-scope="project"]');
    if (!(seg instanceof HTMLElement)) throw new Error('no seg');
    seg.click();
    await view.updateComplete;
    expect(sent).toContainEqual({ type: 'toggle', unitId: own.id, scope: 'project' });
    expect(sent.some((m) => m.type === 'ui')).toBe(false);
    expect(q('.detail')).toBeNull();
  });

  test('segments carry state classes and a title naming scope, file and the deciding scope', async () => {
    await show(dataMsg());
    const row = qa('.row').find((r) => r.querySelector('.name')?.textContent.trim() === 'pr');
    const u = row?.querySelector('[data-scope="user"]');
    const p = row?.querySelector('[data-scope="project"]');
    const l = row?.querySelector('[data-scope="local"]');
    expect(u?.className).toContain('off');
    expect(p?.className).toContain('on');
    expect(l?.className).toContain('unset');
    expect(u?.getAttribute('title')).toContain('~/.claude/settings.json');
    expect(p?.getAttribute('title')).toContain('.claude/settings.json');
    expect(l?.getAttribute('title')).toContain('.claude/settings.local.json');
    expect(p?.getAttribute('title')).toContain('decides');
    expect(u?.getAttribute('title')).not.toContain('decides');
  });

  test('move buttons say the scopes in words and have a tooltip', async () => {
    await show(dataMsg(), { type: 'ui', ui: { ...DEFAULT_UI, expanded: caveman.id } });
    const b = el('[data-act="move"][data-to="project"]');
    expect(b.textContent.trim()).toBe('Move from User to Project');
    expect(b.getAttribute('title')).toBe('Installs in .claude/settings.json: project (this repository, everyone). Then removes from ~/.claude/settings.json.');
  });

  test('a segment shows its letter and an icon for on, off and not set', async () => {
    await show(dataMsg());
    const row = '.row[data-id="skill:own/user/pr"]';
    expect(text(`${row} [data-scope="user"]`)).toBe('U ✕');
    expect(text(`${row} [data-scope="project"]`)).toBe('P ✓');
    expect(text(`${row} [data-scope="local"]`)).toBe('L –');
  });

  test('a segment tooltip and aria-label say what a click does', async () => {
    await show(dataMsg());
    const p = el('.row[data-id="plugin:caveman@mk"] [data-scope="project"]');
    expect(p.getAttribute('title')).toContain('Click: turn off for this repository, everyone');
    expect(p.getAttribute('aria-label')).toBe(p.getAttribute('title'));
  });

  test('segments show only the scopes the unit has', async () => {
    await show(dataMsg());
    const row = qa('.row').find((r) => r.querySelector('.name')?.textContent.trim() === 'github');
    expect([...(row?.querySelectorAll('.st [data-scope]') ?? [])].map((b) => b.getAttribute('data-scope'))).toEqual(['project']);
  });

  test('segments disabled without repo', async () => {
    // As the host sends it with no repository: only a user segment.
    const noRepo: Unit[] = [{ ...caveman, segments: { user: 'on' } }, { ...own, segments: { user: 'off' } }, github];
    await show(dataMsg({ repo: null, units: noRepo }));
    const row = qa('.row').find((r) => r.querySelector('.name')?.textContent.trim() === 'pr');
    const u = row?.querySelector('[data-scope="user"]');
    const p = row?.querySelector('[data-scope="project"]');
    const l = row?.querySelector('[data-scope="local"]');
    expect(u?.hasAttribute('disabled')).toBe(false);
    expect(p?.hasAttribute('disabled')).toBe(true);
    expect(l?.hasAttribute('disabled')).toBe(true);
    expect(p?.getAttribute('title')).toBe('Open a folder to use project and local scopes');
    expect(l?.getAttribute('title')).toBe('Open a folder to use project and local scopes');
    if (!(p instanceof HTMLElement)) throw new Error('no seg');
    p.click();
    expect(sent.some((m) => m.type === 'toggle')).toBe(false);
    const plugin = q('.row[data-id="plugin:caveman@mk"]');
    expect([...(plugin?.querySelectorAll('.st [data-scope]') ?? [])].map((b) => [b.getAttribute('data-scope'), b.hasAttribute('disabled')])).toEqual([['user', false], ['project', true], ['local', true]]);
  });

  test('without repo, MCP servers get no P or L segments', async () => {
    await show(dataMsg({ repo: null, units: [{ ...github, segments: {} }] }));
    expect(qa('.st [data-scope]')).toHaveLength(0);
  });

  test('read-only units show disabled segments with the reason as title', async () => {
    await show(dataMsg());
    const row = qa('.row').find((r) => r.querySelector('.name')?.textContent.trim() === 'corp');
    const u = row?.querySelector('[data-scope="user"]');
    expect(u?.hasAttribute('disabled')).toBe(true);
    expect(u?.getAttribute('title')).toBe('managed by your organization');
  });

  test('locked segments are disabled', async () => {
    const locked = unit({ id: 'skill:own/user/x', kind: 'skill', name: 'x', segments: { user: 'locked' } });
    await show(dataMsg({ units: [locked] }));
    expect(el('[data-scope="user"]').hasAttribute('disabled')).toBe(true);
    expect(el('[data-scope="user"]').getAttribute('title')).toContain('set to a value Context does not change');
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
    expect(qa('.detail .scopes tr')).toHaveLength(3);
    expect(text('.detail .scopes')).toContain('~/.claude/settings.json');
    expect(qa('.detail .parts li').map((li) => li.textContent.replace(/\s+/g, ' ').trim())).toEqual(['skill caveman-review ~60 tok']);
    expect(text('.detail .usage')).toBe('4 calls in 30 days');
    expect(qa('.detail [data-act]').map((b) => b.getAttribute('data-act'))).toEqual(['move', 'move', 'clear']);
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

  test('busy rows disable their segments', async () => {
    await show(dataMsg(), { type: 'busy', unitId: own.id, busy: true });
    expect(el('.row[data-id="skill:own/user/pr"] [data-scope="user"]').hasAttribute('disabled')).toBe(true);
    await show({ type: 'busy', unitId: own.id, busy: false });
    expect(el('.row[data-id="skill:own/user/pr"] [data-scope="user"]').hasAttribute('disabled')).toBe(false);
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

  test('move asks first, listing both commands and settings files', async () => {
    await show(dataMsg());
    await click('.row[data-id="plugin:caveman@mk"] .l1');
    await click('.detail [data-act="move"][data-to="project"]');
    expect(sent.some((m) => m.type === 'move')).toBe(false);
    expect(qa('.moving .cmd').map((c) => c.textContent.trim())).toEqual(['claude plugin install caveman@mk --scope project', 'claude plugin uninstall caveman@mk --scope user']);
    expect(text('.moving')).toContain('.claude/settings.json');
    expect(text('.moving')).toContain('~/.claude/settings.json');
    expect(text('.moving')).toContain('Repository: api');
    await click('.moving .cancel');
    expect(q('.moving')).toBeNull();
    expect(sent.some((m) => m.type === 'move')).toBe(false);
    await click('.detail [data-act="move"][data-to="local"]');
    await click('.moving .go');
    expect(sent).toContainEqual({ type: 'move', unitId: 'plugin:caveman@mk', from: 'user', to: 'local', repo: '/r/api' });
    expect(q('.moving')).toBeNull();
  });

  test('clear lists places with checkboxes and posts only checked', async () => {
    await show(dataMsg());
    await click('.row[data-id="plugin:caveman@mk"] .l1');
    await click('.detail [data-act="clear"]');
    expect(sent).toContainEqual({ type: 'places', unitId: 'plugin:caveman@mk' });
    expect(text('.clearing')).toContain('Looking');
    await show({
      type: 'places',
      unitId: 'plugin:caveman@mk',
      places: [
        { scope: 'user', repo: null, installed: true, enabled: true, action: 'claude plugin uninstall caveman@mk --scope user' },
        { scope: 'project', repo: '/r/api', installed: true, enabled: null, action: 'claude plugin uninstall caveman@mk --scope project (in /r/api)' },
        { scope: 'local', repo: '/r/web', installed: false, enabled: false, action: 'remove enabledPlugins.caveman@mk from /r/web/.claude/settings.local.json' },
      ],
      notes: ['/r/old: not a folder'],
    });
    const boxes = qa('.clearing input[type="checkbox"]');
    expect(boxes).toHaveLength(3);
    expect(boxes.every((b) => b instanceof HTMLInputElement && !b.checked)).toBe(true);
    expect(qa('.clearing .cmd').map((c) => c.textContent.trim())).toEqual([
      'claude plugin uninstall caveman@mk --scope user',
      'claude plugin uninstall caveman@mk --scope project (in /r/api)',
      'remove enabledPlugins.caveman@mk from /r/web/.claude/settings.local.json',
    ]);
    expect(text('.clearing')).toContain('/r/old: not a folder');
    expect(el('.clearing .go').hasAttribute('disabled')).toBe(true);
    await click('.clearing input[data-place="1"]');
    await click('.clearing input[data-place="2"]');
    await click('.clearing input[data-place="1"]');
    await click('.clearing input[data-place="2"]');
    await click('.clearing input[data-place="2"]');
    expect(el('.clearing .go').hasAttribute('disabled')).toBe(false);
    await click('.clearing .go');
    expect(sent).toContainEqual({ type: 'clear', unitId: 'plugin:caveman@mk', places: [{ scope: 'local', repo: '/r/web' }] });
    expect(q('.clearing')).toBeNull();
  });

  test('places for another unit are ignored', async () => {
    await show(dataMsg());
    await click('.row[data-id="plugin:caveman@mk"] .l1');
    await click('.detail [data-act="clear"]');
    await show({ type: 'places', unitId: 'plugin:other@mk', places: [{ scope: 'user', repo: null, installed: true, enabled: true, action: 'x' }], notes: [] });
    expect(qa('.clearing input[type="checkbox"]')).toHaveLength(0);
  });

  test('managed plugins and units that are not plugins show no move or clear', async () => {
    await show(dataMsg());
    await click('.row[data-id="plugin:corp@mk"] .l1');
    expect(qa('.detail [data-act]')).toEqual([]);
    await click('.row[data-id="skill:own/user/pr"] .l1');
    expect(qa('.detail [data-act]')).toEqual([]);
  });

  test('a new repository closes the Add, Move and Clear dialogs', async () => {
    await show(dataMsg({ units: [caveman, codeReview] }));
    await click('[data-chip="state:not-installed"]');
    await click('.add');
    expect(q('.confirm')).not.toBeNull();
    await show(dataMsg({ units: [caveman, codeReview], repo: '/r/web', repos: ['/r/api', '/r/web'] }));
    expect(q('.confirm')).toBeNull();
    await click('[data-chip="state:not-installed"]');
    await click('.row[data-id="plugin:caveman@mk"] .l1');
    await click('.detail [data-act="move"][data-to="project"]');
    await show(dataMsg({ units: [caveman, codeReview], repo: '/r/api' }));
    expect(q('.moving')).toBeNull();
    await click('.detail [data-act="clear"]');
    expect(q('.clearing')).not.toBeNull();
    await show(dataMsg({ units: [caveman, codeReview], repo: '/r/web' }));
    expect(q('.clearing')).toBeNull();
  });

  test('the same data keeps the dialogs open', async () => {
    await show(dataMsg());
    await click('.row[data-id="plugin:caveman@mk"] .l1');
    await click('.detail [data-act="move"][data-to="project"]');
    await show(dataMsg());
    expect(q('.moving')).not.toBeNull();
  });

  test('any data message closes an open Clear list', async () => {
    await show(dataMsg());
    await click('.row[data-id="plugin:caveman@mk"] .l1');
    await click('.detail [data-act="clear"]');
    await show({ type: 'places', unitId: caveman.id, places: [{ scope: 'user', repo: null, installed: true, enabled: true, action: 'x' }], notes: [] });
    expect(q('.clearing')).not.toBeNull();
    // The host forgets its list on every reload, so the same data closes it too.
    await show(dataMsg());
    expect(q('.clearing')).toBeNull();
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
      expect(q(`.row[data-id="${own.id}"] .rownote`)).toBeNull();
    });
    test('a busy row shows "saving…" and its segments are disabled', async () => {
      await show(dataMsg(), { type: 'busy', unitId: own.id, busy: true });
      expect(text(`.row[data-id="${own.id}"] .saving`)).toBe('saving…');
      expect(el(`.row[data-id="${own.id}"] [data-scope="user"]`).hasAttribute('disabled')).toBe(true);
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
