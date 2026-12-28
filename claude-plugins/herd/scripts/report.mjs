// Reporter hook: forwards the hook's JSON input to the herd service.
// Never blocks the session: short timeout, exit code 0 on any error (spec 5.2).
// Prints nothing, except the signed note that a rule approved the last plan, on the main session's next tool call.
import { newNonce, post, printNote, readStdin, startServiceIfDown } from './lib.mjs';

function parse(input) {
  try {
    return JSON.parse(input) ?? {};
  } catch {
    return {};
  }
}

try {
  const input = await readStdin();
  const nonce = newNonce();
  const response = await post('/hook', input, 800, { 'x-herd-nonce': nonce });
  const { hook_event_name: event, agent_id: agentId } = parse(input);
  if (response === null && event === 'SessionStart') await startServiceIfDown();
  if (response?.status === 200 && event === 'PreToolUse' && (agentId === undefined || agentId === null)) await printNote(event, nonce, await response.json());
} catch {
  // Swallow everything: a reporter error must never reach the session.
}
process.exit(0);
