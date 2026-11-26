// Entry of the bundled fleet service: `node fleet-service.cjs [--fake]`.
import { execFileRunner, type Exec } from '@fleet/claude-cli';
import { gitRunner } from '@fleet/git';
import { fleetHome, readServiceInfo } from './discovery.js';
import { startFakeSource } from './fake-source.js';
import { startServer } from './server.js';

const LOSER_CHECK_MS = 300;

async function main(): Promise<void> {
  const home = fleetHome(process.env);
  const claude = process.env['FLEET_CLAUDE'] ?? 'claude';
  const exec: Exec = (_file, args) => execFileRunner(claude, args);
  const fake = process.argv.includes('--fake');
  const server = await startServer({
    home,
    exec,
    gitRun: gitRunner,
    pollMs: 3_000,
    idleStopMs: fake ? Number.POSITIVE_INFINITY : 10 * 60_000,
    permissionWaitMs: Number(process.env['FLEET_PERMISSION_WAIT_MS'] ?? 120_000),
    log: (line) => {
      console.error(`[fleet-service] ${line}`);
    },
    onIdleStop: () => process.exit(0),
    ...(fake ? { source: (emit) => startFakeSource(emit, process.env['FLEET_FAKE_ROOT']) } : {}),
  });
  // Two services that started at once both wrote the file; the last writer wins and the others leave.
  setTimeout(() => {
    if (readServiceInfo(home)?.pid !== process.pid) void server.stop().then(() => process.exit(0));
  }, LOSER_CHECK_MS);
  const stop = (): void => {
    void server.stop().then(() => process.exit(0));
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

void main();
