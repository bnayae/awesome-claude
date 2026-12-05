// Tells the Herd service which claude.ai page shows this session's task monitor.
// Usage: node monitor-link.mjs <session-id> <url>. Silent, and always exits 0: the service may be down,
// not know the session, or refuse the URL, and none of that may disturb the session.
import { post } from './lib.mjs';

const [sessionId, url] = process.argv.slice(2);
if (sessionId && url) await post('/monitor', JSON.stringify({ sessionId, url }), 800);
process.exit(0);
