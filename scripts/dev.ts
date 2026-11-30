// pnpm dev [--only <extension-folder-name>]
// Builds the packages, watch-builds the extensions, starts a fleet service with the fake source,
// then opens an isolated VS Code dev window on a sandbox workspace.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { buildCodeArgs } from './lib/code-args.ts';
import { findCodeCli } from './lib/find-code.ts';
import { ensureSandbox } from './lib/sandbox.ts';
import { waitForFile } from './lib/wait-for-file.ts';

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

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { only: { type: 'string' } } });

  const codeCli = findCodeCli(process.env['PATH'], existsSync);
  if (codeCli === null) {
    console.error("'code' command not found. In VS Code run: Shell Command: Install 'code' command in PATH");
    process.exit(1);
  }

  const extensionDirs = selectExtensions(values.only);
  try {
    // Extensions copy the bundled service at build time, so the packages build first.
    execFileSync('pnpm', ['-r', '--filter', './packages/*', '--if-present', 'run', 'build'], { cwd: repoRoot, stdio: 'inherit' });
  } catch {
    console.error('Building the packages failed. See the output above.');
    process.exit(1);
  }
  const sandboxRoot = path.join(repoRoot, '.dev', 'sandbox');
  // The dev window, the fake service, and any `claude --plugin-dir` session you start share this home.
  const fleetHomeDir = path.join(repoRoot, '.dev', 'fleet-home');
  let service: ChildProcess | undefined;
  // Remove old bundles so the window never opens on a stale or broken build.
  for (const dir of extensionDirs) rmSync(path.join(dir, 'dist', 'extension.js'), { force: true });

  let stopping = false;
  const watchers: ChildProcess[] = extensionDirs.map((cwd) => {
    const watcher = spawn('pnpm', ['run', 'watch'], { cwd, stdio: 'inherit' });
    watcher.on('error', (error) => {
      fail(`Could not start the build watcher in ${cwd}: ${error.message}`);
    });
    watcher.on('exit', (code) => {
      if (!stopping) console.error(`Build watcher in ${cwd} exited (code ${String(code)}). Rebuilds stopped.`);
    });
    return watcher;
  });
  const stopWatchers = (): void => {
    stopping = true;
    for (const w of watchers) w.kill();
    service?.kill();
  };
  const fail = (message: string): never => {
    stopWatchers();
    console.error(message);
    process.exit(1);
  };
  const stop = (): void => {
    stopWatchers();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  try {
    await Promise.all(
      extensionDirs.map((dir, i) =>
        waitForFile(path.join(dir, 'dist', 'extension.js'), {
          timeoutMs: 60_000,
          intervalMs: 200,
          exists: existsSync,
          watcherAlive: () => watchers[i]?.exitCode === null,
        }),
      ),
    );
    const { workspaceFile } = await ensureSandbox(sandboxRoot);
    const devEnv = { ...process.env, FLEET_HOME: fleetHomeDir };
    service = spawn(process.execPath, [path.join(repoRoot, 'packages', 'fleet-service', 'dist', 'fleet-service.cjs'), '--fake'], {
      env: { ...devEnv, FLEET_FAKE_ROOT: sandboxRoot },
      stdio: 'inherit',
    });
    service.on('error', (error) => {
      fail(`Could not start the fleet service: ${error.message}`);
    });
    const args = buildCodeArgs({ codeCli, repoRoot, extensionDirs, workspaceFile, tempRoot: tmpdir() });
    const code = spawn(codeCli, args, { stdio: 'inherit', env: devEnv });
    code.on('error', (error) => {
      fail(`Could not start ${codeCli}: ${error.message}`);
    });
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
  console.log('Dev window opening. After a rebuild, run "Developer: Reload Window" in it. Ctrl+C stops the watchers and the service.');
  console.log(`To report a real Claude session to this dev service, run:\n  FLEET_HOME=${fleetHomeDir} claude --plugin-dir ${path.join(repoRoot, 'claude-plugins', 'fleet')}\nThen type /fleet in that session to open the Fleet pane.`);
}

await main();
