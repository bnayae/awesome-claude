// Types for the generated herd-view.js (packages/model, bundled for the mod). Hand-kept: only what the
// mod uses. `modView` checks the data at run time, so a drift here cannot make the mod draw bad data.
export type Order = 'needs' | 'near' | 'started' | 'active'
export type Grouping = 'repo' | 'flat'
export type Avatar = { readonly kind: 'emoji'; readonly emoji: string } | { readonly kind: 'letter'; readonly letter: string; readonly colour: string }
export type AgentState = 'running' | 'near' | 'needs-you' | 'quiet' | 'idle' | 'shipped' | 'failed'
export interface ModAgent {
  readonly id: string
  readonly kind: 'session' | 'subagent'
  readonly sessionId: string
  readonly name: string
  readonly repo: { readonly name: string; readonly root: string }
  readonly place: { readonly kind: 'worktree' | 'branch'; readonly name: string; readonly path: string }
  readonly cwd?: string
  readonly question?: string
  /** What tells which question `autoWait` is about (`questionAutoWait`). */
  readonly dialogQuestion?: boolean
  readonly turnQuestion?: { readonly text: string }
  readonly ask?: { readonly openedAt: number; readonly spec: { readonly question: string } }
  /** Not checked by `modView`. */
  readonly autoWait?: unknown
  readonly monitorUrl?: string
  /** A session's summary of its current work: at most 2 lines. Sessions only. */
  readonly task?: string
  readonly tasks?: { readonly done: number; readonly total: number }
  readonly toolCalls: number
  readonly errors: number
  /** Only when a source gives it. */
  readonly tokens?: number
  readonly model?: string
  readonly recentSteps: readonly string[]
  /** Tool calls per second, last 30 seconds. */
  readonly activity: readonly number[]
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
/** `parseAgent` plus the snapshot's in-memory fields (`description`, `link`, `shellJobs`), each checked. */
export declare function parseSnapshotAgent(value: unknown): Agent | null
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
// Design tokens (packages/model/src/design-tokens.ts).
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
// The pane's drawings (packages/model/src/pane-drawings.ts): SVG source, its alt text and its size.
export interface Drawing {
  readonly source: string
  readonly alt: string
  readonly width: number
  readonly height: number
}
export declare function stateIconSvg(state: AgentState, tasks: { readonly done: number; readonly total: number } | undefined, palette: Palette, glyphInside: boolean): Drawing
export declare function activityChartSvg(chart: ActivityLevels | undefined, variant: 'mini' | 'full', marks: readonly BarMarks[] | undefined, nowMs: number, palette: Palette): Drawing | null
/** What else happened in one bar of a session chart: whether the session waited for you, and the most subagents running at once. */
export interface BarMarks {
  readonly waiting: boolean
  readonly agents: number
}
export declare function sessionMarks(session: Agent, chart: ActivityLevels, nowMs: number): readonly BarMarks[]
// The card rules (packages/model/src/card-rules.ts).
export type PictureAgent = {
  readonly id: string
  readonly kind: 'agent' | 'shell'
  readonly label: string
  readonly state: 'running' | 'done' | 'failed' | 'stopped'
  /** The link to its task is a guess, not a tag. */
  readonly guessed: boolean
  readonly startedAt: number
  readonly endedAt?: number
  /** Shell jobs only, when the job ended with one. */
  readonly exitCode?: number
}
export interface StateBarPart {
  readonly state: TaskState
  readonly count: number
  readonly percent: number
}
export interface TaskRowModel {
  readonly task: SessionTask
  readonly title: string
  readonly time: string
  readonly waiting: boolean
  readonly agents: readonly PictureAgent[]
}
export interface TaskListModel {
  readonly milestone: { readonly name: string; readonly done: number; readonly total: number } | undefined
  /** At most `OPEN_ROWS`. */
  readonly open: readonly TaskRowModel[]
  /** Open tasks past `OPEN_ROWS`. */
  readonly more: number
  /** Agents working with no task. */
  readonly lone: number
  readonly done: readonly TaskRowModel[]
}
export declare const OPEN_ROWS: 20
export declare function kpiCells(kpis: SessionSummary['kpis'], nowMs: number): readonly (readonly [label: string, value: string])[]
export declare function stateBarParts(counts: Readonly<Record<TaskState, number>>, total: number): readonly StateBarPart[]
export declare function taskListModel(s: SessionSummary, nowMs: number, sessionWaiting: boolean): TaskListModel
export declare function agentSpan(a: PictureAgent, nowMs: number): string
export declare function moreTasksLine(more: number): string
export declare function doneFoldLine(done: number, open: boolean): string
export declare function noTaskLine(lone: number): string
export declare function milestoneCount(done: number, total: number): string
export declare function isMonitorUrl(url: string): boolean
/** One chip of an open agent card: what it reads and what it says on hover. In Flat a place chip names its repo first. */
export type CardChip =
  | { readonly kind: 'place'; readonly repo?: string; readonly text: string; readonly title: string }
  | { readonly kind: 'tasks'; readonly done: number; readonly total: number; readonly percent: number; readonly text: string; readonly title: string }
  | { readonly kind: 'errors'; readonly text: string; readonly title: string }
  | { readonly kind: 'tokens'; readonly text: string; readonly title: string }
  | { readonly kind: 'spark'; readonly activity: readonly number[] }
export declare function cardChips(a: Pick<ModAgent, 'repo' | 'place' | 'tasks' | 'errors' | 'tokens' | 'model' | 'activity'>, grouping: Grouping, summary: SessionSummary | null): readonly CardChip[]
export declare function cardIsEmpty(chips: readonly CardChip[], subagents: number, summary: SessionSummary | null): boolean
// More design tokens: the words of an agent row, the picture's words and the chart's texts.
export declare const ROW_WORDS: { readonly needsYou: 'needs you'; readonly waiting: 'Claude is waiting for you'; readonly monitor: 'Monitor ↗'; readonly taskPage: 'Task page on claude.ai ↗'; readonly nothing: 'Nothing reported yet.' }
export declare const CHIP_GLYPH: { readonly worktree: '⎇'; readonly branch: '⑂'; readonly errors: '⚠'; readonly tokens: '◔' }
export declare function pctDoneText(pct: number): string
export declare function needsYouLine(a: { readonly name: string; readonly repo: { readonly name: string }; readonly question?: string }): string
export declare const AGENT_KIND_BADGE: { readonly main: 'main'; readonly agent: 'agent'; readonly shell: 'shell' }
export declare const GUESSED_WORD: 'guessed'
export declare const DONE_WORD: 'done'
export declare const NO_TASK_LINE_WORD: 'working with no task'
export declare const PICTURE_AGENT_STATE: { readonly running: 'running'; readonly done: 'done'; readonly failed: 'failed'; readonly stopped: 'skipped' }
export declare const AGENT_STATE_LABEL: Readonly<Record<AgentState, string>>
export declare const CHART_TEXT: { readonly open: 'now'; readonly range: ' – '; readonly join: ' · '; readonly barSize: '1 bar = {n} min' }
export declare function barSizeText(barMinutes: number): string
export declare function formatClock(ms: number, nowMs: number): string
/** A chart's end: `now` while open, else its clock time. */
export declare function chartEndText(toMs: number | undefined, nowMs: number): string
// The countdown line (packages/model/src/auto-line.ts).
export interface AutoWait {
  readonly id: string
  readonly openedAt: number
  readonly endsAt: number
}
export interface AutoLine {
  readonly question: string
  readonly waitId: string
  readonly startsAt: number
  readonly endsAt: number
  /** The wait is over: the line shows nothing and keeps its height. */
  readonly over: boolean
}
export declare const AUTO_WAIT_WORDS: { readonly line: 'Automation may answer'; readonly hold: "I'll answer" }
/** By the quarters that are left. */
export declare const AUTO_RING_GLYPHS: readonly ['○', '◔', '◑', '◕', '●']
export declare function questionAutoWait(agent: Pick<ModAgent, 'question' | 'dialogQuestion' | 'turnQuestion' | 'ask' | 'autoWait'>): AutoWait | undefined
export declare function nextAutoLine(before: AutoLine | undefined, question: string | undefined, wait: AutoWait | undefined, nowMs: number): AutoLine | undefined
/** The quarters that are left, 4 to 0. */
export declare function autoLineStep(line: Pick<AutoLine, 'startsAt' | 'endsAt'>, nowMs: number): number
export declare function waitRingSvg(step: number, alt: string): Drawing
// The automation rules (packages/model/src/auto-rules.ts, auto-rules-edit.ts and auto-rules-api.ts).
export type AutoScope = 'user' | 'project' | 'local'
export declare const AUTO_SCOPES: readonly AutoScope[]
export declare const RULE_TEXT_MAX: 300
export declare const AUTO_WAIT_DEFAULT_S: 90
export declare const AUTO_WAIT_MIN_S: 5
export declare const AUTO_WAIT_MAX_S: 600
export declare function isWaitSeconds(value: unknown): value is number
export declare function ruleWaitSeconds(rule: { readonly waitSeconds?: number }): number
export type AutoAction = 'approve' | 'decide'
export type AutoSensitivity = 'strict' | 'balanced' | 'relaxed'
export declare const AUTO_SENSITIVITIES: readonly AutoSensitivity[]
export declare const SENSITIVITY_WORDS: Readonly<Record<AutoSensitivity, { readonly name: string; readonly hint: string }>>
export declare function isSensitivity(value: unknown): value is AutoSensitivity
/** `strict` for a rule that sets none. */
export declare function ruleSensitivity(rule: { readonly sensitivity?: AutoSensitivity }): AutoSensitivity
export interface AutoRule {
  readonly id: string
  readonly when: string
  readonly action: AutoAction
  readonly how?: string // a `decide` rule only
  readonly waitSeconds?: number
  readonly sensitivity?: AutoSensitivity
  readonly enabled: boolean
  readonly note?: string
  readonly createdAt?: string
  readonly updatedAt?: string
}
/** `null` removes the note, the how, the wait or the sensitivity. */
export interface RulePatch {
  readonly id?: string
  readonly when?: string
  readonly action?: AutoAction
  readonly how?: string | null
  readonly waitSeconds?: number | null
  readonly sensitivity?: AutoSensitivity | null
  readonly enabled?: boolean
  readonly note?: string | null
}
export interface NewRule {
  readonly id: string
  readonly when: string
  readonly enabled: boolean
  readonly note?: string
  readonly action?: AutoAction
  readonly how?: string
  readonly waitSeconds?: number
  readonly sensitivity?: AutoSensitivity
}
export type AutoRuleChange =
  | { readonly kind: 'add'; readonly scope: AutoScope; readonly rule: NewRule }
  | { readonly kind: 'edit'; readonly scope: AutoScope; readonly id: string; readonly set: RulePatch }
  | { readonly kind: 'delete'; readonly scope: AutoScope; readonly id: string }
  | { readonly kind: 'move'; readonly scope: AutoScope; readonly id: string; readonly to: AutoScope; readonly set?: RulePatch }
export interface RuleRef {
  readonly scope: AutoScope
  readonly id: string
}
export type EditCode = 'duplicate-id' | 'not-found' | 'bad-id' | 'bad-when' | 'bad-how' | 'bad-wait' | 'bad-sensitivity' | 'bad-note' | 'incomplete-rule' | 'unreadable-twin'
export type AutoChangeCode = EditCode | 'stale' | 'untrusted' | 'bad-file' | 'activates' | 'trust-not-saved' | 'write-failed' | 'partial-write' | 'unsafe-path'
export interface AutoRulesView {
  readonly root: string
  readonly engineOn: boolean
  readonly files: readonly AutoFileView[] // user, project, local
  readonly recent: readonly AutoLogView[] // newest first, at most 10, all projects
}
export interface AutoLogView {
  readonly at: number
  readonly ruleId: string
  readonly scope: AutoScope
  readonly root: string
}
export interface AutoFileView {
  readonly scope: AutoScope
  readonly path: string
  readonly state: 'missing' | 'ok' | 'bad' // bad: not readable, not JSON, or an unknown version
  readonly hash: string | null // null when missing or not readable
  readonly trusted: boolean // always true for user, and for a missing file
  readonly gitIgnored?: boolean // local only, and only inside git
  readonly rules: readonly AutoRuleView[]
  readonly unreadable: number
}
export interface AutoRuleView extends AutoRule {
  readonly status: 'on' | 'off' | 'untrusted' | 'overridden' | 'turned-off'
  readonly by?: AutoScope // for overridden and turned-off
  readonly complete: boolean // false: an off entry that cannot be turned on as it is
}
export interface AutoChangeRequest {
  readonly cwd: string
  /** The root of the list the caller was shown. The session can move to another project, where the hashes can be equal. */
  readonly root: string
  /** For each file the changes touch, and each file of a rule in `accept`, the hash the caller was shown; null for a missing file. */
  readonly expected: Readonly<Partial<Record<AutoScope, string | null>>>
  readonly changes: readonly AutoRuleChange[]
  readonly accept?: readonly RuleRef[]
}
export interface AutoTrustRequest {
  readonly cwd: string
  /** The root of the list the caller was shown. The session can move to another project, where the hashes can be equal. */
  readonly root: string
  readonly scope: 'project' | 'local'
  readonly hash: string
}
export type AutoChangeAnswer =
  | { readonly ok: true; readonly view: AutoRulesView }
  | {
      readonly ok: false
      readonly code: AutoChangeCode
      readonly message: string
      readonly view: AutoRulesView
      readonly change?: number
      readonly activates?: readonly RuleRef[]
      readonly paths?: readonly string[]
    }
export declare function parseAutoRuleChange(json: unknown): AutoRuleChange | null
export declare function parseAutoRulesView(json: unknown): AutoRulesView | null
export declare function parseAutoChangeAnswer(json: unknown): AutoChangeAnswer | null
/** Text that is safe to draw: each hidden character becomes U+FFFD. For paths, which no rule check covers. */
export declare function drawableText(text: string): string
// The answers that Herd gave (packages/model/src/auto-card.ts).
export declare const ANSWER_WORDS: {
  readonly title: 'Answered for you'
  readonly left: 'Left for you'
  readonly close: 'Close'
  readonly closeHint: 'Close. The answer stays.'
  readonly undo: 'Undo'
  readonly send: 'Undo and ask me again'
  readonly copy: 'Copy the message'
  readonly keep: 'Keep the answer'
  readonly label: 'This goes to Claude. Change it if you like.'
  readonly copyLabel: "Copy this into Claude's chat. Change it if you like."
  readonly copied: "Copied. Paste it into Claude's chat."
  readonly noCommand: 'It must not start with /.'
  readonly notSent: 'Could not send. Try again.'
  readonly notCopied: 'Could not copy it.'
  readonly undoing: 'Undoing'
  readonly undone: 'Undone'
  readonly recent: 'Recent answers'
  readonly rule: 'Your rule'
  readonly level: 'Sensitivity'
  readonly shared: 'This file is shared through git.'
}
/** One automatic answer as every view shows it. */
export interface AnswerView {
  readonly id?: string
  readonly at: number
  readonly question: string
  readonly answer: string
  readonly reason: string
  /** `stopped`: it was left for the owner, so there is no `answer`. */
  readonly state: 'given' | 'undoing' | 'undone' | 'stopped'
  readonly status: string
  /** None: it cannot be undone, or not again. */
  readonly undo?: 'send' | 'copy'
  readonly undoText?: string
  /** The rule and its level. All three are set, or none. */
  readonly ruleId?: string
  readonly scope?: AutoScope
  readonly sensitivity?: AutoSensitivity
  /** One sentence about the level: why it did not change, or that it does not matter here. */
  readonly levelNote?: string
}
export interface AnswerSession {
  readonly id: string
  readonly sessionId: string
  readonly name: string
}
export interface BoardAnswer {
  /** Its own over all sessions. */
  readonly key: string
  readonly sessionId: string
  readonly name: string
  readonly view: AnswerView
}
export interface AnswerBoard {
  readonly cards: readonly BoardAnswer[]
  /** The answers of a session that have no card. */
  readonly recentOf: (id: string) => readonly BoardAnswer[]
}
/** The rule and its level in one line. Undefined with no level. */
export declare function levelLine(view: AnswerView): string | undefined
export declare function answerBoard(sessions: readonly AnswerSession[]): AnswerBoard
/** The answers of a session in a snapshot, checked. Null when it is no session. */
export declare function parseAnswerSession(value: unknown): AnswerSession | null
export declare function isUndoText(text: string): boolean
/** What the Docs link shows, and its name for a screen reader. */
export declare const DOCS_WORDS: { readonly label: 'Docs'; readonly name: 'Docs: Herd documentation' }
/** The part of the guide that each panel opens. */
export declare const HERD_DOCS: Readonly<Record<'agents' | 'context' | 'page' | 'pane' | 'rules', string>>
