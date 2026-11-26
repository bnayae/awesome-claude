// Reporter hook: forwards the hook's JSON input to the fleet service.
// Never blocks the session: short timeout, no output, exit code 0 on any error (spec 5.2).
import { post, readStdin, startServiceIfDown } from './lib.mjs';

try {
  const input = await readStdin();
  const response = await post('/hook', input, 800);
  if (response === null && input.includes('"SessionStart"')) await startServiceIfDown();
} catch {
  // Swallow everything: a reporter error must never reach the session.
}
process.exit(0);
