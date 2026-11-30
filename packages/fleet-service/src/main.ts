// Entry of the bundled fleet service: `node fleet-service.cjs [--fake]`.
import { execFileRunner, type Exec } from '@fleet/claude-cli';
import { gitRunner } from '@fleet/git';
import { fleetHome } from './discovery.js';
import { startFakeSource } from './fake-source.js';
import { startServer } from './server.js';

async function main(): Promise<void> {
  // Another live service owns this home: startServer throws and this process leaves quietly.
  const home = fleetHome(process.env);
  const claude = process.env['FLEET_CLAUDE'] ?? 'claude';
  const exec: Exec = (_file, args) => execFileRunner(claude, args);
  const fake = process.argv.includes('--fake');
  const server = await startServer({
    home,
    exec,
    gitRun: gitRunner,
    pollMs: 3_000,
    // FLEET_IDLE_STOP_MS: tests set a few seconds, so services from a test run do not linger.
    idleStopMs: fake ? Number.POSITIVE_INFINITY : Number(process.env['FLEET_IDLE_STOP_MS'] ?? '') || 10 * 60_000,
    permissionWaitMs: Number(process.env['FLEET_PERMISSION_WAIT_MS'] ?? 120_000),
    log: (line) => {
      console.error(`[fleet-service] ${line}`);
    },
    onIdleStop: () => process.exit(0),
    ...(fake ? { source: (emit) => startFakeSource(emit, process.env['FLEET_FAKE_ROOT']) } : {}),
  });
  const stop = (): void => {
    void server.stop().then(() => process.exit(0));
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((error: unknown) => {
  console.error(`[fleet-service] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(0);
});
