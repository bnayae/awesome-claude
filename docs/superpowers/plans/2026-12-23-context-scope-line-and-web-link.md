# Context tab: scopes on one line and a web link — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The expanded row of the Context tab shows the three scope buttons on one line with the file path in the tooltip, and a "Learn more" link to the plugin's page on the web.

**Architecture:** `@herd/claude-cli` gains pure URL helpers and two small file readers. `@herd/context-model` puts one optional `web` URL on each plugin unit, picked from four sources in a fixed order. The webview draws the link and posts `open-link` with a unit id. The extension host looks the URL up in its own data and opens it.

**Tech Stack:** TypeScript 6, Lit (light DOM), vitest + happy-dom, VS Code extension API. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-23-context-scope-line-and-web-link-design.md` (read the "Amendment" section).

## Global Constraints

- The host never opens a URL that the webview sent. `open-link` carries a unit id only.
- Only an `https:` URL is ever stored on a unit, shown or opened.
- The `url` of an own MCP server is never used as a link. Own skills, agents and MCP servers get no link.
- The collapsed row does not change: same buttons, same tooltips. The Undo confirm and the "+ Add" confirm keep their file paths.
- Data comes only from documented commands and files: `claude plugin list --json`, `claude plugin list --available --json`, `claude plugin marketplace list --json`, `<installLocation>/.claude-plugin/marketplace.json`, `<installPath>/.claude-plugin/plugin.json`. Do not read `plugin-directory-cache-v2.json`.
- Keep only the URL text of a `source`. Never keep the `source` object.
- Type safety: no `any`, no `unknown` beyond parser inputs, no casts. Read JSON with `isRecord`, `str`, `num`, `bool` from `@herd/model`, as the neighbouring code does.
- `packages/context-model` and `packages/webview-context` are bundled into the webview: their runtime code must not import node-only code. A type-only import from `@herd/claude-cli` is fine.
- Run from the repository root. Tests: `pnpm vitest run <folder>`. Also `pnpm lint` and `pnpm typecheck` must pass at the end of every task.
- Commit at the end of each task on the feature branch. Do not push.

## Review Focus

1. A `homepage`, `repository` or `source.url` that is not `https:` (`http:`, `javascript:`, `file:`, `git@github.com:o/r.git`): that rule gives no link, the next rule is tried, nothing throws. Pinned in Task 1 (`httpsUrl`, `repoPage`) and Task 5 (`linkToOpen`).
2. A `marketplace.json` with a wrong shape (`plugins` not an array, an entry that is not an object or has no `name`, the file is not JSON): the bad parts are skipped and the other plugins still get links. Pinned in Task 1.
3. A `path` with a space or a `..` part: the space is encoded, `..` gives the repository page. Pinned in Task 1.
4. An available list stored by an older Herd (no version): it reads as missing, so the list is read again and the links show. Pinned in Task 5.
5. A part whose plugin row is not in the unit list, and a plugin named `constructor`: no link and no throw. Pinned in Task 2.

---

### Task 1: `@herd/claude-cli` — URL helpers, parser fields, file readers

**Files:**
- Create: `packages/claude-cli/src/web.ts`, `packages/claude-cli/src/web.test.ts`
- Modify: `packages/claude-cli/src/types.ts` (`InstalledPlugin`, `AvailablePlugin`), `packages/claude-cli/src/plugins.ts` (`Marketplace`, three parsers), `packages/claude-cli/src/local.ts` (two readers), `packages/claude-cli/src/index.ts` (exports)
- Test: `packages/claude-cli/src/cli.test.ts`, `packages/claude-cli/src/local.test.ts`

**Interfaces:**
- Produces, in `web.ts` (pure, no node import):
  - `httpsUrl(text: string | undefined): string | undefined` — `new URL(text).href` when the protocol is `https:`, else undefined.
  - `repoPage(url: string | undefined): string | undefined` — `https:` only; origin + path with no ending `/` and no ending `.git`.
  - `folderPage(repoUrl: string | undefined, path?: string, ref?: string): string | undefined` — on host `github.com` with a usable path: `<repoPage>/tree/<ref ?? 'HEAD'>/<path>`. Path parts `''` and `.` are dropped; each part is encoded with `encodeURIComponent`; a `..` part, no part, or another host gives the repository page.
  - `sourcePage(source: unknown): string | undefined` — an object with a string `url`: `folderPage(url, path, ref)`. An object with `source: 'github'` and a string `repo`: `folderPage('https://github.com/' + repo, path, ref)`. Anything else, also a string: undefined.
  - `interface MarketplaceWeb { readonly page?: string; readonly plugins: ReadonlyMap<string, string> }` — `page`: the marketplace's repository page. `plugins`: plugin name to its page.
  - `marketplaceWeb(marketplace: Marketplace, json: unknown): MarketplaceWeb` — `page` is `repoPage('https://github.com/' + repo)` when the row has `repo`, else `repoPage(url)`. Per entry of `json.plugins` with a string `name`: `httpsUrl(homepage) ?? sourcePage(source) ?? (source is a string ? folderPage(page, relative) : undefined)`, where `relative` is the source, with `json.metadata.pluginRoot + '/'` in front when that is a string. An entry with no result is left out.
  - `manifestPage(json: unknown): string | undefined` — `httpsUrl(homepage) ?? repoPage(repository)`; both read as strings.
- Produces, in `plugins.ts` / `types.ts`:
  - `Marketplace` adds `readonly repo?: string; readonly url?: string; readonly installLocation?: string`.
  - `AvailablePlugin` adds `readonly web?: string` (`sourcePage(row.source)`).
  - `InstalledPlugin` adds `readonly installPath?: string`.
- Produces, in `local.ts`:
  - `readMarketplaceWeb(marketplace: Marketplace): MarketplaceWeb` — reads `<installLocation>/.claude-plugin/marketplace.json` with the file's `readJsonObject`. No `installLocation`, a missing file or an Error: `marketplaceWeb(marketplace, undefined)`.
  - `readPluginManifestWeb(installPath: string): string | undefined` — `manifestPage` of `<installPath>/.claude-plugin/plugin.json`; missing or Error: undefined.
- `index.ts` exports `httpsUrl`, `readMarketplaceWeb`, `readPluginManifestWeb` and `type MarketplaceWeb`.

- [ ] **Step 1: Write the failing tests in `web.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { folderPage, httpsUrl, manifestPage, marketplaceWeb, repoPage, sourcePage } from './web.js';

describe('httpsUrl and repoPage', () => {
  it('keeps only https', () => {
    expect(httpsUrl('https://42crunch.com')).toBe('https://42crunch.com/');
    for (const bad of ['http://x.y', 'javascript:alert(1)', 'file:///etc/passwd', 'not a url', '', undefined]) expect(httpsUrl(bad)).toBeUndefined();
  });
  it('drops .git and the ending slash; refuses ssh', () => {
    expect(repoPage('https://github.com/neo4j-contrib/neo4j-skills.git')).toBe('https://github.com/neo4j-contrib/neo4j-skills');
    expect(repoPage('https://github.com/o/r/')).toBe('https://github.com/o/r');
    expect(repoPage('git@github.com:o/r.git')).toBeUndefined();
    expect(repoPage('http://github.com/o/r')).toBeUndefined();
  });
});

describe('folderPage', () => {
  it('builds a GitHub tree link', () => {
    expect(folderPage('https://github.com/adobe/skills.git', 'plugins/creative-cloud/adobe-for-creativity', 'main')).toBe('https://github.com/adobe/skills/tree/main/plugins/creative-cloud/adobe-for-creativity');
    expect(folderPage('https://github.com/o/r', './plugins/my plugin/')).toBe('https://github.com/o/r/tree/HEAD/plugins/my%20plugin');
    expect(folderPage('https://github.com/o/r', 'p', 'release/v1')).toBe('https://github.com/o/r/tree/release/v1/p');
  });
  it('falls back to the repository page', () => {
    expect(folderPage('https://github.com/o/r', './')).toBe('https://github.com/o/r');
    expect(folderPage('https://github.com/o/r', '../x')).toBe('https://github.com/o/r');
    expect(folderPage('https://github.com/o/r')).toBe('https://github.com/o/r');
    expect(folderPage('https://gitlab.com/o/r.git', 'plugins/x')).toBe('https://gitlab.com/o/r');
    expect(folderPage(undefined, 'x')).toBeUndefined();
  });
});

describe('sourcePage', () => {
  it('reads object sources only', () => {
    expect(sourcePage({ source: 'git-subdir', url: 'https://github.com/anthropics/claude-plugins-official', path: 'plugins/frontend-design', sha: 'c93' })).toBe('https://github.com/anthropics/claude-plugins-official/tree/HEAD/plugins/frontend-design');
    expect(sourcePage({ source: 'url', url: 'https://github.com/o/r.git', sha: 'x' })).toBe('https://github.com/o/r');
    expect(sourcePage({ source: 'github', repo: 'o/r' })).toBe('https://github.com/o/r');
    for (const none of ['./plugins/x', { source: 'command', command: 'x' }, { source: 'url', url: 'git@github.com:o/r.git' }, null, 3]) expect(sourcePage(none)).toBeUndefined();
  });
});

describe('marketplaceWeb', () => {
  const github = { name: 'awesome-claude', source: 'github', repo: 'bnayae/awesome-claude' };
  it('links a relative source to its folder in the marketplace repository', () => {
    const web = marketplaceWeb(github, { plugins: [{ name: 'herd', source: './claude-plugins/herd' }, { name: 'root', source: './' }] });
    expect(web.page).toBe('https://github.com/bnayae/awesome-claude');
    expect([...web.plugins]).toEqual([['herd', 'https://github.com/bnayae/awesome-claude/tree/HEAD/claude-plugins/herd'], ['root', 'https://github.com/bnayae/awesome-claude']]);
  });
  it('prefers an https homepage, then the source', () => {
    const home = 'https://github.com/anthropics/claude-plugins-public/tree/main/plugins/agent-sdk-dev';
    const web = marketplaceWeb(github, { plugins: [{ name: 'a', source: './plugins/a', homepage: home }, { name: 'b', source: { source: 'url', url: 'https://github.com/o/b.git' }, homepage: 'http://b.example' }] });
    expect(web.plugins.get('a')).toBe(home);
    expect(web.plugins.get('b')).toBe('https://github.com/o/b');
  });
  it('reads a git url row and metadata.pluginRoot', () => {
    const web = marketplaceWeb({ name: 'animate', source: 'git', url: 'https://github.com/cth9191/animate.git' }, { metadata: { pluginRoot: './plugins' }, plugins: [{ name: 'fmt', source: 'formatter' }] });
    expect(web.page).toBe('https://github.com/cth9191/animate');
    expect(web.plugins.get('fmt')).toBe('https://github.com/cth9191/animate/tree/HEAD/plugins/formatter');
  });
  it('a directory marketplace links only object sources', () => {
    const web = marketplaceWeb({ name: 'local', source: 'directory' }, { plugins: [{ name: 'rel', source: './x' }, { name: 'obj', source: { source: 'github', repo: 'o/r' } }] });
    expect(web.page).toBeUndefined();
    expect([...web.plugins]).toEqual([['obj', 'https://github.com/o/r']]);
  });
  it('skips what it cannot read', () => {
    expect([...marketplaceWeb(github, { plugins: [null, 3, { source: './x' }, { name: 'ok', source: './ok' }] }).plugins.keys()]).toEqual(['ok']);
    for (const bad of [undefined, null, [], { plugins: 'no' }]) expect(marketplaceWeb(github, bad)).toEqual({ page: 'https://github.com/bnayae/awesome-claude', plugins: new Map() });
  });
});

describe('manifestPage', () => {
  it('prefers homepage, then repository', () => {
    expect(manifestPage({ homepage: 'https://www.docker.com/', repository: 'https://github.com/docker/skills' })).toBe('https://www.docker.com/');
    expect(manifestPage({ repository: 'https://github.com/vercel/vercel-plugin.git' })).toBe('https://github.com/vercel/vercel-plugin');
    expect(manifestPage({ homepage: 'http://x.y' })).toBeUndefined();
    expect(manifestPage(null)).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run `pnpm vitest run packages/claude-cli/src/web.test.ts`.** Expected: FAIL, `./web.js` not found.

- [ ] **Step 3: Write `web.ts` with the signatures above.** `Marketplace` is a type-only import from `./plugins.js`.

- [ ] **Step 4: Run the same command.** Expected: PASS.

- [ ] **Step 5: Change the parser tests in `cli.test.ts`**

- The two `parsePluginList` tests use `pluginRow`, which has `installPath: '/x'`: add `installPath: '/x'` to each expected row.
- Replace the `parseMarketplaceList` test:

```ts
test('parseMarketplaceList reads name, source, repo, url and installLocation', () => {
  expect(parseMarketplaceList([{ name: 'awesome-claude', source: 'directory', installLocation: '/x' }, { name: 'caveman', source: 'github', repo: 'JuliusBrussee/caveman', installLocation: '/y' }, { name: 'animate', source: 'git', url: 'https://github.com/cth9191/animate.git' }, null])).toEqual([
    { name: 'awesome-claude', source: 'directory', installLocation: '/x' },
    { name: 'caveman', source: 'github', repo: 'JuliusBrussee/caveman', installLocation: '/y' },
    { name: 'animate', source: 'git', url: 'https://github.com/cth9191/animate.git' },
  ]);
});
```

- Add:

```ts
test('parseAvailable keeps the page of an object source as web, never the source', () => {
  const row = { pluginId: 'fd@dir', name: 'fd', description: 'd', marketplaceName: 'dir', source: { source: 'git-subdir', url: 'https://github.com/anthropics/claude-plugins-official', path: 'plugins/frontend-design', sha: 'c93' } };
  expect(parseAvailable({ installed: [], available: [row] })).toEqual([{ id: 'fd@dir', name: 'fd', description: 'd', marketplace: 'dir', web: 'https://github.com/anthropics/claude-plugins-official/tree/HEAD/plugins/frontend-design' }]);
});
```

The existing `parseAvailable` test has `source: 's'` and must stay green unchanged.

- [ ] **Step 6: Add reader tests to `local.test.ts`** (it has `root`, `home`, `put`)

```ts
describe('web link readers', () => {
  it('readMarketplaceWeb reads <installLocation>/.claude-plugin/marketplace.json', () => {
    const at = join(root, 'mk');
    put(join(at, '.claude-plugin', 'marketplace.json'), JSON.stringify({ plugins: [{ name: 'herd', source: './claude-plugins/herd' }] }));
    const row = { name: 'awesome-claude', source: 'github', repo: 'bnayae/awesome-claude', installLocation: at };
    expect(readMarketplaceWeb(row).plugins.get('herd')).toBe('https://github.com/bnayae/awesome-claude/tree/HEAD/claude-plugins/herd');
  });
  it('readMarketplaceWeb gives only the page with no location, no file or a broken file', () => {
    const page = { page: 'https://github.com/o/r', plugins: new Map() };
    expect(readMarketplaceWeb({ name: 'm', source: 'github', repo: 'o/r' })).toEqual(page);
    expect(readMarketplaceWeb({ name: 'm', source: 'github', repo: 'o/r', installLocation: join(root, 'none') })).toEqual(page);
    put(join(root, 'bad', '.claude-plugin', 'marketplace.json'), '{ not json');
    expect(readMarketplaceWeb({ name: 'm', source: 'github', repo: 'o/r', installLocation: join(root, 'bad') })).toEqual(page);
  });
  it('readPluginManifestWeb reads <installPath>/.claude-plugin/plugin.json', () => {
    put(join(root, 'p', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'p', repository: 'https://github.com/vercel/vercel-plugin' }));
    expect(readPluginManifestWeb(join(root, 'p'))).toBe('https://github.com/vercel/vercel-plugin');
    expect(readPluginManifestWeb(join(root, 'none'))).toBeUndefined();
  });
});
```

- [ ] **Step 7: Run `pnpm vitest run packages/claude-cli`.** Expected: FAIL on the new and changed tests.

- [ ] **Step 8: Implement the parser fields, the two readers and the exports.** Optional fields are left out when absent, as `projectPath` is today.

- [ ] **Step 9: Run `pnpm vitest run packages/claude-cli && pnpm lint && pnpm typecheck`.** Expected: all pass.

- [ ] **Step 10: Commit**

```bash
git add packages/claude-cli/src
git commit -m "feat(claude-cli): web pages of plugins from marketplace, source and manifest"
```

---

### Task 2: `@herd/context-model` — `web` on plugin units, `webFor`

**Files:**
- Create: `packages/context-model/src/web.ts`, `packages/context-model/src/web.test.ts`
- Modify: `packages/context-model/src/unit.ts` (`Unit`, `Draft`, `Sources`, `pluginUnits`), `packages/context-model/src/index.ts`
- Modify (fixtures only, to keep the build green): `packages/context-model/src/unit.test.ts` (`sources()` helper), `extensions/herd/src/context/data-message.test.ts` (`sources`), `extensions/herd/src/context/loader.ts` (`base`)
- Test: `packages/context-model/src/unit.test.ts`

**Interfaces:**
- Consumes from Task 1: `type MarketplaceWeb`, `AvailablePlugin.web` (type-only imports).
- Produces:
  - `Unit.web?: string` — "A plugin's page on the web. Only on plugin units; a part uses its plugin's (see `webFor`)."
  - `interface WebSources { readonly marketplaces: ReadonlyMap<string, MarketplaceWeb>; readonly manifests: ReadonlyMap<string, string> }` — `marketplaces` by marketplace name; `manifests` by installed plugin id (`name@marketplace`).
  - `Sources.web: WebSources` (required).
  - `webFor(unit: Unit, units: readonly Unit[]): string | undefined` in `web.ts` — a plugin: `unit.web`. A unit with `plugin` set: the `web` of the unit with `kind === 'plugin'`, the same `name` as `unit.plugin` and the same `marketplace`. Else undefined.
  - `index.ts` exports `webFor` and `type WebSources`.
- The order for a plugin unit, installed or not, with `market = sources.web.marketplaces.get(marketplace)`: `market?.plugins.get(name) ?? info?.web ?? sources.web.manifests.get(id) ?? market?.page`. `info` is the plugin's row in `sources.available`. Parts and own units never get `web`.

- [ ] **Step 1: Add `web: { marketplaces: new Map(), manifests: new Map() }` to the `sources()` helper in `unit.test.ts`, then write the failing tests there**

```ts
describe('web links', () => {
  const ID = 'superpowers@claude-plugins-official';
  const market = (plugins: [string, string][], page?: string) => new Map([['claude-plugins-official', { ...(page === undefined ? {} : { page }), plugins: new Map(plugins) }]]);
  const avail: AvailablePlugin = { id: 'other@dir', name: 'other', description: '', marketplace: 'dir', web: 'https://github.com/o/other' };

  it('an installed plugin takes its marketplace entry; its parts carry no web', () => {
    const units = buildUnits(sources({ installed: [row()], details: { [ID]: DETAILS }, web: { marketplaces: market([['superpowers', 'https://github.com/obra/superpowers']]), manifests: new Map([[ID, 'https://manifest.example/']]) } }), 'per-entry');
    expect(find(units, `plugin:${ID}`).web).toBe('https://github.com/obra/superpowers');
    expect('web' in find(units, `skill:${ID}/writing-plans`)).toBe(false);
  });
  it('falls back in order: available row, manifest, marketplace page', () => {
    const web = (over: Partial<Sources>): string | undefined => find(buildUnits(sources({ installed: [row()], ...over }), 'per-entry'), `plugin:${ID}`).web;
    const page = 'https://github.com/anthropics/claude-plugins-official';
    expect(web({ available: [{ ...avail, id: ID, name: 'superpowers', marketplace: 'claude-plugins-official' }], web: { marketplaces: market([], page), manifests: new Map([[ID, 'https://manifest.example/']]) } })).toBe('https://github.com/o/other');
    expect(web({ web: { marketplaces: market([], page), manifests: new Map([[ID, 'https://manifest.example/']]) } })).toBe('https://manifest.example/');
    expect(web({ web: { marketplaces: market([], page), manifests: new Map() } })).toBe(page);
    expect(web({})).toBeUndefined();
  });
  it('a plugin that is not installed takes the page of its available row', () => {
    expect(find(buildUnits(sources({ available: [avail] }), 'per-entry'), 'plugin:other@dir').web).toBe('https://github.com/o/other');
  });
  it('a plugin named constructor and an own skill get no link', () => {
    const units = buildUnits(sources({ available: [{ id: 'constructor@dir', name: 'constructor', description: '', marketplace: 'dir' }], ownSkills: [{ name: 'pr', description: '', scope: 'user', path: '/h/pr/SKILL.md' }] }), 'per-entry');
    expect('web' in find(units, 'plugin:constructor@dir')).toBe(false);
    expect('web' in find(units, 'skill:own/user/pr')).toBe(false);
  });
});
```

- [ ] **Step 2: Write the failing tests in `web.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import type { Unit } from './unit.js';
import { webFor } from './web.js';

const unit = (over: Partial<Unit> & Pick<Unit, 'id' | 'kind' | 'name'>): Unit => ({ description: '', installed: true, segments: {}, effective: true, switchable: 'yes', usageKey: over.id, favorite: false, ...over });
const plugin = unit({ id: 'plugin:caveman@mk', kind: 'plugin', name: 'caveman', marketplace: 'mk', web: 'https://github.com/JuliusBrussee/caveman' });
const part = unit({ id: 'skill:caveman@mk/review', kind: 'skill', name: 'review', plugin: 'caveman', marketplace: 'mk' });
const twin = unit({ id: 'plugin:caveman@other', kind: 'plugin', name: 'caveman', marketplace: 'other', web: 'https://other.example/' });
const own = unit({ id: 'skill:own/user/pr', kind: 'skill', name: 'pr' });

describe('webFor', () => {
  it('a plugin gives its own page, a part its plugin page of the same marketplace', () => {
    expect(webFor(plugin, [twin, plugin, part])).toBe('https://github.com/JuliusBrussee/caveman');
    expect(webFor(part, [twin, plugin, part])).toBe('https://github.com/JuliusBrussee/caveman');
  });
  it('an own unit, and a part whose plugin is not listed, give none', () => {
    expect(webFor(own, [plugin, own])).toBeUndefined();
    expect(webFor(part, [part, twin])).toBeUndefined();
  });
});
```

- [ ] **Step 3: Run `pnpm vitest run packages/context-model`.** Expected: FAIL (`web` missing, `./web.js` not found).

- [ ] **Step 4: Implement.** Add `web` to `Unit`, `Draft` and `Sources`; set it in both plugin branches of `pluginUnits`; write `web.ts`; export. Add `web: { marketplaces: new Map(), manifests: new Map() }` to `sources` in `extensions/herd/src/context/data-message.test.ts` and to `base` in `extensions/herd/src/context/loader.ts` (Task 5 fills it).

- [ ] **Step 5: Run `pnpm vitest run packages/context-model extensions/herd/src/context && pnpm lint && pnpm typecheck`.** Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add packages/context-model/src extensions/herd/src/context/data-message.test.ts extensions/herd/src/context/loader.ts
git commit -m "feat(context-model): a web page on plugin units"
```

---

### Task 3: Webview — scope buttons on one line, file in the tooltip

**Files:**
- Modify: `packages/webview-context/src/app.ts` (`renderDetail`, `renderScope`), `packages/webview-context/src/styles.ts` (`.sline`)
- Test: `packages/webview-context/src/app.test.ts`

**Interfaces:** none new. `fileOf(s)` stays: the Undo and Add confirms use it.

- [ ] **Step 1: Change the three tests that read the old lines**

In "the expanded row shows User, Project and Local controls that open the same menu", replace the `.sline .file` assertion with:

```ts
expect(qa('.detail .sline')).toHaveLength(1);
expect(qa('.detail .sline > .seg')).toHaveLength(3);
expect(q('.detail .file')).toBeNull();
expect(el('.detail [data-scope="user"]').title).toBe('User: on. Applies everywhere. File: ~/.claude/settings.json. Click to change.');
expect(el('.detail [data-scope="project"]').title).toBe('Project: not set. Applies for this repository, for everyone. File: .claude/settings.json. Click to change.');
expect(el('.detail [data-scope="local"]').title).toBe('Local: not set. Applies for this repository, just for you. File: .claude/settings.local.json. Click to change.');
expect(el('.detail [data-scope="user"]').getAttribute('aria-label')).toBe(el('.detail [data-scope="user"]').title);
expect(el('.row .st [data-scope="user"]').title).toBe('User: on. Applies everywhere. Click to change.');
```

In "a user file from the host shows in the User line, …": rename "the User line" to "the User button tooltip" and replace the `.sline .file` assertion with:

```ts
expect(el('.detail [data-scope="user"]').title).toBe(`User: on. Applies everywhere. File: ${userFile}. Click to change.`);
```

In "row click expands and posts ui; …", replace the two `.sline` assertions with:

```ts
expect(qa('.detail .sline')).toHaveLength(1);
expect(text('.detail .sline')).toBe('User ✓ ▾ Project ▾ Local ▾');
```

- [ ] **Step 2: Run `pnpm vitest run packages/webview-context/src/app.test.ts`.** Expected: FAIL on those three tests.

- [ ] **Step 3: Implement.** `renderDetail` draws one `<div class="sline">` that holds the three `renderScope(u, s, 'detail')` results, and no `.file` span. In `renderScope` the title for `where === 'detail'` is `` `${SCOPE_TITLES[s]}: ${word}. Applies ${SCOPE_REACH[s]}. File: ${this.fileOf(s)}. Click to change.` ``; the title for `'row'` is unchanged. In `styles.ts` remove the `.sline .file` rule and let the three buttons wrap on a narrow panel (`flex-wrap:wrap`).

- [ ] **Step 4: Run `pnpm vitest run packages/webview-context && pnpm lint && pnpm typecheck`.** Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add packages/webview-context/src
git commit -m "feat(context): scope buttons on one line, file path in the tooltip"
```

---

### Task 4: Webview — `web` in the unit parser, `open-link`, the "Learn more" line

**Files:**
- Modify: `packages/webview-context/src/messages.ts` (`FromWebview`, `parseUnit`, `parseFromWebview`), `packages/webview-context/src/app.ts` (`renderDetail`, new `renderWeb`), `packages/webview-context/src/styles.ts`
- Test: `packages/webview-context/src/messages.test.ts`, `packages/webview-context/src/app.test.ts`

**Interfaces:**
- Consumes from Task 2: `Unit.web`, `webFor(unit, units)` from `@herd/context-model`.
- Produces: `FromWebview` adds `{ readonly type: 'open-link'; readonly unitId: string }`, with the comment "Open the web page of this unit. The host looks the URL up; the webview never sends one."

- [ ] **Step 1: Write the failing parser tests in `messages.test.ts`** (use the file's existing unit and data fixtures)

- A `data` message whose unit has `web: 'https://github.com/o/r'` parses and the parsed unit has that `web`. A unit with `web: 3` parses with no `web` key (`str` reads it as absent).
- `parseFromWebview({ type: 'open-link', unitId: 'plugin:a@m' })` equals `{ type: 'open-link', unitId: 'plugin:a@m' }`.
- `parseFromWebview({ type: 'open-link' })` and `parseFromWebview({ type: 'open-link', unitId: 'plugin:a@m', url: 'https://evil.example' })`: the first is `null`; the second equals `{ type: 'open-link', unitId: 'plugin:a@m' }` with no `url` key.

- [ ] **Step 2: Write the failing view tests in `app.test.ts`**

```ts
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
```

Also give the expanded unit of the existing test "every button and menu item has a tooltip" a `web`, so its walk covers `.wlink`.

- [ ] **Step 3: Run `pnpm vitest run packages/webview-context`.** Expected: FAIL on the new tests.

- [ ] **Step 4: Implement.** `parseUnit` reads `web` with `str`. `parseFromWebview` gets the `open-link` case. `renderWeb(u)` returns `nothing` when `webFor(u, this.units)` is undefined; else one `<div class="web">` under `.desc`: the label (`Learn more:` for a plugin, `` `Learn more (plugin ${u.plugin}):` `` for a part) and a `<button class="wlink" data-act="open-link">` whose text is the URL without `https://` followed by ` ↗`, with the title `` `Opens ${url} in your browser.` ``. The click goes through `stop(...)` and posts `{ type: 'open-link', unitId: u.id }`. Style: looks like a link (VS Code `--vscode-textLink-foreground`), one line, a long URL is cut with an ellipsis and the `↗` stays visible.

- [ ] **Step 5: Run `pnpm vitest run packages/webview-context && pnpm lint && pnpm typecheck`.** Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add packages/webview-context/src
git commit -m "feat(context): Learn more link in the expanded row"
```

---

### Task 5: Extension host — read the link sources, keep `web` in the stored list, open the link

**Files:**
- Modify: `extensions/herd/src/context/loader.ts` (`load`, new `webSources`), `extensions/herd/src/context/store.ts` (`parseAvailableItem`, `availableCache`), `extensions/herd/src/context/actions.ts` (new `linkToOpen`), `extensions/herd/src/context/panel.ts` (`handle`)
- Test: `extensions/herd/src/context/loader.test.ts`, `extensions/herd/src/context/store.test.ts`, `extensions/herd/src/context/actions.test.ts`

**Interfaces:**
- Consumes from Task 1: `listMarketplaces(exec)`, `readMarketplaceWeb(marketplace)`, `readPluginManifestWeb(installPath)`, `httpsUrl(text)`, `InstalledPlugin.installPath`, `AvailablePlugin.web`. From Task 2: `Sources.web`, `type WebSources`, `webFor`. From Task 4: the `open-link` message.
- Produces:
  - `webSources(marketplaces: readonly Marketplace[], installed: readonly InstalledPlugin[]): WebSources` in `loader.ts` (exported for the test). `marketplaces`: one `readMarketplaceWeb` per row, by name. `manifests`: for each installed id once, only when the row has `installPath` and its marketplace gives no link for the plugin name, `readPluginManifestWeb(installPath)`; undefined results are left out.
  - `linkToOpen(units: readonly Unit[], unitId: string): string | undefined` in `actions.ts` — `httpsUrl(webFor(unit, units))` for the unit with that id; undefined for an unknown id.
  - The stored available record becomes `{ v: 2, at, list }`. `get()` gives undefined unless `v === 2`.

- [ ] **Step 1: Write the failing tests**

`loader.test.ts` — first teach `fakeExec` the new command: the key `plugin marketplace list --json` answers `JSON.stringify(opts.marketplaces ?? [])`, or rejects with `new Error('offline')` when `opts.marketplacesFail === true`. Then add:

```ts
it('links an installed plugin through its marketplace file', async () => {
  const at = join(root, 'mk');
  put(join(at, '.claude-plugin', 'marketplace.json'), JSON.stringify({ plugins: [{ name: 'agent-sdk-dev', source: './plugins/agent-sdk-dev' }] }));
  const result = await load(deps(fakeExec([], { marketplaces: [{ name: 'claude-plugins-official', source: 'github', repo: 'anthropics/claude-plugins-official', installLocation: at }] })));
  expect(result.units.find((u) => u.id === `plugin:${ID}`)?.web).toBe('https://github.com/anthropics/claude-plugins-official/tree/HEAD/plugins/agent-sdk-dev');
  expect(result.notes).toEqual([]);
});
it('reads plugin.json for an installed plugin whose marketplace gives no link', async () => {
  const installPath = join(root, 'cache', 'agent-sdk-dev');
  put(join(installPath, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'agent-sdk-dev', homepage: 'https://example.com/sdk' }));
  const rows = [{ id: ID, version: '1.0.1', scope: 'user', enabled: true, installedAt: '2026-01-01T00:00:00Z', lastUpdated: '2026-01-01T00:00:00Z', installPath }];
  const result = await load(deps(fakeExec([], { rows })));
  expect(result.units.find((u) => u.id === `plugin:${ID}`)?.web).toBe('https://example.com/sdk');
});
it('a failed marketplace list is a note and the units still load', async () => {
  const result = await load(deps(fakeExec([], { marketplacesFail: true })));
  expect(result.notes).toEqual(['Marketplaces: offline']);
  expect(result.units.some((u) => u.id === `plugin:${ID}`)).toBe(true);
});
```

`deps(exec)` stands for the file's existing way to build `LoadDeps`; use it as the other tests do. Check that no existing test in the file now gets a `Marketplaces:` note.

`store.test.ts`:

```ts
it('keeps web in the available list, and reads an older record as missing', () => {
  const m = memento();
  const store = new CatalogStore(m);
  const row = { id: 'a@m', name: 'a', description: 'd', marketplace: 'm', web: 'https://github.com/o/a' };
  store.availableCache().set(5, [row]);
  expect(store.availableCache().get()).toEqual({ at: 5, list: [row] });
  m.data.set('context.available', { at: 5, list: [row] });
  expect(store.availableCache().get()).toBeUndefined();
});
```

`actions.test.ts` (build units with the file's existing helper, or as in Task 2's `web.test.ts`):

```ts
describe('linkToOpen', () => {
  it('gives the page of a plugin, and of a part through its plugin', () => {
    expect(linkToOpen([plugin, part], plugin.id)).toBe('https://github.com/JuliusBrussee/caveman');
    expect(linkToOpen([plugin, part], part.id)).toBe('https://github.com/JuliusBrussee/caveman');
  });
  it('gives nothing for an unknown unit, an own unit, or a page that is not https', () => {
    expect(linkToOpen([plugin], 'plugin:none@mk')).toBeUndefined();
    expect(linkToOpen([plugin, own], own.id)).toBeUndefined();
    for (const web of ['http://x.y', 'javascript:alert(1)', 'file:///etc/passwd']) expect(linkToOpen([{ ...plugin, web }], plugin.id)).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run `pnpm vitest run extensions/herd/src/context`.** Expected: FAIL on the new tests.

- [ ] **Step 3: Implement.**
  - `load`: add `listMarketplaces(deps.exec)` to the first `Promise.all`. An Error becomes the note `` `Marketplaces: ${message(error)}` `` and an empty list. `base.web = webSources(marketplaces, installed)`.
  - `store.ts`: `parseAvailableItem` keeps a string `web`. `set` writes `{ v: 2, at, list }`; `get` checks `v`. Name the number (`AVAILABLE_VERSION = 2`) and say why in a comment: rows carry `web`, and an older record is read again so the links show at once.
  - `actions.ts`: `linkToOpen`.
  - `panel.ts` `handle`: `case 'open-link'` calls `linkToOpen(this.latest.units, message.unitId)` (nothing when `latest` is undefined) and, for a result, `void vscode.env.openExternal(vscode.Uri.parse(url))`, as `agent-view-panel.ts` does.

- [ ] **Step 4: Run `pnpm vitest run extensions/herd/src/context && pnpm lint && pnpm typecheck`.** Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add extensions/herd/src/context
git commit -m "feat(herd): load plugin web pages and open them from the Context tab"
```

---

### Task 6: Docs and the full check

**Files:**
- Modify: `CHANGELOG.md` ("Unreleased"), `docs/superpowers/specs/2026-12-21-context-clarity-and-undo-design.md` (section 3), `extensions/herd/README.md` only if it describes the expanded row

- [ ] **Step 1: Add to `CHANGELOG.md` under "Unreleased", "New:"**

```markdown
- Context: the expanded row shows the User, Project and Local buttons on one line. The settings file path moved into the tooltip of each button.
- Context: the expanded row has a "Learn more" link to the plugin's page on the web. A skill, subagent or MCP server of a plugin shows the link of its plugin. Your own skills, subagents and MCP servers have no link.
```

"Breaking: none." stays: the webview messages and `Unit` are internal.

- [ ] **Step 2: In the 2026-12-21 spec, add one line at the top of section 3:** `Replaced on 2026-12-23 by 2026-12-23-context-scope-line-and-web-link-design.md: the three controls are on one line and the file path is in the tooltip.`

- [ ] **Step 3: Run `pnpm check`.** Expected: lint, typecheck, build, tests, extension tests and `check:bars` all pass. A failure in a file this plan did not touch is reported, not fixed here.

- [ ] **Step 4: Commit**

```bash
git add CHANGELOG.md docs/superpowers
git commit -m "docs(herd): Context scope line and web link"
```
