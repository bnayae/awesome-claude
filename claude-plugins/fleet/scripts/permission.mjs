// PermissionRequest hook: waits a bounded time for Allow or Deny from a Fleet view (spec 5.2, S7).
// The session's own dialog stays open meanwhile; whichever answers first applies.
// Exits at once with no output when the service is down or no view is connected.
import { post, readStdin } from './lib.mjs';

const waitMs = Number(process.env.FLEET_PERMISSION_WAIT_MS ?? 120_000);

try {
  const input = await readStdin();
  const response = await post('/permission', input, waitMs + 2_000);
  const body = response?.ok ? await response.json() : {};
  if (body.behavior === 'allow' || body.behavior === 'deny') {
    const decision = body.behavior === 'allow' ? { behavior: 'allow' } : { behavior: 'deny', message: 'Denied from Fleet' };
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } }));
  }
} catch {
  // No decision: the session's own dialog handles it.
}
process.exit(0);
