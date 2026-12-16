// Reporter hook: forwards the hook's JSON input to the herd service.
// Never blocks the session: short timeout, exit code 0 on any error (spec 5.2). Prints nothing.
import { post, readStdin, startServiceIfDown } from './lib.mjs';

function eventName(input) {
  try {
    return JSON.parse(input).hook_event_name;
  } catch {
    return undefined;
  }
}

try {
  const input = await readStdin();
  const response = await post('/hook', input, 800);
  if (response === null && eventName(input) === 'SessionStart') await startServiceIfDown();
} catch {
  // Swallow everything: a reporter error must never reach the session.
}
process.exit(0);
