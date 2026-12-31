import type { TaskLink } from './agent-link.js';
import type { Ask } from './ask.js';
import type { PastGroup, SessionTask } from './task-list.js';
import type { AutoStopReason } from './auto-question.js';
import type { AutoScope, AutoSensitivity } from './auto-rules.js';
import type { Timeline } from './timeline.js';
import type { TurnCard } from './turn-card.js';

/** A background shell job (`Bash` with `run_in_background: true`) of a session. */
export interface ShellJob {
  /** The `tool_use_id` of the `Bash` call that started it. */
  readonly toolUseId: string;
  /** The background task id Claude Code gives the job; known once the transcript shows the call's result. */
  readonly jobId?: string;
  /** The call's description without its task tag, else the command. In memory only, never saved. */
  readonly label: string;
  readonly link?: TaskLink;
  readonly startedAt: number;
  readonly endedAt?: number;
  readonly state: 'running' | 'done' | 'failed' | 'stopped';
  /** Only when the job ended with one. */
  readonly exitCode?: number;
}

/** An `Agent` tool call that no subagent has taken yet. */
export interface AgentCall {
  readonly toolUseId: string;
  readonly label: string;
  readonly link?: TaskLink;
  readonly subagentType: string;
  readonly at: number;
}

/**
 * `sending`: on its way to Claude. `failed`: it surely did not get there. `unknown`: Claude may have it, but nothing says so.
 * After the last two the owner can answer again.
 */
export type TurnReplyState = 'sending' | 'failed' | 'unknown';

/** A chat question the session waits on: the question of its last message, after its turn ended. */
export interface TurnQuestion {
  readonly text: string;
  /** When the turn ended: the `endedAt` of the history entry the session goes back to. */
  readonly endedAt: number;
  /** The turn's end is already in today's counts. */
  readonly counted: boolean;
  /** What the owner can answer with one click. Absent until the turn was read, or when that failed. */
  readonly card?: TurnCard;
  /** How the owner's answer goes. */
  readonly reply?: TurnReplyState;
}

/** An open question that automation may answer. It must never tell which rule fits, or the answer. */
export interface AutoWait {
  readonly id: string;
  readonly openedAt: number;
  /** When the answer may be given. It can move once, when the agent has decided. */
  readonly endsAt: number;
}

/** How Claude asked: at the end of a turn, in a question dialog, with a plan, or on the Herd page. */
export type AutoKind = 'chat' | 'dialog' | 'plan' | 'page';

/** Why a new level of a rule was not written: its file is not trusted, the rule is not the one of the decision any more, it is off or another rule with its id is in use, or the write did not work. */
export type LevelRefusal = 'untrusted' | 'gone' | 'inactive' | 'failed';

/** One automatic answer: a rule fit Claude's question and Herd answered it. */
export interface AutoContinue {
  readonly at: number;
  readonly ruleId: string;
  readonly scope: AutoScope;
  /** The gate's question as shown: one line, never empty. */
  readonly question: string;
  readonly id: string;
  readonly kind: AutoKind;
  /** The answer as shown. */
  readonly answer: string;
  /** Why the rule fits, in the agent's words. Empty when it gave no reason. */
  readonly why: string;
  /** The level of the rule. An older service sends none. */
  readonly sensitivity?: AutoSensitivity;
  /** Why the last change of the level was refused. */
  readonly levelRefused?: LevelRefusal;
  /** The owner closed the card. The answer counts, and it can still be undone. */
  readonly closed?: true;
  /** An undo is on its way to Claude, or Claude works on it. */
  readonly undoing?: true;
  readonly undone?: true;
}

/** A question that stayed with the owner, although a rule might have answered it. It never holds the planned answer, nor a hint of it. */
export interface AutoStop {
  readonly id: string;
  readonly at: number;
  /** The question as shown: one line, never empty. */
  readonly question: string;
  readonly kind: AutoKind;
  readonly stop: AutoStopReason;
  /** Of the rule that a word stopped. The agent names no rule. */
  readonly scope?: AutoScope;
  readonly sensitivity?: AutoSensitivity;
  /** Why the last change of the level was refused. */
  readonly levelRefused?: LevelRefusal;
  /** The owner closed the card. */
  readonly closed?: true;
}

/** An automatic answer as a service before protocol 5 sends it. Check for the `id` before you read more. */
export interface OldAutoContinue extends Pick<AutoContinue, 'at' | 'ruleId' | 'scope' | 'question'> {
  readonly id?: undefined;
}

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
  /** Task groups whose last row left the list, oldest first, at most 20. Sessions only; in memory, never saved. */
  readonly pastGroups?: readonly PastGroup[];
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
  /** Background shell jobs, oldest first: all running ones and the newest `MAX_PAST` (20) finished ones. Sessions only. */
  readonly shellJobs?: readonly ShellJob[];
  /** `Agent` calls with no subagent yet, oldest first. Sessions only; in memory, never saved. */
  readonly agentCalls?: readonly AgentCall[];
  /** The `Agent` call's description without its task tag. Subagents only; in memory, never saved. */
  readonly description?: string;
  /** The task the subagent works on. Subagents only. */
  readonly link?: TaskLink;
  /** Epoch milliseconds of the main session's last `Stop`. A new turn clears it. Sessions only; in memory, never saved. */
  readonly stoppedAt?: number;
  /** Set while the session waits on a chat question. Sessions only; in memory, never saved. */
  readonly turnQuestion?: TurnQuestion;
  /** `question` is a dialog question. Sessions only; in memory, never saved. */
  readonly dialogQuestion?: true;
  /** Auto-continues of the session, oldest first, at most 20. Sessions only; in memory, never saved. */
  readonly autoContinues?: readonly (AutoContinue | OldAutoContinue)[];
  /** Questions that a rule left for the owner, oldest first, at most 20. Sessions only; in memory, never saved. */
  readonly autoStops?: readonly AutoStop[];
  /** Auto-continues since the user's last prompt. Sessions only; in memory, never saved. */
  readonly autoSincePrompt?: number;
  /** Set while automation may answer the open question. Sessions only; in memory, never saved. */
  readonly autoWait?: AutoWait;
  /** Herd's mod runs in the session, so an undo can be sent. Without it a view offers to copy the message. Sessions only; in memory, never saved. */
  readonly undoReady?: true;
  /** That mod also takes a reply of the owner to a turn end. Without it a view offers to copy the reply. Sessions only; in memory, never saved. */
  readonly replyReady?: true;
}
