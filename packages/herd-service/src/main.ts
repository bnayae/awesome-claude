// Entry of the bundled herd service: `node herd-service.cjs [--fake]`.
import { mkdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { execFileRunner, type Exec } from '@herd/claude-cli';
import { gitRunner } from '@herd/git';
import pageTemplate from 'monitor-template';
import pageFonts from 'page-fonts';
import sessionPageScript from 'session-page-bundle';
import { claudeDecideAuto } from './auto-decide.js';
import { createRuleAdmin } from './auto-rules-admin.js';
import { createRuleReader } from './auto-rules-store.js';
import { createTrustStore } from './auto-trust-store.js';
import { herdHome } from './discovery.js';
import { autoEnabled, summaryEnabled } from './kill-switch.js';
import { startFakeSource } from './fake-source.js';
import { prepareHome } from './legacy-home.js';
import { startServer } from './server.js';
import { claudeSummarizer } from './summarizer.js';
import { claudeTurnJudge } from './turn-judge.js';

/** Haiku gave a wrong answer in the question set of the agent. Sonnet gave none. */
const AUTO_MODEL = 'sonnet';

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
  const log = (line: string): void => {
    console.error(`[herd-service] ${line}`);
  };
  // Moves ~/.claude-fleet into the default home, however the service was started (spec 6.5).
  // Runs before startServer creates the home folder.
  await prepareHome({ home, alive: isAlive, log });
  const claude = process.env['HERD_CLAUDE'] ?? 'claude';
  const exec: Exec = (_file, args) => execFileRunner(claude, args);
  // The summary helper runs here, so the service can tell its row and hook events from real sessions.
  const helperCwd = path.join(home, 'helper');
  mkdirSync(helperCwd, { recursive: true });
  const helperReal = realpathSync(helperCwd);
  const fake = process.argv.includes('--fake');
  // HERD_AUTO=off turns off the automatic answers; HERD_SUMMARY=off turns off every model call, so them too. Then every question waits for the owner.
  // The rule files can still be listed and changed: the admin and its trust record do not depend on the engine.
  const engineOn = autoEnabled(process.env);
  const userFile = path.join(homedir(), '.claude', 'herd', 'auto.json');
  const trust = createTrustStore(home, log);
  const ruleAdmin = createRuleAdmin({ userFile, home, engineOn, gitRun: gitRunner, trust, log });
  const auto = engineOn
    ? {
        decideAuto: claudeDecideAuto(claude, helperReal, AUTO_MODEL),
        readRules: createRuleReader({ userFile, gitRun: gitRunner, trust, log }),
        trustRules: (file: string, hash: string): boolean => trust.trust(file, hash),
      }
    : {};
  const server = await startServer({
    home,
    exec,
    gitRun: gitRunner,
    pollMs: 3_000,
    // HERD_IDLE_STOP_MS: tests set a few seconds, so services from a test run do not linger.
    idleStopMs: fake ? Number.POSITIVE_INFINITY : Number(process.env['HERD_IDLE_STOP_MS'] ?? '') || 10 * 60_000,
    permissionWaitMs: Number(process.env['HERD_PERMISSION_WAIT_MS'] ?? 120_000),
    helperCwd: helperReal,
    // HERD_SUMMARY=off turns off both Haiku calls: the prompt summary and the turn-end judge.
    ...(summaryEnabled(process.env) ? { summarize: claudeSummarizer(claude, helperReal), judgeTurnEnd: claudeTurnJudge(claude, helperReal) } : {}),
    ...auto,
    ruleAdmin,
    pageAsset: () => sessionPageScript,
    pageTemplate: () => pageTemplate,
    pageFonts: () => pageFonts,
    log,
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
