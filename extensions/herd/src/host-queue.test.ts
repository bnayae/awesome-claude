import { expect, test } from 'vitest';
import { HostQueue } from './host-queue.js';

test('messages before ready are kept and sent in order on ready', () => {
  const sent: string[] = [];
  const q = new HostQueue<string>();
  q.send('focus');
  q.send('open-setup');
  q.ready((m) => { sent.push(m); });
  q.send('later');
  expect(sent).toEqual(['focus', 'open-setup', 'later']);
});

test('a reload of the webview queues again until the next ready', () => {
  const sent: string[] = [];
  const q = new HostQueue<string>();
  q.ready((m) => { sent.push(m); });
  q.reset();
  q.send('x');
  expect(sent).toEqual([]);
  q.ready((m) => { sent.push(m); });
  expect(sent).toEqual(['x']);
});
