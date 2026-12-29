import { describe, expect, test } from 'vitest';
import { parseAskSpec, type AskSpec } from '@herd/model';
import { isAskCommand, opensAsk } from './ask-command.js';

const RUN = 'node "/p/herd/1.9.1/scripts/ask.mjs" "s1"';
function specOf(value: object): AskSpec {
  const spec = parseAskSpec(value);
  if (spec === null) throw new Error('not a spec');
  return spec;
}
const RAW = { kind: 'approval', question: `Is "a" the owner's $HOME or \`b\`?` };
const SPEC = specOf(RAW);
const JSON_TEXT = JSON.stringify(RAW);
const single = `'${JSON_TEXT.replaceAll("'", `'\\''`)}'`;
const double = `"${JSON_TEXT.replace(/["\\$`]/g, '\\$&')}"`;

describe('opensAsk', () => {
  test.each([
    ['single quotes', `${RUN} ${single}`],
    ['double quotes', `${RUN} ${double}`],
    ['single quotes, with a quote in double quotes', `${RUN} '${JSON_TEXT.replaceAll("'", `'"'"'`)}'`],
    ['space at both ends', `  ${RUN}  ${single} \n`],
    ['other spaces and another order in the JSON', `${RUN} '{ "question": ${JSON.stringify(RAW.question).replaceAll("'", `'\\''`)}, "kind": "approval" }'`],
  ])('reads %s', (_name, command) => {
    expect(opensAsk(command, 's1', SPEC)).toBe(true);
  });

  test.each([
    ['a value that the shell fills in', `node "/p/herd/1.9.1/scripts/ask.mjs" "s1" "${JSON_TEXT.replace(/["\\`]/g, '\\$&')}"`],
    ['a command in the text', `node "/p/herd/1.9.1/scripts/ask.mjs" "s1" "${JSON_TEXT.replace(/["\\$]/g, '\\$&')}"`],
    ['text after it', `${RUN} ${single} && ls`],
    ['a second line', `${RUN} ${single}\nls`],
    ['a redirect', `${RUN} ${single} > x`],
    ['a second word', `${RUN} ${single} 'x'`],
    ['a command in front', `cd /x && ${RUN} ${single}`],
    ['a command that prints it', `echo ${RUN} ${single}`],
    ['another session', `node "/p/herd/1.9.1/scripts/ask.mjs" "s2" ${single}`],
    ['no question', RUN],
    ['no JSON', `${RUN} 'x'`],
    ['no spec', `${RUN} '{}'`],
    ['another question', `${RUN} '{"kind":"approval","question":"Go on?"}'`],
    ['a path without quotes', `node /p/herd/1.9.1/scripts/ask.mjs s1 ${single}`],
    ['another script', `node "/tmp/ask.mjs" "s1" ${single}`],
  ])('does not take %s', (_name, command) => {
    expect(opensAsk(command, 's1', SPEC)).toBe(false);
  });

  test('a long command is read fast', () => {
    const started = performance.now();
    for (const part of ["'", '"', "''", '\\', "\\'", 'node ', 'node "herd', `${RUN} '`]) opensAsk(`${RUN} ${part.repeat(9_000 / part.length)}x`, 's1', SPEC);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});

test('isAskCommand names the session, whatever the question is', () => {
  expect(isAskCommand('s1', `${RUN} '{}'`)).toBe(true);
  expect(isAskCommand('s2', `${RUN} '{}'`)).toBe(false);
});
