// pnpm gen:tokens — writes the design tokens (packages/model/src/design-tokens.ts) into the task page template,
// between the marker comments in its one <style> and one <script>. The template stays one standalone file.
// A test in packages/webview-session-page fails when the blocks differ from the tokens. Node built-ins only.
import { readFileSync, writeFileSync } from 'node:fs';
import { PAGE_TOKEN_MARKERS, pageTokenCss, pageTokenScript } from '../packages/model/src/design-tokens.ts';

const file = new URL('../claude-plugins/herd/skills/monitor/assets/monitor.html', import.meta.url);
let page = readFileSync(file, 'utf8');

for (const [{ start, end }, body] of [[PAGE_TOKEN_MARKERS.css, pageTokenCss()], [PAGE_TOKEN_MARKERS.script, pageTokenScript()]]) {
  const from = page.indexOf(start);
  const to = page.indexOf(end);
  if (from === -1 || to < from || page.indexOf(start, from + 1) !== -1) {
    console.error(`gen:tokens: need exactly one "${start.trim()}" ... "${end}" block in monitor.html`);
    process.exit(1);
  }
  page = page.slice(0, from + start.length) + body + page.slice(to);
}

writeFileSync(file, page);
console.log('gen:tokens: monitor.html token blocks written');
