// This session's own task list, for the status line under the prompt: how far the session's stages
// are (done, in progress, pending, and the share done). Followed from the task tools as they run in
// this session: TodoWrite sends the whole list, TaskCreate and TaskUpdate change one task at a time.
// The service knows only "created" and "completed" counts, so the status comes from here, not it.
import type { EngineInterface, On } from 'claude-code'

import type { HerdSessionTasks, HerdTaskStatus } from '../types'

const ref = { plugin: 'herd', key: 'sessionTasks' } as const
export const NO_TASKS: HerdSessionTasks = { todos: [], tasks: {} }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const asStatus = (v: unknown): HerdTaskStatus | null => (v === 'pending' || v === 'in_progress' || v === 'completed' ? v : null)

/** TodoWrite: the list it sends is the whole list. */
export function applyTodoWrite(current: HerdSessionTasks, input: unknown): HerdSessionTasks {
  if (!isRecord(input) || !Array.isArray(input['todos'])) return current
  const todos = input['todos'].map((t) => (isRecord(t) ? asStatus(t['status']) : null)).filter((s): s is HerdTaskStatus => s !== null)
  return { ...current, todos }
}

/** The id TaskCreate gave: from its structured result, else from its text ("Task #3 created …"). */
export function createdId(result: unknown, text: unknown): string | null {
  if (isRecord(result) && isRecord(result['task'])) {
    const id = result['task']['id']
    if (typeof id === 'string' || typeof id === 'number') return String(id)
  }
  const match = typeof text === 'string' ? /#(\d+)/.exec(text) : null
  return match?.[1] ?? null
}

export function applyTaskCreate(current: HerdSessionTasks, id: string | null): HerdSessionTasks {
  return id === null ? current : { ...current, tasks: { ...current.tasks, [id]: 'pending' } }
}

/** TaskUpdate: a new status for one task; `deleted` takes it off the list. */
export function applyTaskUpdate(current: HerdSessionTasks, input: unknown): HerdSessionTasks {
  if (!isRecord(input)) return current
  const raw = input['taskId']
  const id = typeof raw === 'string' || typeof raw === 'number' ? String(raw) : null
  if (id === null) return current
  if (input['status'] === 'deleted') {
    const { [id]: _gone, ...rest } = current.tasks
    return { ...current, tasks: rest }
  }
  const status = asStatus(input['status'])
  return status === null ? current : { ...current, tasks: { ...current.tasks, [id]: status } }
}

export type TaskCounts = { readonly done: number; readonly inProgress: number; readonly pending: number; readonly total: number }

export function countTasks(s: HerdSessionTasks): TaskCounts {
  const all = [...s.todos, ...Object.values(s.tasks)]
  const done = all.filter((t) => t === 'completed').length
  const inProgress = all.filter((t) => t === 'in_progress').length
  return { done, inProgress, pending: all.length - done - inProgress, total: all.length }
}

/** The status line: this session's stages, or nothing while it has none. */
export function statusText(c: TaskCounts): string | undefined {
  if (c.total === 0) return undefined
  const percent = Math.round((c.done / c.total) * 100)
  return `◉ ${String(percent)}% · ${String(c.done)}/${String(c.total)} done · ${String(c.inProgress)} in progress · ${String(c.pending)} pending`
}

async function show($: EngineInterface, s: HerdSessionTasks): Promise<void> {
  await $.state.set(ref, s)
  $.ui.status(statusText(countTasks(s)))
}

async function current($: EngineInterface): Promise<HerdSessionTasks> {
  return (await $.state.get(ref)).value ?? NO_TASKS
}

/** A failed or refused call changed nothing, so the list is left as it was. */
const succeeded = (ran: { deny?: unknown; isError?: unknown }): boolean => ran.deny === undefined && ran.isError !== true

export function registerSessionTasks(on: On): void {
  on('tool.call', { tool: 'TodoWrite' }, async ($, e, next) => {
    const ran = await next(e)
    if (succeeded(ran)) await show($, applyTodoWrite(await current($), e))
    return ran
  })
  // TaskCreate and TaskUpdate are not tool names every build knows, so one hook reads the name itself.
  on('tool.call', async ($, e, next) => {
    const tool: string = e.tool
    if (tool !== 'TaskCreate' && tool !== 'TaskUpdate') return next(e)
    const ran = await next(e)
    if (!succeeded(ran)) return ran
    const r = ran as { result?: unknown; text?: unknown }
    const now = await current($)
    await show($, tool === 'TaskCreate' ? applyTaskCreate(now, createdId(r.result, r.text)) : applyTaskUpdate(now, e))
    return ran
  })
}

/** After a reload or a resume: the line comes back from what the session kept. */
export async function restoreStatus($: EngineInterface): Promise<void> {
  $.ui.status(statusText(countTasks(await current($))))
}
