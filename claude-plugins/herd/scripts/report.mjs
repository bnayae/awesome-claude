// Reporter hook: forwards the hook's JSON input to the herd service.
// Never blocks the session: short timeout, exit code 0 on any error (spec 5.2).
// Prints nothing, except once when the user asked for the claude.ai page from Herd (spike S16):
// then the service answers 200 and the hook adds a fixed instruction to Claude's context.
import { post, readStdin, startServiceIfDown } from './lib.mjs';

// Fixed text: nothing from the page, the user or the service goes in it.
const PAGE_REQUEST = "The user asked for a claude.ai task page for this session. Make it with the herd monitor skill, section 'Only when asked: the claude.ai page', then run monitor-link.mjs.";
/** Events whose hook output adds context to the running turn. The service serves the request only for these. */
const CONTEXT_EVENTS = new Set(['UserPromptSubmit', 'PreToolUse']);

function eventName(input) {
  try {
    return JSON.parse(input).hook_event_name;
  } catch {
    return undefined;
  }
}

/** True when the service says this event carries the page request. */
async function pageRequested(response) {
  if (response?.status !== 200) return false;
  try {
    const body = await response.json();
    return body?.pageRequest === true;
  } catch {
    return false;
  }
}

try {
  const input = await readStdin();
  const event = eventName(input);
  const response = await post('/hook', input, 800, { 'x-herd-accepts': 'page-request' });
  if (response === null && event === 'SessionStart') await startServiceIfDown();
  if (CONTEXT_EVENTS.has(event) && (await pageRequested(response))) {
    process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: PAGE_REQUEST } })}\n`);
  }
} catch {
  // Swallow everything: a reporter error must never reach the session.
}
process.exit(0);
