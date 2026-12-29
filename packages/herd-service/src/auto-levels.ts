/**
 * Changes the level of the rule behind an answer or a stop, from the page or a view. They name only the item: the rule
 * comes from the record that was made here at the decision, and a rule that is not the same any more is never written.
 */
import { applyAutoLevel, ruleSensitivity, type AutoChangeCode, type AutoContinue, type AutoRulesView, type AutoSensitivity, type AutoStop, type HerdState, type LevelChange, type LevelRefusal, type OldAutoContinue, type ScopedRule } from '@herd/model';
import type { RuleAdmin } from './auto-rules-admin.js';
import { errorCode } from './error-code.js';

/** The rule of an item, as it was at the decision. Its texts stay in the service. */
interface DecidedRule extends Pick<ScopedRule, 'id' | 'scope' | 'when' | 'action' | 'how'> {
  /** The folder whose rule files counted then. */
  readonly root: string;
}

export interface LevelsDeps {
  /** Absent: this service writes no rule file. */
  readonly admin: Pick<RuleAdmin, 'list' | 'change'> | undefined;
  /** A folder that always exists. The user file is read from here when the project of the decision is gone. */
  readonly home: string;
  /** The folder whose project and local rule files count for a `cwd`. */
  readonly rootOf: (cwd: string) => string;
  readonly state: () => HerdState;
  readonly update: (next: HerdState) => void;
  readonly log: (line: string) => void;
}

export interface Levels {
  /** Keeps the rule of an item that is in the state now. Must not throw. */
  remember(sessionId: string, itemId: string, cwd: string, rule: ScopedRule): void;
  /** Writes the level into the file of the item's rule, or shows on the item why not. Must not throw: a socket calls it. */
  set(sessionId: string, itemId: string, sensitivity: AutoSensitivity): void;
  /** Shows the levels of these rule files on the items of the same rules, or that such a rule is not in use. For a change that no item asked for. */
  refresh(view: AutoRulesView): void;
  /** The same for one item, which came after a change. */
  check(sessionId: string, itemId: string): void;
}

const REFUSALS: Readonly<Record<AutoChangeCode, LevelRefusal>> = {
  untrusted: 'untrusted',
  'not-found': 'gone',
  'duplicate-id': 'failed',
  'bad-id': 'failed',
  'bad-when': 'failed',
  'bad-how': 'failed',
  'bad-wait': 'failed',
  'bad-sensitivity': 'failed',
  'bad-note': 'failed',
  'incomplete-rule': 'failed',
  'unreadable-twin': 'failed',
  stale: 'failed',
  'bad-file': 'failed',
  activates: 'failed',
  'trust-not-saved': 'failed',
  'write-failed': 'failed',
  'partial-write': 'failed',
  'unsafe-path': 'failed',
};

type RuleTexts = Pick<ScopedRule, 'id' | 'when' | 'action' | 'how'>;
export const isSameText = (a: RuleTexts, b: RuleTexts): boolean => a.id === b.id && a.when === b.when && a.action === b.action && a.how === b.how;
/** The user file is one file for every root. */
const isSameRule = (a: DecidedRule, b: DecidedRule): boolean => a.scope === b.scope && (a.scope === 'user' || a.root === b.root) && isSameText(a, b);

function itemIn(state: HerdState, sessionId: string, itemId: string): AutoContinue | OldAutoContinue | AutoStop | undefined {
  const session = Object.hasOwn(state.agents, sessionId) ? state.agents[sessionId] : state.history.find(({ id }) => id === sessionId);
  return [...(session?.autoContinues ?? []), ...(session?.autoStops ?? [])].find(({ id }) => id === itemId);
}

export function createLevels({ admin, home, rootOf, state, update, log }: LevelsDeps): Levels {
  /** By session, then by item: an item is found only in its own session. */
  const decided = new Map<string, Map<string, DecidedRule>>();

  /** Drops the records whose item left the state. */
  const prune = (): void => {
    for (const [sessionId, items] of decided) {
      for (const itemId of items.keys()) if (itemIn(state(), sessionId, itemId) === undefined) items.delete(itemId);
      if (items.size === 0) decided.delete(sessionId);
    }
  };

  /** The rule files as the project of the decision has them now. Null when it is gone. */
  const viewFor = (from: Pick<RuleAdmin, 'list'>, { root, scope }: DecidedRule): AutoRulesView | null => {
    const shown = from.list(root);
    // Every project has the same user file, so a removed worktree does not matter for its rules.
    const view = shown === null && scope === 'user' ? from.list(home) : shown;
    return view === null || (scope !== 'user' && view.root !== root) ? null : view;
  };
  const tryView = (rule: DecidedRule): AutoRulesView | null => {
    try {
      return admin === undefined ? null : viewFor(admin, rule);
    } catch (error) {
      log(`automation rules of an item could not be listed (${errorCode(error)})`);
      return null;
    }
  };
  /** What an item of the rule may show. Undefined when these files say nothing about it. */
  const levelIn = (view: AutoRulesView | null, rule: DecidedRule): LevelChange | undefined => {
    const file = view?.files.find(({ scope }) => scope === rule.scope);
    const current = file?.trusted === true ? file.rules.find((found) => isSameText(found, rule)) : undefined;
    if (current === undefined) return undefined;
    return current.status === 'on' ? { sensitivity: ruleSensitivity(current) } : { refused: 'inactive' };
  };

  /** Null when the level is written. */
  const write = (decidedRule: DecidedRule, sensitivity: AutoSensitivity): LevelRefusal | null => {
    if (admin === undefined) return 'failed';
    const { root: _root, scope, ...rule } = decidedRule;
    const view = viewFor(admin, decidedRule);
    if (view === null) return 'gone';
    const { root } = view;
    const file = view.files.find((found) => found.scope === scope);
    if (file === undefined || file.state === 'missing') return 'gone';
    // What a file that cannot be read holds is not known.
    if (file.state === 'bad' || file.hash === null) return file.trusted ? 'failed' : 'untrusted';
    const current = file.rules.find((found) => isSameText(found, rule));
    if (current === undefined) return 'gone';
    if (!file.trusted) return 'untrusted';
    // Its level counts nowhere, and a write could change a shared file for nothing.
    if (current.status !== 'on') return 'inactive';
    // A write would end the open waits of every session. No level in the file means strict too.
    if (ruleSensitivity(current) === sensitivity) return null;
    const answer = admin.change({ cwd: root, root, expected: { [scope]: file.hash }, changes: [{ kind: 'edit', scope, id: rule.id, set: { sensitivity } }] });
    if (answer === null) return 'gone';
    return answer.ok ? null : REFUSALS[answer.code];
  };
  const tryWrite = (rule: DecidedRule, sensitivity: AutoSensitivity): LevelRefusal | null => {
    try {
      return write(rule, sensitivity);
    } catch (error) {
      // Never the error's text: it can quote a rule file.
      log(`automation rule level could not be changed (${errorCode(error)})`);
      return 'failed';
    }
  };

  return {
    remember: (sessionId, itemId, cwd, { id, scope, when, action, how }) => {
      prune();
      let root: string;
      try {
        root = rootOf(cwd);
      } catch {
        // With no record, a change of the level is refused.
        return;
      }
      const items = decided.get(sessionId) ?? new Map<string, DecidedRule>();
      decided.set(sessionId, items.set(itemId, { root, id, scope, when, action, ...(how === undefined ? {} : { how }) }));
    },
    set: (sessionId, itemId, sensitivity) => {
      if (itemIn(state(), sessionId, itemId) === undefined) return;
      const rule = decided.get(sessionId)?.get(itemId);
      const refused = rule === undefined ? 'gone' : tryWrite(rule, sensitivity);
      if (rule === undefined || refused !== null) {
        update(applyAutoLevel(state(), sessionId, itemId, { refused: refused ?? 'gone' }));
        return;
      }
      let next = state();
      for (const [id, items] of decided) {
        for (const [other, itsRule] of items) {
          if (!isSameRule(itsRule, rule)) continue;
          // In another project, a rule of the user file can be out of use.
          const change = itsRule.root === rule.root ? undefined : levelIn(tryView(itsRule), itsRule);
          next = applyAutoLevel(next, id, other, change ?? { sensitivity });
        }
      }
      update(next);
    },
    refresh: (view) => {
      let next = state();
      const views = new Map<string, AutoRulesView | null>([[view.root, view]]);
      for (const [sessionId, items] of decided) {
        for (const [itemId, rule] of items) {
          if (rule.scope !== 'user' && rule.root !== view.root) continue;
          // Whether a rule of the user file is in use depends on the files of the item's own project.
          if (!views.has(rule.root)) views.set(rule.root, tryView(rule));
          const change = levelIn(views.get(rule.root) ?? null, rule);
          if (change === undefined) continue;
          const item = itemIn(next, sessionId, itemId);
          // To read the file does not prove that Herd can write it now.
          if (item?.id !== undefined && item.levelRefused === 'failed' && 'sensitivity' in change && item.sensitivity === change.sensitivity) continue;
          next = applyAutoLevel(next, sessionId, itemId, change);
        }
      }
      update(next);
    },
    check: (sessionId, itemId) => {
      const rule = decided.get(sessionId)?.get(itemId);
      const change = rule === undefined ? undefined : levelIn(tryView(rule), rule);
      if (change !== undefined) update(applyAutoLevel(state(), sessionId, itemId, change));
    },
  };
}
