// pnpm dev [--only <extension-folder-name>]
// Watch-builds the extensions, then opens an isolated VS Code dev window on a sandbox workspace.
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { buildCodeArgs } from './lib/code-args.ts';
import { findCodeCli } from './lib/find-code.ts';
import { ensureSandbox } from './lib/sandbox.ts';

const repoRoot = path.resolve(import.meta.dirname, '..');
const extensionsRoot = path.join(repoRoot, 'extensions');

function selectExtensions(only: string | undefined): string[] {
  const all = readdirSync(extensionsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(path.join(extensionsRoot, d.name, 'package.json')))
    .map((d) => d.name);
  if (only === undefined) return all.map((name) => path.join(extensionsRoot, name));
  if (!all.includes(only)) {
    console.error(`Unknown extension "${only}". Known: ${all.join(', ')}`);
    process.exit(1);
  }
  return [path.join(extensionsRoot, only)];
}

async function waitForFile(file: string, timeoutMs: number): Promise<void> {
  const start = Date.now();
  while (!existsSync(file)) {
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${file}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { only: { type: 'string' } } });

  const codeCli = findCodeCli(process.env['PATH'], existsSync);
  if (codeCli === null) {
    console.error("'code' command not found. In VS Code run: Shell Command: Install 'code' command in PATH");
    process.exit(1);
  }

  const extensionDirs = selectExtensions(values.only);
  const watchers: ChildProcess[] = extensionDirs.map((cwd) =>
    spawn('pnpm', ['run', 'watch'], { cwd, stdio: 'inherit' }),
  );
  const stop = (): void => {
    for (const w of watchers) w.kill();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  await Promise.all(extensionDirs.map((dir) => waitForFile(path.join(dir, 'dist', 'extension.js'), 60_000)));
  const { workspaceFile } = await ensureSandbox(path.join(repoRoot, '.dev', 'sandbox'));

  const args = buildCodeArgs({ codeCli, repoRoot, extensionDirs, workspaceFile });
  spawn(codeCli, args, { stdio: 'inherit' });
  console.log('Dev window opening. After a rebuild, run "Developer: Reload Window" in it. Ctrl+C stops the watchers.');
}

await main();
