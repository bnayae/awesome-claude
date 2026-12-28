// Stop hook: asks the service whether an automation rule lets the session go on (auto-continue spec, section 2).
// It is the only Stop hook: the service's `/auto` route applies the Stop itself, as `/hook` would.
// Prints `{"decision":"block","reason":...}` only for an answer signed with the answer key; else nothing. Exit 0 always.
import { RULE_WAIT_MS, isSigned, newNonce, post, postAndWait, print, readStdin, waitFrom } from './lib.mjs';

const REPORT_WAIT_MS = 800;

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
    const nonce = newNonce();
    const response = await postAndWait('/auto', input, waitFrom('HERD_AUTO_WAIT_MS', RULE_WAIT_MS), { 'x-herd-nonce': nonce });
    if (response?.status === 404) {
      // An older service has no /auto: report the Stop the old way.
      await post('/hook', input, REPORT_WAIT_MS);
    } else if (response?.status === 200) {
      const body = JSON.parse(response.text);
      const reason = body?.reason;
      if (body?.decision === 'continue' && typeof reason === 'string' && isSigned(nonce, `continue:${reason}`, body.sig)) {
        await print({ decision: 'block', reason });
      }
    }
  }
} catch {
  // No decision: the session stops as usual.
}
process.exit(0);
