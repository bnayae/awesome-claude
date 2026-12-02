// pnpm package: production-build each extension, package it as a VSIX in dist/, and check its contents.
// pnpm package --pre-release: the same, marked for the Marketplace pre-release channel (publish.yml publishes release packages).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import yauzl from 'yauzl';
import { checkBundle, checkVsixEntries } from './lib/vsix-check.ts';
import { vscePackageArgs } from './lib/vsce-args.ts';

const repoRoot = path.resolve(import.meta.dirname, '..');
const extensionsRoot = path.join(repoRoot, 'extensions');
const outDir = path.join(repoRoot, 'dist');
const vsce = path.join(repoRoot, 'node_modules', '.bin', 'vsce');
const preRelease = process.argv.includes('--pre-release');

function listEntries(vsixFile: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    yauzl.open(vsixFile, { lazyEntries: true }, (openError, zip) => {
      if (openError !== null) {
        reject(openError);
        return;
      }
      const names: string[] = [];
      zip.on('entry', (entry: yauzl.Entry) => {
        names.push(entry.fileName);
        zip.readEntry();
      });
      zip.on('end', () => {
        resolve(names);
      });
      zip.on('error', reject);
      zip.readEntry();
    });
  });
}

interface Manifest {
  readonly name: string;
  readonly version: string;
  /** Files this extension's VSIX must contain, from `fleet.vsixRequires` in its package.json. */
  readonly vsixRequires: readonly string[];
}

function readManifest(file: string): Manifest {
  const json: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (typeof json !== 'object' || json === null || !('name' in json) || !('version' in json) || typeof json.name !== 'string' || typeof json.version !== 'string') {
    throw new Error(`${file}: name and version are required`);
  }
  const fleet = 'fleet' in json && typeof json.fleet === 'object' && json.fleet !== null ? json.fleet : {};
  const raw = 'vsixRequires' in fleet && Array.isArray(fleet.vsixRequires) ? fleet.vsixRequires : [];
  return { name: json.name, version: json.version, vsixRequires: raw.filter((x): x is string => typeof x === 'string') };
}

async function packageExtension(dir: string): Promise<boolean> {
  const manifest = readManifest(path.join(dir, 'package.json'));
  const vsixFile = path.join(outDir, `${manifest.name}-${manifest.version}.vsix`);
  execFileSync('node', ['esbuild.mjs', '--production'], { cwd: dir, stdio: 'inherit' });
  execFileSync(vsce, vscePackageArgs(vsixFile, preRelease), {
    cwd: dir,
    stdio: 'inherit',
  });
  const entries = checkVsixEntries(await listEntries(vsixFile), manifest.vsixRequires);
  const problems = [...entries.problems, ...checkBundle(readFileSync(path.join(dir, 'dist', 'extension.js'), 'utf8'))];
  const ok = problems.length === 0;
  for (const p of problems) console.error(`${path.basename(vsixFile)}: ${p}`);
  if (ok) console.log(`${path.basename(vsixFile)}: content check passed`);
  return ok;
}

mkdirSync(outDir, { recursive: true });
const dirs = readdirSync(extensionsRoot, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(path.join(extensionsRoot, d.name, 'package.json')))
  .map((d) => path.join(extensionsRoot, d.name));

let allOk = true;
for (const dir of dirs) allOk = (await packageExtension(dir)) && allOk;
process.exit(allOk ? 0 : 1);
