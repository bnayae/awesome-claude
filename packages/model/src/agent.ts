import type { Ask } from './ask.js';
import type { SessionTask } from './task-list.js';
import type { Timeline } from './timeline.js';

/** One Claude Code agent: a session or a subagent inside it. Fields follow spec section 7. */
export interface Agent {
  readonly id: string;
  readonly kind: 'session' | 'subagent';
  /** Equals `id` for a session. */
  readonly sessionId: string;
  /** Session title, or subagent type. */
  readonly name: string;
  /** For example "Explore". Drives the avatar. */
  readonly agentType?: string;
  readonly repo: { readonly name: string; readonly root: string };
  readonly place: { readonly kind: 'worktree' | 'branch'; readonly name: string; readonly path: string };
  /** The folder the session started in (may be below the repository root). `claude --resume` needs it. */
  readonly cwd?: string;
  /** Epoch milliseconds. */
  readonly startedAt: number;
  readonly endedAt?: number;
  /** Start of the current turn, when the session came back from history; run times count from here. */
  readonly turnStartedAt?: number;
  readonly lastStepAt: number;
  readonly currentStep?: string;
  /** Set while Claude waits for the user. */
  readonly question?: string;
  readonly waitingSince?: number;
  readonly tasks?: { readonly done: number; readonly total: number };
  /** Task rows for the session card. Sessions only. */
  readonly taskList?: readonly SessionTask[];
  /** Minutes the session worked and waited, for the activity bars. Sessions only. */
  readonly timeline?: Timeline;
  /** Commits seen in the session. */
  readonly commits?: number;
  readonly toolCalls: number;
  readonly errors: number;
  /** Only when a source gives it. */
  readonly tokens?: number;
  readonly model?: string;
  /** Newest last, capped at 6. */
  readonly recentSteps: readonly string[];
  /** Tool calls per second, last 30 seconds. */
  readonly activity: readonly number[];
  readonly failReason?: string;
  /** The claude.ai page that shows this session's task monitor. Sessions only; checked with `isMonitorUrl`. */
  readonly monitorUrl?: string;
  /**
   * The session knows how to report its tasks to Herd: it got Herd's start note, or `/herd:monitor` ran in it.
   * Sessions only. Without it, and with no task list, the Herd page advises `/herd:monitor`.
   */
  readonly taskGuide?: true;
  /** Epoch milliseconds of `SessionEnd`: the Claude session closed and takes no more turns. History entries only. */
  readonly closedAt?: number;
  /** What the session works on: an excerpt or summary of the newest prompt. Sessions only; in memory, never saved. */
  readonly task?: string;
  /** The ask card Claude opened on the monitor page. Sessions only; in memory, never saved. */
  readonly ask?: Ask;
}
