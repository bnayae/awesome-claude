// Types for the generated herd-view.js (packages/model, bundled for the mod). Hand-kept: only what the
// mod uses. `modView` checks the data at run time, so a drift here cannot make the mod draw bad data.
export type Order = 'needs' | 'near' | 'started' | 'active'
export type Grouping = 'repo' | 'flat'
export type Avatar = { readonly kind: 'emoji'; readonly emoji: string } | { readonly kind: 'letter'; readonly letter: string; readonly colour: string }
export type AgentState = 'running' | 'near' | 'needs-you' | 'quiet' | 'shipped' | 'failed'
export interface ModAgent {
  readonly id: string
  readonly kind: 'session' | 'subagent'
  readonly sessionId: string
  readonly name: string
  readonly repo: { readonly name: string; readonly root: string }
  readonly place: { readonly kind: 'worktree' | 'branch'; readonly name: string; readonly path: string }
  readonly cwd?: string
  readonly question?: string
  readonly monitorUrl?: string
  /** A session's summary of its current work: at most 2 lines. Sessions only. */
  readonly task?: string
  readonly tasks?: { readonly done: number; readonly total: number }
  readonly toolCalls: number
  readonly errors: number
  readonly recentSteps: readonly string[]
}
export interface ModRibbon {
  readonly agent: ModAgent
  readonly state: AgentState
  readonly avatar: Avatar
  readonly now: string
  readonly elapsed: string
  /** A session's subagents; empty on a subagent. */
  readonly subagents: readonly ModRibbon[]
}
export interface ModGroup {
  /** Empty in Flat mode. */
  readonly repo: string
  readonly ribbons: readonly ModRibbon[]
  readonly running: number
  readonly needsYou: number
}
export interface ModViewModel {
  readonly needsYou: readonly ModRibbon[]
  readonly ribbons: readonly ModRibbon[]
  readonly groups: readonly ModGroup[]
  readonly counts: { readonly running: number; readonly needsYou: number; readonly shipped: number; readonly failed: number }
  readonly badgeLine: string
}
export declare const ORDERS: readonly { readonly id: Order; readonly label: string }[]
export declare function modView(snapshot: unknown, ui: { readonly order: Order; readonly expanded: readonly string[]; readonly grouping?: Grouping }, nowMs: number): ModViewModel | { readonly error: string }
export interface Agent {
  readonly id: string
  readonly kind: 'session' | 'subagent'
  readonly sessionId: string
  /** The session's tasks in their own order (the band and pane draw one cell per task in this order). */
  readonly taskList?: readonly SessionTask[]
}
export type TaskState = 'done' | 'skipped' | 'running' | 'review' | 'fixing' | 'blocked' | 'failed' | 'pending'
export declare const TASK_STATES: readonly TaskState[]
export declare function isFinished(state: TaskState): boolean
/** A task waits for you: its session has an open question or ask and the task is blocked. Running, review and fixing tasks do not. */
export declare function taskWaits(state: TaskState, sessionWaiting: boolean): boolean
export interface SessionTask {
  readonly id: string
  readonly subject?: string
  readonly state: TaskState
  readonly since: number
  readonly doneAt?: number
  readonly reviewRounds: number
  readonly note?: string
  readonly blockedReason?: string
}
export interface SessionSummary {
  readonly counts: Record<TaskState, number>
  readonly total: number
  readonly done: number
  readonly pct: number
  readonly tasks: readonly SessionTask[]
  readonly durationMs: number
  readonly kpis: {
    readonly waitedMs: number
    readonly subagents: number
    readonly tokens?: number
    readonly cost?: number
    readonly commits?: number
    readonly lastDoneAt?: number
  }
}
export declare function parseAgent(value: unknown): Agent | null
/** The rows of a task list that parse; a bad row is dropped. */
export declare function parseTaskList(value: readonly unknown[]): SessionTask[]
/** What the band shows of a task list: the current milestone (none when its tasks have no group), the working tasks and the blocked ones. */
export interface BandTasks {
  readonly milestone?: { readonly name: string; readonly done: number; readonly total: number }
  readonly working: readonly { readonly id: string; readonly state: TaskState }[]
  readonly blocked: readonly string[]
}
export declare function bandTasks(tasks: readonly SessionTask[]): BandTasks
export declare function sessionSummary(agent: Agent, subagents: readonly Agent[], nowMs: number): SessionSummary | null
export declare function stateBarCells(s: { readonly done: number; readonly total: number }, cells: number): { readonly filled: number; readonly empty: number }
export declare function kpiLine(s: SessionSummary, nowMs: number): string
/** A session's activity chart: one level per bar (0 to 1, tool calls), oldest first. */
export interface ActivityLevels {
  readonly bars: readonly number[]
  readonly barMinutes: number
  readonly fromMs: number
  readonly toMs?: number
}
export declare function sessionActivity(session: Agent, nowMs: number): ActivityLevels | undefined
/** One terminal column of a chart: its block glyph and its tone. */
export interface TerminalBar {
  readonly glyph: string
  readonly tone: Tone
}
export declare function terminalBars(chart: ActivityLevels | undefined, cells: number): readonly TerminalBar[]
/** A ribbon's head-line text: its now text, or only its step when quiet (the chart takes the quiet age's place). */
export declare function headLineNow(r: ModRibbon): string
// Design tokens (packages/model/src/design-tokens.ts). `AGENT_STATE_TONE` also maps `idle` at run time;
// this file's `AgentState` leaves it out, as the mod never draws it.
export type Tone = 'ok' | 'run' | 'review' | 'fix' | 'block' | 'wait'
export type Palette = Readonly<Record<Tone, string>>
export declare const PALETTE: { readonly dark: Palette; readonly light: Palette }
export declare const TASK_STATE_TONE: Readonly<Record<TaskState, Tone>>
export declare const AGENT_STATE_TONE: Readonly<Record<AgentState, Tone>>
export declare const GLYPH: { readonly cell: '■'; readonly waitMark: '✋' }
export declare const BAND_WORDS: { readonly waits: 'waits on you'; readonly working: 'working'; readonly idle: 'nothing running'; readonly join: ' · ' }
export declare const TASK_STATE_LABEL: Readonly<Record<TaskState, string>>
export declare const TASK_STATE_GLYPH: Readonly<Record<TaskState, string>>
export declare const AGENT_STATE_GLYPH: Readonly<Record<AgentState, string>>
export declare const ON_TONE: { readonly dark: string; readonly light: string }
export declare const INK: { readonly nowStep: string; readonly nowLine: string; readonly badgeLabel: string; readonly badgeCount: string; readonly onBadge: string; readonly line: string; readonly dim: string }
