// Opens a blocking ask on the Herd page and prints the answer.
// Usage: node ask.mjs <session-id> '<AskSpec JSON>'. Run it with Bash run_in_background; stopping it closes the ask.
// Prints exactly one JSON line and always exits 0: the service body, or {"error":"..."}.
// An answer that an automation rule gave also holds `rule: { id, scope }`, and the line has a `note` that explains it.
import { request } from 'node:http';
import { readServiceInfo } from './lib.mjs';

const RULE_NOTE = 'An automation rule that the owner made gave this answer, not a person. It answers this one question only.';
let printed = false;

/**
 * Prints the one output line, then exits once it is written (a pipe write may finish later).
 * @param {unknown} body
 */
function print(body) {
  if (printed) return;
  printed = true;
  process.stdout.write(`${JSON.stringify(body)}\n`, () => process.exit(0));
}

/** @param {string} message */
function fail(message) {
  print({ error: message });
}

const STATUS_REASON = { 400: 'bad request', 404: 'unknown session' };

const [sessionId, specText] = process.argv.slice(2);
/** @type {unknown} */
let spec;
let specOk = true;
try {
  spec = JSON.parse(specText ?? '');
} catch {
  specOk = false;
}
const info = specOk ? readServiceInfo() : null;
if (!specOk) fail('bad ask spec');
else if (!sessionId || info === null) fail('herd unavailable');
else {
  const body = JSON.stringify({ sessionId, spec });
  // node:http, not fetch: an ask waits for a person, so no header or body timeout may apply.
  const req = request(
    {
      host: '127.0.0.1',
      port: info.port,
      path: '/ask',
      method: 'POST',
      headers: { 'x-herd-token': info.token, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
    },
    (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { text += chunk; });
      res.on('error', () => { fail('herd unavailable'); });
      res.on('close', () => {
        if (!res.complete) return fail('herd unavailable');
        const status = res.statusCode ?? 0;
        if (status < 200 || status > 299) return fail(`${String(status)} ${STATUS_REASON[status] ?? 'request failed'}`);
        /** @type {{ answer?: { rule?: unknown } } | null} */
        let answer;
        try {
          answer = JSON.parse(text);
        } catch {
          return fail('herd unavailable');
        }
        // `SessionStart` says that a person types the answers, and says nothing of rules to those who have none.
        print(answer?.answer?.rule === undefined ? answer : { ...answer, note: RULE_NOTE });
      });
    },
  );
  req.on('error', () => { fail('herd unavailable'); });
  req.end(body);
}
