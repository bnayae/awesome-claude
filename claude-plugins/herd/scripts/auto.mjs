// Stop hook: asks the service whether an automation rule lets the session go on (auto-continue spec, section 2).
// It is the only Stop hook: the service's `/auto` route applies the Stop itself, as `/hook` would.
// Prints `{"decision":"block","reason":...}` only for an answer signed with the answer key; else nothing. Exit 0 always.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { post, readServiceInfo, readStdin } from './lib.mjs';

const DEFAULT_WAIT_MS = 23_000;
const askedWaitMs = Number(process.env.HERD_AUTO_WAIT_MS ?? DEFAULT_WAIT_MS);
// A bad value must not skip the request: AbortSignal.timeout throws on NaN or Infinity.
const waitMs = Number.isFinite(askedWaitMs) && askedWaitMs > 0 ? askedWaitMs : DEFAULT_WAIT_MS;
const REPORT_WAIT_MS = 800;

function signed(answerKey, nonce, reason, sig) {
  if (typeof sig !== 'string') return false;
  const expected = Buffer.from(createHmac('sha256', answerKey).update(`${nonce}:continue:${reason}`).digest('hex'));
  const given = Buffer.from(sig);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function isSubagent(input) {
  try {
    const agentId = JSON.parse(input).agent_id;
    return agentId !== undefined && agentId !== null;
  } catch {
    return false;
  }
}

try {
  const input = await readStdin();
  if (isSubagent(input)) {
    // A subagent never continues; its Stop is still reported, as report.mjs did.
    await post('/hook', input, REPORT_WAIT_MS);
  } else {
    const info = readServiceInfo();
    const nonce = randomBytes(16).toString('hex');
    const response = await post('/auto', input, waitMs, { 'x-herd-nonce': nonce });
    if (response?.status === 404) {
      // An older service has no /auto: report the Stop the old way.
      await post('/hook', input, REPORT_WAIT_MS);
    } else if (response?.ok) {
      const body = await response.json();
      // Fail closed: only an answer signed with the answer key from the 0600 service file counts.
      const reason = body?.reason;
      if (body?.decision === 'continue' && typeof reason === 'string' && info !== null && signed(info.answerKey, nonce, reason, body.sig)) {
        process.stdout.write(JSON.stringify({ decision: 'block', reason }));
      }
    }
  }
} catch {
  // No decision: the session stops as usual.
}
process.exit(0);
