// pnpm package: production-build each extension, package it as a VSIX in dist/, and check its contents.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import yauzl from 'yauzl';
import { checkBundle, checkVsixEntries } from './lib/vsix-check.ts';

const repoRoot = path.resolve(import.meta.dirname, '..');
const extensionsRoot = path.join(repoRoot, 'extensions');
const outDir = path.join(repoRoot, 'dist');
const vsce = path.join(repoRoot, 'node_modules', '.bin', 'vsce');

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

async function packageExtension(dir: string): Promise<boolean> {
  const manifest = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as { name: string; version: string };
  const vsixFile = path.join(outDir, `${manifest.name}-${manifest.version}.vsix`);
  execFileSync('node', ['esbuild.mjs', '--production'], { cwd: dir, stdio: 'inherit' });
  // Workspace dependencies are bundled by esbuild, so vsce must not try to resolve node_modules.
  execFileSync(vsce, ['package', '--no-dependencies', '--allow-missing-repository', '--out', vsixFile], {
    cwd: dir,
    stdio: 'inherit',
  });
  const entries = checkVsixEntries(await listEntries(vsixFile));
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
