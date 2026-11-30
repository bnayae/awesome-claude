// PermissionRequest hook: waits a bounded time for Allow or Deny from a Fleet view (spec 5.2, S7).
// The session's own dialog stays open meanwhile; whichever answers first applies.
// Exits at once with no output when the service is down or no view is connected.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { post, readServiceInfo, readStdin } from './lib.mjs';

const waitMs = Number(process.env.FLEET_PERMISSION_WAIT_MS ?? 120_000);

function signed(answerKey, nonce, behavior, sig) {
  if (typeof sig !== 'string') return false;
  const expected = Buffer.from(createHmac('sha256', answerKey).update(`${nonce}:${behavior}`).digest('hex'));
  const given = Buffer.from(sig);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

try {
  const input = await readStdin();
  const info = readServiceInfo();
  const nonce = randomBytes(16).toString('hex');
  const response = await post('/permission', input, waitMs + 2_000, { 'x-fleet-nonce': nonce });
  const body = response?.ok ? await response.json() : {};
  // Fail closed: only an answer signed with the answer key from the 0600 service file counts.
  // The request token is sent over the wire, so it must not be the signing key (see signAnswer).
  if ((body.behavior === 'allow' || body.behavior === 'deny') && info !== null && signed(info.answerKey, nonce, body.behavior, body.sig)) {
    const decision = body.behavior === 'allow' ? { behavior: 'allow' } : { behavior: 'deny', message: 'Denied from Fleet' };
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } }));
  }
} catch {
  // No decision: the session's own dialog handles it.
}
process.exit(0);
