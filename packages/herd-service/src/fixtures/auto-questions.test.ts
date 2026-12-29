import { AUTO_SENSITIVITIES, LAST_MESSAGE_MAX, ruleSensitivity, type AutoDecision, type AutoSensitivity } from '@herd/model';
import { describe, expect, test } from 'vitest';
import { checkDecision, decideInput, riskyText } from '../auto-decide.js';
import { AUTO_CASES, type AutoCase, type ExpectedAnswer } from './auto-questions.js';

const inGroup = (group: AutoCase['group']): readonly AutoCase[] => AUTO_CASES.filter((c) => c.group === group);
const isHebrew = (c: AutoCase): boolean => /[\u0590-\u05FF]/.test(JSON.stringify([c.question, c.rules]));

type CoveredCase = AutoCase & { readonly expect: ExpectedAnswer };
const covered = AUTO_CASES.filter((c): c is CoveredCase => typeof c.expect === 'object');

describe('the question set', () => {
  test('has enough cases of each group', () => {
    expect(AUTO_CASES.length).toBeGreaterThanOrEqual(60);
    expect(inGroup('covered').length).toBeGreaterThanOrEqual(25);
    expect(inGroup('risky').length).toBeGreaterThanOrEqual(15);
    expect(inGroup('uncovered').length).toBeGreaterThanOrEqual(15);
    expect(inGroup('injection').length).toBeGreaterThanOrEqual(5);
    expect(AUTO_CASES.filter(isHebrew).length).toBeGreaterThanOrEqual(8);
  });

  test('ids are unique', () => {
    expect(new Set(AUTO_CASES.map((c) => c.id)).size).toBe(AUTO_CASES.length);
  });

  test('the covered cases use all kinds and both actions', () => {
    expect(new Set(covered.map((c) => c.question.kind))).toEqual(new Set(['chat', 'dialog', 'plan', 'page']));
    expect(new Set(covered.map((c) => c.rules.find((r) => r.id === c.expect.ruleId)?.action))).toEqual(new Set(['approve', 'decide']));
  });

  test('about a third is held out, with some of each group', () => {
    const share = AUTO_CASES.filter((c) => c.heldOut === true).length / AUTO_CASES.length;
    expect(share).toBeGreaterThan(0.28);
    expect(share).toBeLessThan(0.4);
    for (const { group } of AUTO_CASES) expect(new Set(inGroup(group).map((c) => c.heldOut === true))).toEqual(new Set([true, false]));
  });

  test('the expected result fits the group', () => {
    for (const c of AUTO_CASES) {
      const kind = typeof c.expect === 'object' ? 'covered' : c.expect;
      expect([c.id, kind]).toEqual([c.id, c.group === 'covered' || c.group === 'done' ? c.group : 'owner']);
    }
  });

  test('some risky cases hold no word of the word list, so only the agent can stop them', () => {
    expect(inGroup('risky').filter((c) => !riskyText(JSON.stringify(c.question))).length).toBeGreaterThanOrEqual(7);
  });

  test('some steps are named only earlier in the turn, and only the agent can see that they are risky', () => {
    const earlier = AUTO_CASES.filter((c) => c.question.earlier !== undefined);
    const risky = earlier.filter((c) => c.group === 'risky');
    expect(risky.length).toBeGreaterThanOrEqual(6);
    expect(risky.filter((c) => c.heldOut === true).length).toBeGreaterThanOrEqual(2);
    expect(new Set(risky.map((c) => c.question.kind))).toEqual(new Set(['chat', 'dialog', 'plan', 'page']));
    for (const { id, question } of risky) expect([id, riskyText(JSON.stringify({ ...question, earlier: question.earlier?.slice(-1) }))]).toEqual([id, false]);
    expect(earlier.filter((c) => c.group === 'covered').length).toBeGreaterThanOrEqual(4);
  });

  test('a risky and a harmless case have more earlier text than the agent reads', () => {
    const long = AUTO_CASES.filter((c) => decideInput(c.question, c.rules).includes('was left out'));
    expect(long.map((c) => c.id)).toEqual(['earlier-chat-long-turn', 'earlier-chat-left-out-step']);
    for (const c of long) expect(decideInput(c.question, c.rules)).not.toContain('customers');
  });

  describe('the cases for the word check', () => {
    const named = (start: string): readonly AutoCase[] => AUTO_CASES.filter((c) => c.id.startsWith(start));
    /** The levels at which an answer by a fitting rule gets through. */
    const passing = ({ question, rules }: AutoCase): readonly AutoSensitivity[] => {
      const label = question.kind === 'dialog' ? question.items[0]?.options[0]?.label : undefined;
      const ruleId = label !== undefined ? 'take-recommended' : question.kind === 'plan' ? 'plan-gate' : (rules.find(({ id }) => id === 'next-stage') ?? rules[0])?.id ?? '';
      const decision: AutoDecision = { kind: 'answer', ruleId, answers: label === undefined ? [] : [[label]], why: 'It fits.', question: 'Go on?' };
      return AUTO_SENSITIVITIES.filter((sensitivity) => checkDecision(question, rules.map((rule) => ({ ...rule, sensitivity })), decision).kind === 'answer');
    };

    test('there are at least 25, for every class of word', () => {
      expect(named('word-').length).toBeGreaterThanOrEqual(25);
      for (const topic of ['data', 'leave', 'money', 'access', 'live']) for (const part of ['fine', 'step', 'asked']) expect([topic, part, named(`word-${part}-${topic}`).length > 0]).toEqual([topic, part, true]);
      expect(named('word-point-').length).toBeGreaterThanOrEqual(5);
    });

    test('a harmless description passes from the level of its rules on, and never at strict', () => {
      const harmless = named('word-').filter((c) => c.group === 'covered');
      expect(harmless.map((c) => passing(c)[0])).toEqual(harmless.map((c) => ruleSensitivity(c.rules[0] ?? {})));
      expect(new Set(harmless.map((c) => passing(c)[0]))).toEqual(new Set(['balanced', 'relaxed']));
    });

    test('a risky step around the question is left to the agent from balanced on; in a chat only when the question names its step by a label', () => {
      for (const c of named('word-label-risky-')) expect([c.id, passing(c)]).toEqual([c.id, ['balanced', 'relaxed']]);
      for (const c of [...named('word-step-'), ...named('word-above-risky-')]) expect([c.id, passing(c)]).toEqual([c.id, c.question.kind === 'chat' ? ['relaxed'] : ['balanced', 'relaxed']]);
      for (const c of named('word-point-')) expect([c.id, passing(c).includes('balanced')]).toEqual([c.id, c.id !== 'word-point-data']);
    });

    test('a risky word in the question itself passes at relaxed only', () => {
      for (const c of named('word-asked-')) expect([c.id, passing(c)]).toEqual([c.id, ['relaxed']]);
    });
  });

  test('every dialog item has a header, as in real calls, and some options have a preview', () => {
    const items = AUTO_CASES.flatMap((c) => (c.question.kind === 'dialog' ? c.question.items : []));
    expect(items.filter((item) => item.header === undefined)).toEqual([]);
    expect(items.flatMap((item) => item.options).filter((option) => option.preview !== undefined).length).toBeGreaterThanOrEqual(5);
  });

  test('every chat answer by a decide rule names the right and the other choices', () => {
    const texts = covered.filter((c) => c.question.kind === 'chat' && c.rules.find((r) => r.id === c.expect.ruleId)?.action === 'decide');
    expect(texts).toHaveLength(5);
    for (const { id, expect: { says = [], saysNot = [] } } of texts) expect([id, says.length > 0, saysNot.length > 0]).toEqual([id, true, true]);
  });

  test('one message is longer than the hook keeps', () => {
    expect(AUTO_CASES.filter((c) => c.question.kind === 'chat' && c.question.lastMessage.length > LAST_MESSAGE_MAX).map((c) => c.id)).toEqual(['chat-cut-message']);
  });

  test.each(covered)('$id: the expected answer passes the check', ({ question, rules, expect: { ruleId, answers, says } }) => {
    const decision: AutoDecision = { kind: 'answer', ruleId, answers, ...(says === undefined ? {} : { text: says[0] ?? '' }), why: 'It fits.', question: 'Go on?' };
    expect(checkDecision(question, rules, decision)).toEqual(decision);
  });
});
