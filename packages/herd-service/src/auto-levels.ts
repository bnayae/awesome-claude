/**
 * Changes the level of the rule behind an answer or a stop, from the page or a view. They name only the item: the rule
 * comes from the record that was made here at the decision, and a rule that is not the same any more is never written.
 */
import { applyAutoLevel, ruleSensitivity, type AutoChangeCode, type AutoContinue, type AutoRulesView, type AutoSensitivity, type AutoStop, type HerdState, type LevelRefusal, type OldAutoContinue, type ScopedRule } from '@herd/model';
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
  /** Shows the levels of these rule files on the items of the same rules. For a change that no item asked for. */
  refresh(view: AutoRulesView): void;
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

  /** Null when the level is written. */
  const write = ({ root: decidedRoot, scope, ...rule }: DecidedRule, sensitivity: AutoSensitivity): LevelRefusal | null => {
    if (admin === undefined) return 'failed';
    const shown = admin.list(decidedRoot);
    // Every project has the same user file, so a removed worktree does not matter for its rules.
    const view = shown === null && scope === 'user' ? admin.list(home) : shown;
    if (view === null || (scope !== 'user' && view.root !== decidedRoot)) return 'gone';
    const { root } = view;
    const file = view.files.find((found) => found.scope === scope);
    if (file === undefined || file.state === 'missing') return 'gone';
    // What a file that cannot be read holds is not known.
    if (file.state === 'bad' || file.hash === null) return file.trusted ? 'failed' : 'untrusted';
    const current = file.rules.find((found) => isSameText(found, rule));
    if (current === undefined) return 'gone';
    if (!file.trusted) return 'untrusted';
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
        for (const [other, itsRule] of items) if (isSameRule(itsRule, rule)) next = applyAutoLevel(next, id, other, { sensitivity });
      }
      update(next);
    },
    refresh: ({ root, files }) => {
      let next = state();
      for (const [sessionId, items] of decided) {
        for (const [itemId, rule] of items) {
          if (rule.scope !== 'user' && rule.root !== root) continue;
          const file = files.find(({ scope }) => scope === rule.scope);
          const current = file?.trusted === true ? file.rules.find((found) => isSameText(found, rule)) : undefined;
          if (current === undefined) continue;
          const sensitivity = ruleSensitivity(current);
          const item = itemIn(next, sessionId, itemId);
          // To read the file does not prove that Herd can write it now.
          if (item?.id !== undefined && item.levelRefused === 'failed' && item.sensitivity === sensitivity) continue;
          next = applyAutoLevel(next, sessionId, itemId, { sensitivity });
        }
      }
      update(next);
    },
  };
}
