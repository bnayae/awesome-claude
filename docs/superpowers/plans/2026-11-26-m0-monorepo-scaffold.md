# M0: Monorepo Scaffold Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A pnpm monorepo where `pnpm dev` opens an isolated VS Code window with a blank Fleet extension loaded, `pnpm check` is the quality gate, CI runs it, and spikes S1 to S10 have written results.

**Architecture:** pnpm workspaces with `extensions/*`, `packages/*`, `claude-plugins/*`. TypeScript project references (`tsc -b`) for typecheck. esbuild bundles each extension into one file, so `vsce package --no-dependencies` works with pnpm. Scripts are TypeScript run directly by Node (native type stripping).

**Tech Stack:** Node 24+, pnpm 12, TypeScript (strict), esbuild, vitest, `@vscode/test-cli` + `@vscode/test-electron`, `@vscode/vsce`, ESLint with typescript-eslint, GitHub Actions.

**Spec:** [docs/superpowers/specs/2026-11-26-claude-fleet-design.md](../specs/2026-11-26-claude-fleet-design.md). Milestone M0 in section 10, monorepo in section 9, spikes in section 11, docs in section 9a.

## Global Constraints

- Platforms: local macOS and Linux. No code that blocks Windows later: no hard-coded `/` path joins (use `node:path`), no shell strings for process calls (use argument arrays).
- VS Code engine: `^1.148.0`. Claude Code: 2.1.332 or later.
- TypeScript strict. No `any`, no `as unknown as`, no untyped casts. ESLint rule `@typescript-eslint/no-explicit-any: error`.
- Placeholder IDs until the product name is final: npm scope `@fleet/`, VS Code publisher `fleet-placeholder`, extension name `claude-fleet`, display name `Fleet (working name)`, command and setting prefix `fleet.`. Nothing is published.
- Dependencies: install the latest stable version at the time of the task, then pin the exact version in `package.json` (no `^`). Record the versions in the task's commit message.
- Docs change in the same commit as the behaviour they describe (spec 9a).
- Breaking public API changes get a `CHANGELOG.md` entry (none expected in M0).
- Before blaming code for a test failure, run `check-test-env`.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. User's normal VS Code window is already open when they run `pnpm dev`: the dev window must still open with the extension loaded (own `--user-data-dir` and `--extensions-dir`, `--new-window`). Test in Task 3.
2. Repository path contains spaces: every path reaches `code` as one argument. Test in Task 3.
3. `code` command not on PATH: `pnpm dev` exits with a clear message naming "Shell Command: Install 'code' command in PATH", not a stack trace. Test in Task 3.
4. A task list with `total: 0`, or `lastStepAt` in the future (clock skew): `deriveState` must not return `near` or `quiet` by accident. Test in Task 1.
5. Packaged VSIX with a workspace dependency: `@fleet/model` must be inlined in the bundle and the VSIX must hold no `node_modules`. Test in Task 4.

---

### Task 1: Workspace, tooling, and `packages/model` with `deriveState`

The workspace needs one real package to prove lint, typecheck, and tests run. `deriveState` is fully specified (spec 6.2, 7) and is needed in M1, so it is that package.

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `tsconfig.json`, `eslint.config.mjs`, `vitest.config.ts`, `.editorconfig`, `.nvmrc`
- Modify: `.gitignore` (add `node_modules/`, `dist/`, `out/`, `.dev/`, `*.vsix`, `.vscode-test/`)
- Create: `packages/model/package.json`, `packages/model/tsconfig.json`, `packages/model/src/index.ts`, `packages/model/src/agent.ts`, `packages/model/src/state.ts`
- Test: `packages/model/src/state.test.ts`

**Interfaces:**
- Produces, from `@fleet/model`:
  - `type AgentState = 'running' | 'near' | 'needs-you' | 'quiet' | 'shipped' | 'failed'`
  - `interface Agent`: exactly the fields in spec section 7.
  - `interface StateSettings { readonly quietAfterMs: number; readonly nearDoneRatio: number }`
  - `const DEFAULT_STATE_SETTINGS: StateSettings` = `{ quietAfterMs: 25_000, nearDoneRatio: 0.75 }`
  - `function deriveState(agent: Agent, now: number, settings?: StateSettings): AgentState`
- Root scripts (later tasks add to them): `lint` = `eslint .`, `typecheck` = `tsc -b`, `test` = `vitest run`, `check` = `pnpm lint && pnpm typecheck && pnpm test`.

- [ ] **Step 1: Create root workspace files**

`package.json`: `"private": true`, `"type": "module"`, `"packageManager": "pnpm@12.23.0"`, `"engines": { "node": ">=24" }`, the four scripts above. `pnpm-workspace.yaml` packages: `extensions/*`, `packages/*`, `claude-plugins/*`. `tsconfig.base.json`: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `module`/`moduleResolution` `NodeNext`, `target` `ES2023`, `composite: true`, `declaration: true`. Root `tsconfig.json` has `files: []` and a `references` list. `eslint.config.mjs`: typescript-eslint `strictTypeChecked`, `no-explicit-any: error`, ignores `dist`, `out`, `.dev`, `.superpowers`, `docs`. `.nvmrc`: `24`.

- [ ] **Step 2: Install dev dependencies**

Run: `pnpm add -D -w typescript eslint typescript-eslint @eslint/js vitest @types/node --save-exact`
Expected: lockfile created, exit 0.

- [ ] **Step 3: Write the failing tests**

`packages/model/src/state.test.ts`, with a helper `agent(overrides)` that returns a valid running `Agent` (`startedAt: 0`, `lastStepAt: 1_000`, `toolCalls: 0`, `errors: 0`, `recentSteps: []`, `activity: []`, other required fields filled):

```ts
const now = 10_000;
test('running by default', () => expect(deriveState(agent({}), now)).toBe('running'));
test('needs-you when a question is set', () =>
  expect(deriveState(agent({ question: 'Allow Bash(npm audit)?', waitingSince: 5_000 }), now)).toBe('needs-you'));
test('needs-you wins over quiet', () =>
  expect(deriveState(agent({ question: 'q', lastStepAt: 0 }), 60_000)).toBe('needs-you'));
test('quiet at exactly 25s without a step', () =>
  expect(deriveState(agent({ lastStepAt: now - 25_000 }), now)).toBe('quiet'));
test('not quiet at 24.999s', () =>
  expect(deriveState(agent({ lastStepAt: now - 24_999 }), now)).toBe('running'));
test('near at 75% of tasks', () =>
  expect(deriveState(agent({ tasks: { done: 3, total: 4 } }), now)).toBe('near'));
test('running at 74%', () =>
  expect(deriveState(agent({ tasks: { done: 74, total: 100 } }), now)).toBe('running'));
test('quiet wins over near', () =>
  expect(deriveState(agent({ tasks: { done: 4, total: 4 }, lastStepAt: 0 }), 30_000)).toBe('quiet'));
test('task list with total 0 is not near', () =>
  expect(deriveState(agent({ tasks: { done: 0, total: 0 } }), now)).toBe('running'));
test('lastStepAt in the future is not quiet', () =>
  expect(deriveState(agent({ lastStepAt: now + 60_000 }), now)).toBe('running'));
test('shipped when ended without failReason', () =>
  expect(deriveState(agent({ endedAt: 9_000 }), now)).toBe('shipped'));
test('failed when ended with failReason', () =>
  expect(deriveState(agent({ endedAt: 9_000, failReason: 'tsc: 4 type errors' }), now)).toBe('failed'));
test('ended wins over question', () =>
  expect(deriveState(agent({ endedAt: 9_000, question: 'q' }), now)).toBe('shipped'));
test('custom quiet setting', () =>
  expect(deriveState(agent({ lastStepAt: now - 5_000 }), now, { quietAfterMs: 5_000, nearDoneRatio: 0.75 })).toBe('quiet'));
```

- [ ] **Step 4: Run tests to verify they fail**

Run: `pnpm test`
Expected: FAIL, `deriveState` not exported.

- [ ] **Step 5: Implement `Agent` in `agent.ts` and `deriveState` in `state.ts`**

Precedence: ended (shipped or failed) > needs-you > quiet > near > running. Quiet uses `now - lastStepAt >= quietAfterMs`, so a future `lastStepAt` gives a negative gap and is not quiet. Near needs `tasks.total > 0`. Export all from `index.ts`.

- [ ] **Step 6: Run the gate**

Run: `pnpm check`
Expected: lint 0 problems, `tsc -b` exit 0, 14 tests pass.

- [ ] **Step 7: Commit**

```bash
git add package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json tsconfig.json eslint.config.mjs vitest.config.ts .editorconfig .nvmrc .gitignore packages/model
git commit -m "build: pnpm workspace with lint, typecheck, test gate and model deriveState"
```

---

### Task 2: Blank Fleet extension with bundling and an integration test

**Files:**
- Create: `extensions/claude-fleet/package.json`, `extensions/claude-fleet/tsconfig.json`, `extensions/claude-fleet/esbuild.mjs`, `extensions/claude-fleet/src/extension.ts`, `extensions/claude-fleet/.vscode-test.mjs`, `extensions/claude-fleet/.vscodeignore`
- Test: `extensions/claude-fleet/test/activation.test.ts`
- Modify: root `tsconfig.json` (add reference), root `package.json` (add `build`, `test:ext`; `check` becomes `pnpm lint && pnpm typecheck && pnpm build && pnpm test && pnpm test:ext`)

**Interfaces:**
- Consumes: `@fleet/model` (workspace dependency, `"workspace:*"`).
- Produces:
  - Extension ID `fleet-placeholder.claude-fleet`.
  - `extensions/claude-fleet/package.json` scripts: `build` (esbuild once), `watch` (esbuild `--watch`), `test` (`vscode-test`).
  - Bundle output `extensions/claude-fleet/dist/extension.js`, CommonJS, `external: ['vscode']`, all other imports inlined.
  - Root scripts: `build` = `pnpm -r --filter "./extensions/*" run build`, `test:ext` = `pnpm -r --filter "./extensions/*" run test`.

- [ ] **Step 1: Create the extension manifest**

`package.json`: `name: claude-fleet`, `publisher: fleet-placeholder`, `displayName: Fleet (working name)`, `version: 0.0.1`, `private: true`, `engines.vscode: ^1.148.0`, `main: ./dist/extension.js`, `activationEvents: ["onStartupFinished"]`, no `contributes` yet. Dev dependencies: `@types/vscode` (pinned to 1.148.x), `esbuild`, `@vscode/test-cli`, `@vscode/test-electron`, `mocha` types as required by test-cli.

- [ ] **Step 2: Write the failing integration test**

`test/activation.test.ts`:

```ts
import * as assert from 'node:assert';
import * as vscode from 'vscode';

suite('activation', () => {
  test('extension is present and activates', async () => {
    const ext = vscode.extensions.getExtension('fleet-placeholder.claude-fleet');
    assert.ok(ext, 'extension not found');
    await ext.activate();
    assert.strictEqual(ext.isActive, true);
  });
  test('activation opens no Fleet tab by itself', async () => {
    // VS Code may show its own welcome tab, so only Fleet-owned tabs are checked.
    const labels = vscode.window.tabGroups.all.flatMap(g => g.tabs).map(t => t.label);
    assert.ok(!labels.some(l => /fleet|agents/i.test(l)), `unexpected tabs: ${labels.join(', ')}`);
  });
});
```

`.vscode-test.mjs`: `files: 'out/test/**/*.test.js'`, `version: '1.148.0'`, `launchArgs: ['--disable-extensions']`. Tests compile with `tsc` to `out/`.

- [ ] **Step 3: Run to verify it fails**

Run: `pnpm --filter claude-fleet test`
Expected: FAIL, `extension not found` or missing `dist/extension.js`.

- [ ] **Step 4: Implement `activate(context: vscode.ExtensionContext): void` and `deactivate(): void` in `src/extension.ts`, and `esbuild.mjs`**

`activate` does nothing visible yet. It imports `DEFAULT_STATE_SETTINGS` from `@fleet/model` and logs it to an output channel named `Fleet`, so the bundle proves the workspace dependency is inlined. `esbuild.mjs` takes `--watch` and `--production` (minify, no sourcemap).

- [ ] **Step 5: Run the gate**

Run: `pnpm check`
Expected: all green, 2 extension tests pass. If the extension test cannot start because a VS Code instance is running, follow `check-test-env` first.

- [ ] **Step 6: Commit**

```bash
git add extensions/claude-fleet tsconfig.json package.json pnpm-lock.yaml
git commit -m "feat(extension): blank Fleet extension bundled with esbuild and activation test"
```

---

### Task 3: `pnpm dev` with an isolated dev host and a sandbox

**Files:**
- Create: `scripts/dev.ts`, `scripts/lib/code-args.ts`, `scripts/lib/sandbox.ts`, `scripts/lib/find-code.ts`, `scripts/tsconfig.json`
- Create: `.vscode/launch.json` ("Run Fleet" config, `preLaunchTask` watch), `.vscode/tasks.json`
- Test: `scripts/lib/code-args.test.ts`, `scripts/lib/sandbox.test.ts`, `scripts/lib/find-code.test.ts`
- Modify: root `package.json` (`"dev": "node scripts/dev.ts"`), root `tsconfig.json` (reference `scripts`)

Do not stage the owner's existing `.vscode/settings.json`.

**Interfaces:**
- Produces:
  - `interface CodeLaunch { readonly codeCli: string; readonly repoRoot: string; readonly extensionDirs: readonly string[]; readonly workspaceFile: string }`
  - `function buildCodeArgs(launch: CodeLaunch): string[]`
  - `function ensureSandbox(root: string): Promise<{ workspaceFile: string; repos: readonly string[] }>`: creates `<root>/api`, `<root>/web`, `<root>/infra`, each a git repo with one commit on `main`, and `<root>/fleet-sandbox.code-workspace` listing the three folders. Idempotent.
  - `function findCodeCli(pathEnv: string | undefined, exists: (p: string) => boolean): string | null`
  - CLI: `pnpm dev [--only <extension-folder-name>]`.

- [ ] **Step 1: Write the failing tests**

```ts
// code-args.test.ts
const launch = { codeCli: '/usr/local/bin/code', repoRoot: '/Users/me/My Repos/fleet',
  extensionDirs: ['/Users/me/My Repos/fleet/extensions/claude-fleet'], workspaceFile: '/Users/me/My Repos/fleet/.dev/sandbox/fleet-sandbox.code-workspace' };
test('isolates user data and extensions under .dev', () => {
  const args = buildCodeArgs(launch);
  expect(args).toContain('--new-window');
  expect(args).toContain('--user-data-dir=/Users/me/My Repos/fleet/.dev/user-data');
  expect(args).toContain('--extensions-dir=/Users/me/My Repos/fleet/.dev/extensions');
});
test('one --extensionDevelopmentPath per extension, path with spaces kept whole', () => {
  const args = buildCodeArgs({ ...launch, extensionDirs: ['/a b/ext1', '/a b/ext2'] });
  expect(args.filter(a => a.startsWith('--extensionDevelopmentPath='))).toEqual([
    '--extensionDevelopmentPath=/a b/ext1', '--extensionDevelopmentPath=/a b/ext2']);
});
test('workspace file is the last argument', () =>
  expect(buildCodeArgs(launch).at(-1)).toBe(launch.workspaceFile));

// find-code.test.ts
test('finds code on PATH', () =>
  expect(findCodeCli('/x:/usr/local/bin', p => p === '/usr/local/bin/code')).toBe('/usr/local/bin/code'));
test('returns null when missing', () => expect(findCodeCli('/x', () => false)).toBeNull());
test('returns null for undefined PATH', () => expect(findCodeCli(undefined, () => true)).toBeNull());

// sandbox.test.ts (uses a temp dir from node:fs/promises mkdtemp)
test('creates three git repos and a workspace file', async () => {
  const { workspaceFile, repos } = await ensureSandbox(tmp);
  expect(repos.map(r => path.basename(r))).toEqual(['api', 'web', 'infra']);
  for (const r of repos) expect(execFileSync('git', ['-C', r, 'branch', '--show-current']).toString().trim()).toBe('main');
  expect(JSON.parse(readFileSync(workspaceFile, 'utf8')).folders).toHaveLength(3);
});
test('is idempotent', async () => { await ensureSandbox(tmp); await expect(ensureSandbox(tmp)).resolves.toBeDefined(); });
```

The sandbox test sets `GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME`, `GIT_COMMITTER_EMAIL` for its git calls, so it does not depend on the machine's git config.

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm test scripts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement the three library functions**

Use `node:path` for every join, `execFile`/`spawn` with argument arrays, never a shell string. Sandbox root is `<repo>/.dev/sandbox`.

- [ ] **Step 4: Implement `scripts/dev.ts`**

Order: find `code` (on `null`, print `"'code' command not found. In VS Code run: Shell Command: Install 'code' command in PATH"` and exit 1); run each selected extension's `watch` script as a child process; wait for the first build of each (`dist/extension.js` exists); `ensureSandbox`; spawn `code` with `buildCodeArgs`; on Ctrl+C stop the watchers. `--only <name>` selects one folder under `extensions/`.

- [ ] **Step 5: Run the gate and a manual check**

Run: `pnpm check`
Expected: green, 8 new script tests pass.

Run, with the owner's normal VS Code window open: `pnpm dev`
Expected: a second window titled with `fleet-sandbox` opens, the Output panel has a `Fleet` channel showing the default state settings. Edit `src/extension.ts`, run "Developer: Reload Window" in the dev window, and see the change.

- [ ] **Step 6: Commit**

```bash
git add scripts .vscode/launch.json .vscode/tasks.json package.json tsconfig.json
git commit -m "build: pnpm dev launches an isolated VS Code dev host with a sandbox workspace"
```

---

### Task 4: Packaging and documentation skeleton

**Files:**
- Create: `scripts/package.ts`, `scripts/lib/vsix-check.ts`
- Test: `scripts/lib/vsix-check.test.ts`
- Create: `README.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, `extensions/claude-fleet/README.md`, `extensions/claude-fleet/CHANGELOG.md`, `extensions/claude-fleet/LICENSE` (copy of root), `LICENSE` (MIT, owner may change)
- Modify: root `package.json` (`"package": "node scripts/package.ts"`)

**Interfaces:**
- Produces:
  - `function checkVsixEntries(entries: readonly string[]): { ok: boolean; problems: string[] }`. Rules: must contain `extension/dist/extension.js` and `extension/package.json`; must not contain any entry with `node_modules/`, `/src/`, `/test/`, or `.map` when built with `--production`.
  - `pnpm package`: builds each extension with `--production`, runs `vsce package --no-dependencies --out dist/`, lists the VSIX entries (`vsce ls` or unzip listing via `yauzl`), runs `checkVsixEntries`, exits 1 on problems.

- [ ] **Step 1: Write the failing tests**

```ts
test('accepts a clean bundle', () =>
  expect(checkVsixEntries(['extension/package.json', 'extension/dist/extension.js', 'extension/README.md'])).toEqual({ ok: true, problems: [] }));
test('rejects node_modules', () =>
  expect(checkVsixEntries(['extension/package.json', 'extension/dist/extension.js', 'extension/node_modules/@fleet/model/index.js']).ok).toBe(false));
test('rejects a missing bundle', () =>
  expect(checkVsixEntries(['extension/package.json']).problems).toContain('missing extension/dist/extension.js'));
test('rejects sources and source maps', () =>
  expect(checkVsixEntries(['extension/package.json', 'extension/dist/extension.js', 'extension/src/extension.ts', 'extension/dist/extension.js.map']).problems).toHaveLength(2));
```

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm test scripts/lib/vsix-check`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `checkVsixEntries` and `scripts/package.ts`**

Add `@vscode/vsce` as a pinned dev dependency at the root.

- [ ] **Step 4: Write the docs skeleton**

- `README.md`: one paragraph on what Fleet is, the "better together, useful alone" line from spec goal 4a, status "M0: scaffold, not usable yet", contributor quick start (`pnpm install`, `pnpm dev`, `pnpm check`), links to the spec and research.
- `CONTRIBUTING.md`: workspace layout from spec section 9, the commands table, the Definition of Done (`pnpm check` green, docs updated in the same change, `CHANGELOG.md` for breaking API changes).
- `extensions/claude-fleet/README.md`: shown on the Marketplace later. For now: working name, status, and "nothing is sent off your machine".
- `CHANGELOG.md` files: `## Unreleased` with "Initial scaffold".

- [ ] **Step 5: Run packaging and the gate**

Run: `pnpm package`
Expected: `dist/claude-fleet-0.0.1.vsix` exists, check prints no problems, exit 0.

Run: `pnpm check`
Expected: green.

- [ ] **Step 6: Commit**

```bash
git add scripts package.json pnpm-lock.yaml README.md CONTRIBUTING.md CHANGELOG.md LICENSE extensions/claude-fleet
git commit -m "build: pnpm package with VSIX content check, and docs skeleton"
```

---

### Task 5: CI

**Files:**
- Create: `.github/workflows/ci.yml`

**Interfaces:**
- Consumes: root scripts `check`, `package`.

- [ ] **Step 1: Write the workflow**

Matrix `os: [ubuntu-latest, macos-latest]`. Steps: checkout, `pnpm/action-setup` (version from `packageManager`), `actions/setup-node` with `node-version-file: .nvmrc` and pnpm cache, `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test`, then extension tests: on Linux `xvfb-run -a pnpm test:ext`, on macOS `pnpm test:ext`, then `pnpm package`. Upload `dist/*.vsix` as an artifact from the Linux job. Set git identity env vars for the sandbox test.

- [ ] **Step 2: Validate the workflow locally**

Run: `actionlint .github/workflows/ci.yml` (install with `brew install actionlint` if missing).
Expected: no output, exit 0.

- [ ] **Step 3: Commit**

```bash
git add .github/workflows/ci.yml
git commit -m "ci: run the check gate and packaging on macOS and Linux"
```

The first real run happens when the owner pushes the branch. Report that CI was validated with `actionlint` only, not run.

---

### Task 6: Spikes S1 to S10

Each spike answers one question from spec section 11 and writes `docs/spikes/S<n>-<slug>.md` with: Question, Method, Result (with command output or screenshots), Decision (which spec branch applies), Date and versions. Spike code is throwaway and lives under `.dev/spikes/` (ignored by git). No spike changes the owner's real Claude Code or VS Code configuration without asking first: say what will change and how to undo it, and wait for a yes.

Spikes marked **owner** need the owner at the keyboard. Prepare the exact steps, run what can run without them, and ask once for the rest.

**Files:**
- Create: `docs/spikes/README.md` (index table: spike, question, result, decision), `docs/spikes/S1-…md` to `docs/spikes/S10-…md`

| Spike | Method | Who |
|---|---|---|
| S1 open session outside window | In a VS Code window on repo A with the official extension, open `vscode://anthropic.claude-code/open?session=<id of a session in repo B>`. Note what opens. | owner |
| S2 plugin `http` hooks | Local plugin in `.dev/spikes/s2` with one `SessionStart` hook of type `http` to a 20-line Node listener. Load with `claude --plugin-dir`. Also read `claude plugin validate` output. | agent |
| S3 hooks in Desktop and official chat | Same plugin as S2 (command hook if S2 failed) installed at user level, start one session in Desktop and one in the official VS Code chat, check the listener log. | owner |
| S4 two dev extensions with a dependency | Temporary `.dev/spikes/s4-addon` extension with `extensionDependencies: ["fleet-placeholder.claude-fleet"]`, launch both with `buildCodeArgs`. Check both activate and reload order. | agent |
| S5 mod runs `code --open-url` | Minimal mod under the plugin-authoring mods folder with a button that runs `code --open-url vscode://fleet-placeholder.claude-fleet/agents`, plus a URI handler stub in the spike extension. | owner |
| S6 mod reaches a local service | Same mod: start the S2 listener with the mod process API, then send it a request. | agent, owner confirms |
| S7 answer another session's question | Read hook docs for `PermissionRequest` decisions and SDK and CLI options. Try a `PermissionRequest` hook that waits for a local answer file. | agent |
| S8 stop another session or a subagent | Read docs for `claude stop`, `attach`, SDK `stopTask`. Try on a background session and an interactive one. | agent |
| S9 extension-only coverage | With permission, a temporary user-level `SessionStart` command hook that appends to `.dev/spikes/s9.log` for one working day. Compare with `claude agents --json --all` snapshots taken every 5 minutes. Report the share of sessions seen without hooks. Remove the hook after. | owner approves, runs a day |
| S10 one plugin with mod and hooks | Plugin with `hooks/hooks.json` holding both `modules` and a classic `SessionStart` hook. `claude plugin validate`, then load it. Also list which mod events (`session.start`, `tool.call`, `turn.step`, `ui.ask`) could replace hooks. | agent |

- [ ] **Step 1: Run agent spikes S2, S4, S7, S8, S10 and write their docs**
- [ ] **Step 2: Prepare owner steps for S1, S3, S5, S6, S9 in one message, run them with the owner, write their docs**
- [ ] **Step 3: Write `docs/spikes/README.md` index and list every spec section whose branch changed**
- [ ] **Step 4: Commit**

```bash
git add docs/spikes
git commit -m "docs: spike results S1 to S10"
```

- [ ] **Step 5: Bring spike results to the owner before the M1 plan**

Any result that takes a "no" branch in spec section 11 changes M1. Report them first.

---

## M0 done when

- `pnpm check` is green locally on macOS (fresh output shown).
- `pnpm dev` opens the isolated dev window while the owner's own VS Code is open.
- `pnpm package` produces a VSIX that passes the content check.
- CI workflow passes `actionlint`.
- `docs/spikes/` holds S1 to S10 with decisions, or names the spikes still waiting for the owner.
