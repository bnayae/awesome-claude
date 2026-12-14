// Opens a blocking ask on the Herd page and prints the answer.
// Usage: node ask.mjs <session-id> '<AskSpec JSON>'. Run it with Bash run_in_background; stopping it closes the ask.
// Prints exactly one JSON line and always exits 0: the service body, or {"error":"..."}.
import { request } from 'node:http';
import { readServiceInfo } from './lib.mjs';

/** @param {string} message */
function finish(message) {
  process.stdout.write(`${JSON.stringify({ error: message })}\n`);
  process.exit(0);
}

const STATUS_REASON = { 400: 'bad request', 404: 'unknown session' };

const [sessionId, specText] = process.argv.slice(2);
/** @type {unknown} */
let spec;
try {
  spec = JSON.parse(specText ?? '');
} catch {
  finish('bad ask spec');
}
const info = readServiceInfo();
if (!sessionId || info === null) finish('herd unavailable');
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
      res.on('error', () => { finish('herd unavailable'); });
      res.on('close', () => {
        if (!res.complete) return finish('herd unavailable');
        const status = res.statusCode ?? 0;
        if (status < 200 || status > 299) return finish(`${String(status)} ${STATUS_REASON[status] ?? 'request failed'}`);
        try {
          process.stdout.write(`${JSON.stringify(JSON.parse(text))}\n`);
          process.exit(0);
        } catch {
          return finish('herd unavailable');
        }
      });
    },
  );
  req.on('error', () => { finish('herd unavailable'); });
  req.end(body);
}
