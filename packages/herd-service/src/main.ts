// Entry of the bundled herd service: `node herd-service.cjs [--fake]`.
import { execFileRunner, type Exec } from '@herd/claude-cli';
import { gitRunner } from '@herd/git';
import { herdHome } from './discovery.js';
import { startFakeSource } from './fake-source.js';
import { legacyHome, migrateLegacyHome } from './legacy-home.js';
import { startServer } from './server.js';

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  // Another live service owns this home: startServer throws and this process leaves quietly.
  const home = herdHome(process.env);
  // Only the real home moves: tests and dev set HERD_HOME. This runs before anything creates the home folder.
  if (!process.env['HERD_HOME']) {
    const moved = migrateLegacyHome(home, legacyHome(), isAlive);
    if (moved === 'moved' || moved === 'busy') console.error(`[herd-service] data folder: ${moved === 'moved' ? 'moved from' : 'not moved yet from'} ~/.claude-fleet`);
  }
  const claude = process.env['HERD_CLAUDE'] ?? 'claude';
  const exec: Exec = (_file, args) => execFileRunner(claude, args);
  const fake = process.argv.includes('--fake');
  const server = await startServer({
    home,
    exec,
    gitRun: gitRunner,
    pollMs: 3_000,
    // HERD_IDLE_STOP_MS: tests set a few seconds, so services from a test run do not linger.
    idleStopMs: fake ? Number.POSITIVE_INFINITY : Number(process.env['HERD_IDLE_STOP_MS'] ?? '') || 10 * 60_000,
    permissionWaitMs: Number(process.env['HERD_PERMISSION_WAIT_MS'] ?? 120_000),
    log: (line) => {
      console.error(`[herd-service] ${line}`);
    },
    onIdleStop: () => process.exit(0),
    ...(fake ? { source: (emit) => startFakeSource(emit, process.env['HERD_FAKE_ROOT']) } : {}),
  });
  const stop = (): void => {
    void server.stop().then(() => process.exit(0));
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((error: unknown) => {
  console.error(`[herd-service] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(0);
});
