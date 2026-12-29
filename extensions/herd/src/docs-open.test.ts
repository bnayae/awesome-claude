import { parseViewMessage } from '@herd/webview-agent-view';
import { parseFromWebview } from '@herd/webview-context';
import { expect, test } from 'vitest';
import { openDocs } from './docs-open.js';

const README = 'https://github.com/bnayae/awesome-claude/blob/main/extensions/herd/README.md';

/** The addresses that open for a message from a webview, as both panels handle it. */
function openedFor(parse: typeof parseViewMessage | typeof parseFromWebview, json: unknown): string[] {
  const opened: string[] = [];
  const message = parse(json);
  if (message?.type === 'open-docs') openDocs(message.section, (url) => { opened.push(url); });
  return opened;
}

test.each([
  ['Agents', parseViewMessage, 'agents'],
  ['Context', parseFromWebview, 'context'],
] as const)('Docs in the %s tab opens its part of the guide', (_tab, parse, section) => {
  expect(openedFor(parse, { type: 'open-docs', section })).toEqual([`${README}#${section}`]);
});

test.each([['Agents', parseViewMessage], ['Context', parseFromWebview]] as const)('the %s tab cannot name an address of its own', (_tab, parse) => {
  expect(openedFor(parse, { type: 'open-docs', section: 'https://evil.example' })).toEqual([]);
  expect(openedFor(parse, { type: 'open-docs', section: 'agents', url: 'https://evil.example' })).toEqual([`${README}#agents`]);
});
