// Tells the Herd service the state of one task, so the session card shows it.
// Usage: node task-state.mjs <session-id> <task-id> <state> [note]. Silent, and always exits 0: the service may be down,
// not know the session, or refuse the state, and none of that may disturb the session.
import { post } from './lib.mjs';

const [sessionId, taskId, state, note] = process.argv.slice(2);
if (sessionId && taskId && state) {
  const body = note ? { sessionId, taskId, state, note } : { sessionId, taskId, state };
  await post('/task-state', JSON.stringify(body), 800);
}
process.exit(0);
