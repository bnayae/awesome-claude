// node scripts/release-check.ts <tag>: the publish workflow's gate. Exits 1, naming each problem,
// unless the tag names the version every published extension carries (scripts/lib/release-tag.ts).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { releaseProblems, type ReleaseManifest } from './lib/release-tag.ts';

/** The extensions a v* tag publishes. example-addon is a template and is never published. */
export const PUBLISHED = ['claude-fleet', 'claude-context'] as const;

const repoRoot = path.resolve(import.meta.dirname, '..');

function readManifest(name: string): ReleaseManifest {
  const json: unknown = JSON.parse(readFileSync(path.join(repoRoot, 'extensions', name, 'package.json'), 'utf8'));
  if (typeof json !== 'object' || json === null || !('version' in json) || typeof json.version !== 'string') {
    throw new Error(`extensions/${name}/package.json: version is required`);
  }
  return { name, version: json.version };
}

const tag = process.argv[2] ?? '';
const problems = releaseProblems(tag, PUBLISHED.map(readManifest));
for (const p of problems) console.error(p);
if (problems.length === 0) console.log(`${tag}: may publish ${PUBLISHED.join(', ')}`);
process.exit(problems.length === 0 ? 0 : 1);
