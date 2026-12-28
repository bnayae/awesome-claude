// PostToolUse hook of AskUserQuestion: tells Claude when an automation rule gave the answers, not the owner.
// The call also tells the service that the dialog closed. Prints only a signed note. Exit 0 always.
import { newNonce, post, printNote, readStdin } from './lib.mjs';

const WAIT_MS = 2_000;

try {
  const { session_id: sessionId, agent_id: agentId, tool_use_id: toolUseId } = JSON.parse(await readStdin());
  // Rules answer the main session only.
  if (typeof sessionId === 'string' && (agentId === undefined || agentId === null)) {
    const nonce = newNonce();
    const response = await post('/auto-note', JSON.stringify({ sessionId, toolUseId }), WAIT_MS, { 'x-herd-nonce': nonce });
    if (response?.ok) await printNote('PostToolUse', nonce, await response.json());
  }
} catch {
  // Claude goes on without the note.
}
process.exit(0);
