// Types for the generated herd-view.js (packages/model, bundled for the mod). Hand-kept: only what the
// mod uses. `modView` checks the data at run time, so a drift here cannot make the mod draw bad data.
export type Order = 'needs' | 'near' | 'started' | 'active'
export type ViewMode = 'sessions' | 'agents'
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
  readonly tasks?: { readonly done: number; readonly total: number }
  readonly toolCalls: number
  readonly errors: number
  readonly recentSteps: readonly string[]
}
export interface ModRibbon {
  readonly agent: ModAgent
  readonly state: AgentState
  readonly avatar: Avatar
  /** `↳ <session>` text for subagents in Agents mode. */
  readonly session?: string
  readonly now: string
  readonly elapsed: string
  /** Sessions mode only. */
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
export declare function modView(snapshot: unknown, ui: { readonly order: Order; readonly expanded: readonly string[]; readonly mode?: ViewMode; readonly grouping?: Grouping }, nowMs: number): ModViewModel | { readonly error: string }
export interface Agent {
  readonly id: string
  readonly kind: 'session' | 'subagent'
  readonly sessionId: string
}
export interface SessionSummary {
  readonly total: number
  readonly done: number
}
export declare function parseAgent(value: unknown): Agent | null
export declare function sessionSummary(agent: Agent, subagents: readonly Agent[], nowMs: number): SessionSummary | null
export declare function stateBarText(s: SessionSummary, cells: number): string
export declare function activityText(s: SessionSummary, cells: number): string
export declare function kpiLine(s: SessionSummary, nowMs: number): string
