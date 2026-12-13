import { expect, test } from 'claude-code/testing'

import { applyTaskCreate, applyTaskUpdate, applyTodoWrite, countTasks, createdId, NO_TASKS, statusText } from './session-tasks'

test('TodoWrite: the list it sends replaces the last one', () => {
  const s = applyTodoWrite(NO_TASKS, { todos: [{ content: 'a', status: 'completed', activeForm: 'A' }, { content: 'b', status: 'in_progress', activeForm: 'B' }, { content: 'c', status: 'pending', activeForm: 'C' }, { content: 'd', status: 'pending', activeForm: 'D' }] })
  expect(countTasks(s)).toEqual({ done: 1, inProgress: 1, pending: 2, total: 4 })
  expect(statusText(countTasks(s))).toBe('◉ 25% · 1/4 done · 1 in progress · 2 pending')
})

test('TaskCreate and TaskUpdate: one task at a time, by id; deleted leaves the list', () => {
  let s = applyTaskCreate(NO_TASKS, createdId(undefined, 'Task #1 created successfully: Plan'))
  s = applyTaskCreate(s, createdId({ task: { id: '2', subject: 'Build' } }, ''))
  s = applyTaskCreate(s, createdId(undefined, 'Task #3 created successfully: Ship'))
  s = applyTaskUpdate(s, { taskId: '1', status: 'completed' })
  s = applyTaskUpdate(s, { taskId: '2', status: 'in_progress' })
  s = applyTaskUpdate(s, { taskId: '3', status: 'deleted' })
  expect(countTasks(s)).toEqual({ done: 1, inProgress: 1, pending: 0, total: 2 })
  expect(statusText(countTasks(s))).toBe('◉ 50% · 1/2 done · 1 in progress · 0 pending')
})

test('no tasks: no status line', () => {
  expect(statusText(countTasks(NO_TASKS))).toBeUndefined()
})

test('a TodoWrite call in the session sets the status line; a failed one changes nothing', async ($, on) => {
  const statuses: (string | undefined)[] = []
  const store: Record<string, unknown> = {}
  on('ui.status', (_, e) => { statuses.push(e.text); return { value: undefined } })
  on('state.get', (_, e) => ({ value: { value: store[e.key], version: e.key in store ? 1 : 0 } }))
  on('state.set', (_, e) => { store[e.key] = e.value; return { value: { isSet: true, version: 1 } } })
  let fail = false
  on('tool.call', () => (fail ? { result: 'refused', isError: true } : { result: { oldTodos: [], newTodos: [] } }))
  await $.tool.call({ tool: 'TodoWrite', todos: [{ content: 'a', status: 'completed', activeForm: 'A' }, { content: 'b', status: 'pending', activeForm: 'B' }] })
  expect(statuses.at(-1)).toBe('◉ 50% · 1/2 done · 0 in progress · 1 pending')
  fail = true
  await $.tool.call({ tool: 'TodoWrite', todos: [] })
  expect(statuses.at(-1)).toBe('◉ 50% · 1/2 done · 0 in progress · 1 pending')
})
