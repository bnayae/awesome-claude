// pnpm check:mod — the Fleet mod's own gate. CI cannot run it (it needs the `claude` command), so run
// it before a merge that touches claude-plugins/fleet. `claude plugin validate` reports TypeScript
// errors as warnings and still exits 0, so this script fails on any of them.
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const plugin = path.resolve(import.meta.dirname, '..', 'claude-plugins', 'fleet');

function run(args: readonly string[]): { status: number | null; out: string } {
  const r = spawnSync('claude', [...args], { encoding: 'utf8' });
  if (r.error !== undefined) {
    console.error(`Could not run \`claude\`: ${r.error.message}`);
    process.exit(1);
  }
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

const validate = run(['plugin', 'validate', plugin]);
const typeErrors = validate.out.split('\n').filter((l) => /error TS\d+/.test(l));
for (const line of typeErrors) console.error(line.trim());
if (validate.status !== 0 || typeErrors.length > 0) {
  console.error(`claude plugin validate: ${typeErrors.length > 0 ? `${String(typeErrors.length)} type error(s)` : 'failed'}`);
  process.exit(1);
}
console.log('claude plugin validate: no errors');

const tests = run(['plugin', 'test', plugin]);
process.stdout.write(tests.out.split('\n').filter((l) => /^\((pass|fail)\)| pass$| fail$/.test(l)).join('\n') + '\n');
process.exit(tests.status === 0 ? 0 : 1);
