// Spike S15: does a local-scope `enabledPlugins` entry override the user-scope entry per entry?
// Run: node scripts/spikes/s15-scope-merge.ts
// Read-only on real files. Writes only inside a temp repository, deleted at the end.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

interface Row {
  id: string;
  scope: string;
  enabled: boolean;
  projectEnabled: boolean | undefined;
  hasProjectPath: boolean;
}

function parseRows(json: string): Row[] {
  const data: unknown = JSON.parse(json);
  if (!Array.isArray(data)) throw new Error('plugin list is not an array');
  const rows: Row[] = [];
  const items: unknown[] = data;
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue;
    const id: unknown = Reflect.get(item, 'id');
    const scope: unknown = Reflect.get(item, 'scope');
    const enabled: unknown = Reflect.get(item, 'enabled');
    const projectEnabled: unknown = Reflect.get(item, 'projectEnabled');
    if (typeof id !== 'string' || typeof scope !== 'string' || typeof enabled !== 'boolean') continue;
    rows.push({
      id,
      scope,
      enabled,
      projectEnabled: typeof projectEnabled === 'boolean' ? projectEnabled : undefined,
      hasProjectPath: typeof Reflect.get(item, 'projectPath') === 'string',
    });
  }
  return rows;
}

function listIn(cwd: string): Row[] {
  return parseRows(execFileSync('claude', ['plugin', 'list', '--json'], { cwd, encoding: 'utf8' }));
}

function show(label: string, rows: readonly Row[], ids: readonly string[]): void {
  console.log(`\n${label}`);
  for (const id of ids) {
    for (const r of rows.filter((x) => x.id === id)) {
      console.log(
        `  ${id}  scope=${r.scope} enabled=${String(r.enabled)} projectEnabled=${String(r.projectEnabled)} projectPath=${String(r.hasProjectPath)}`,
      );
    }
  }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 's15-'));
try {
  execFileSync('git', ['init', '-q', tmp]);
  const before = listIn(tmp);
  const enabledUser = before.filter((r) => r.scope === 'user' && r.enabled && r.id.endsWith('@claude-plugins-official'));
  const [picked, other1, other2] = enabledUser.map((r) => r.id);
  if (picked === undefined || other1 === undefined || other2 === undefined) {
    throw new Error('need three user-enabled plugins from claude-plugins-official');
  }
  const ids = [picked, other1, other2];
  show('Before (no settings.local.json):', before, ids);

  fs.mkdirSync(path.join(tmp, '.claude'));
  fs.writeFileSync(
    path.join(tmp, '.claude', 'settings.local.json'),
    `${JSON.stringify({ enabledPlugins: { [picked]: false } }, null, 2)}\n`,
  );
  const after = listIn(tmp);
  show(`After (local: {"${picked}": false}):`, after, ids);

  const effective = (id: string): boolean[] => after.filter((r) => r.id === id).map((r) => r.enabled);
  const perEntry = effective(picked).every((e) => !e) && [other1, other2].every((id) => effective(id).every((e) => e));
  console.log(`\nVerdict: ${perEntry ? 'per entry (picked false, others true)' : 'NOT per entry'}`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
