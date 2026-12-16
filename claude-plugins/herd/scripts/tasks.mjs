// Tells the Herd service the task list of this session, so the session card and the task page show it.
// Usage: node tasks.mjs <session-id> '<json array of {id, title, group, status}>'.
// Prints one fixed line when the service lost the list (409) or the list is unreadable (bad JSON or 400). Otherwise silent.
// Always exits 0: the service may be down or not know the session, and none of that may disturb the session.
import { post } from './lib.mjs';

const LOST = 'Herd lost the task list (it restarted). Send every task again with id, title, group and status.';
const UNREADABLE = 'Herd could not read the task list. Send a JSON array like [{"id":"1","title":"...","group":"...","status":"running"}].';

const [sessionId, json] = process.argv.slice(2);
if (sessionId && json) {
  let tasks;
  try {
    tasks = JSON.parse(json);
  } catch {
    tasks = undefined;
  }
  if (tasks === undefined) {
    console.log(UNREADABLE);
  } else {
    const res = await post('/tasks', JSON.stringify({ sessionId, tasks }), 800);
    if (res?.status === 409) console.log(LOST);
    else if (res?.status === 400) console.log(UNREADABLE);
  }
}
process.exit(0);
