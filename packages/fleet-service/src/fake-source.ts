import path from 'node:path';
import type { HookEvent } from '@fleet/model';

export const FAKE_TICK_MS = 1_500;
const CYCLE = 20;

const TOOLS = [
  { toolName: 'Read', toolInput: { file_path: 'src/routes/login.ts' } },
  { toolName: 'Grep', toolInput: { pattern: 'redirectTo' } },
  { toolName: 'Edit', toolInput: { file_path: 'src/routes/login.ts' } },
  { toolName: 'Bash', toolInput: { command: 'pnpm test --filter login' } },
] as const;

/**
 * A lively fleet with no real agents, for `pnpm dev`, screenshots, and docs (spec 9, 9a).
 * Three sessions in `api`, `web`, and `infra` under `root` replay a 20-tick script:
 * `api` ships a turn, `web` runs a subagent and waits for a permission, `infra` gets near done.
 */
export function startFakeSource(emit: (event: HookEvent) => void, root = '/fleet-fake'): () => void {
  const at = (name: string) => ({ sessionId: `fake-${name}`, cwd: path.join(root, name) });
  const api = at('api');
  const web = at('web');
  const infra = at('infra');
  let tick = 0;

  const step = (where: { sessionId: string; cwd: string }, i: number, agent?: { agentId: string; agentType: string }): void => {
    const tool = TOOLS[i % TOOLS.length] ?? TOOLS[0];
    emit({ event: 'PreToolUse', ...where, ...(agent ?? {}), toolName: tool.toolName, toolInput: tool.toolInput });
  };
  const begin = (where: { sessionId: string; cwd: string }, title: string, tasks: number): void => {
    emit({ event: 'SessionStart', ...where, sessionTitle: title });
    emit({ event: 'UserPromptSubmit', ...where });
    for (let i = 0; i < tasks; i++) emit({ event: 'TaskCreated', ...where });
  };

  const timer = setInterval(() => {
    const phase = tick % CYCLE;
    tick += 1;

    // api: works through 2 tasks and ships the turn at phase 10.
    if (phase === 0) begin(api, 'Fix login redirect', 2);
    else if (phase < 10) step(api, phase);
    if (phase === 5) emit({ event: 'TaskCompleted', ...api });
    if (phase === 10) {
      emit({ event: 'TaskCompleted', ...api });
      emit({ event: 'Stop', ...api });
    }

    // web: an Explore subagent works while the session waits for a permission (phases 5 to 14).
    const explore = { agentId: 'explore-1', agentType: 'Explore' };
    if (phase === 0) begin(web, 'Add dark mode', 0);
    if (phase === 1) emit({ event: 'SubagentStart', ...web, ...explore });
    if (phase >= 2 && phase < 16) step(web, phase, explore);
    if (phase === 5) emit({ event: 'PermissionRequest', ...web, toolName: 'Bash', toolInput: { command: 'pnpm add -D @vitejs/plugin-react' } });
    if (phase === 15) emit({ event: 'PermissionDenied', ...web, toolName: 'Bash', toolInput: {}, reason: 'fake' });
    if (phase === 16) emit({ event: 'SubagentStop', ...web, ...explore });
    if (phase === 17) emit({ event: 'Stop', ...web });

    // infra: steady steps, 3 of 4 tasks done by phase 9, ships at phase 18.
    if (phase === 0) begin(infra, 'Upgrade Terraform providers', 4);
    else if (phase < 18) step(infra, phase + 1);
    if (phase === 3 || phase === 6 || phase === 9) emit({ event: 'TaskCompleted', ...infra });
    if (phase === 18) {
      emit({ event: 'TaskCompleted', ...infra });
      emit({ event: 'Stop', ...infra });
    }
  }, FAKE_TICK_MS);

  return () => {
    clearInterval(timer);
  };
}
