/** What the pane reads and does with the rule files. Reads the bytes on disk each time, never the judge's cache. */
import { renameSync, statSync } from 'node:fs';
import path from 'node:path';
import type { GitRun } from '@herd/git';
import {
  applyRuleChanges,
  AUTO_SCOPES,
  AUTO_WAIT_MAX_S,
  AUTO_WAIT_MIN_S,
  completeIds,
  newlyActive,
  ruleStatuses,
  touchedScopes,
  unreadableCount,
  type AutoChangeAnswer,
  type AutoChangeRequest,
  type AutoFileView,
  type AutoRule,
  type AutoRulesView,
  type AutoScope,
  type AutoTrustRequest,
  type EditCode,
  type JsonRecord,
  type RuleRef,
  type ScopedRuleFile,
} from '@herd/model';
import { AUTO_LOG_MAX, readAutoLog } from './auto-log.js';
import { parseRuleBytes, rulePaths, ruleRoot } from './auto-rules-store.js';
import type { TrustStore } from './auto-trust-store.js';
import { readRuleFile } from './rule-file-read.js';
import { isSameFile, safeTarget, writeRuleFiles, type PlannedWrite, type WriteResult } from './rule-file-writer.js';

const RECENT_MAX = 10;

export interface RuleAdmin {
  /** null when `cwd` is not an existing folder. */
  list(cwd: string): AutoRulesView | null;
  /** null when `cwd` is not an existing folder. */
  trust(request: AutoTrustRequest): AutoChangeAnswer | null;
  /** Makes all changes, or none. null when `cwd` is not an existing folder. */
  change(request: AutoChangeRequest): AutoChangeAnswer | null;
}

/** An answer that says no, before the fresh view is added. */
type Refusal = Omit<Extract<AutoChangeAnswer, { ok: false }>, 'ok' | 'view'>;

/** Paths and codes only: no message may hold the text of a rule. */
const EDIT_MESSAGES: Readonly<Record<EditCode, string>> = {
  'duplicate-id': 'the file already has a rule with this id',
  'not-found': 'the file has no rule with this id',
  'bad-id': 'the id is not valid',
  'bad-when': 'the text is too long or has hidden characters',
  'bad-how': 'the how to answer text is too long or has hidden characters',
  'bad-wait': `the wait must be a whole number of seconds from ${String(AUTO_WAIT_MIN_S)} to ${String(AUTO_WAIT_MAX_S)}`,
  'bad-sensitivity': 'the sensitivity must be strict, balanced or relaxed',
  'bad-note': 'the note is too long or has hidden characters',
  'incomplete-rule': 'the rule is not complete, so it cannot be saved like this',
  'unreadable-twin': 'the file has a record with this id that Herd cannot read; fix the file by hand',
};

const WRITE_MESSAGES: Readonly<Record<Extract<WriteResult, { ok: false }>['code'], string>> = {
  'trust-not-saved': 'the trust of the new files could not be saved, so no rule file was changed',
  'write-failed': 'the rule files could not be written, so nothing was changed',
  'partial-write': 'the write failed and not everything could be put back; check the rule files and their trust',
};

const staleRefusal = (file: string): Refusal => ({ code: 'stale', message: `what is at ${file} now is not what was shown` });
/** The caller's `cwd` can leave the project whose list it was shown; the hashes of two projects can be equal. */
const movedRefusal = (now: string, shown: string): Refusal => ({ code: 'stale', message: `the session is now in another project: ${now}, not ${shown}` });
const badRefusal = (file: string): Refusal => ({ code: 'bad-file', message: `${file} is not a rule file Herd can read` });
/** `error` is one of the fixed texts of `parseRuleBytes`, such as a limit that the save would pass. */
const unsavableRefusal = (file: string, error: string): Refusal => ({ code: 'bad-file', message: `after this change Herd could not read ${file}: ${error}` });
const refKey = ({ scope, id }: RuleRef): string => `${scope}:${id.toLowerCase()}`;

/** One rule file as it is on disk now. `hash` is null when the bytes could not be read. */
type RuleFileState =
  | { readonly state: 'missing'; readonly hash: null }
  | { readonly state: 'bad'; readonly hash: string | null }
  | { readonly state: 'ok'; readonly hash: string; readonly bytes: Buffer; readonly json: JsonRecord; readonly rules: readonly AutoRule[] };

interface ScopeRead {
  readonly scope: AutoScope;
  readonly file: string;
  readonly current: RuleFileState;
  readonly trusted: boolean;
}

const jsonOf = ({ current }: ScopeRead): JsonRecord | null => (current.state === 'ok' ? current.json : null);
const ruleFileOf = ({ scope, trusted, current }: ScopeRead): ScopedRuleFile => ({
  scope,
  trusted,
  rules: current.state === 'ok' ? current.rules : [],
});

function isFolder(cwd: string): boolean {
  try {
    return path.isAbsolute(cwd) && statSync(cwd).isDirectory();
  } catch {
    return false;
  }
}

export function createRuleAdmin(options: {
  readonly userFile: string;
  readonly home: string;
  readonly engineOn: boolean;
  readonly gitRun: GitRun;
  readonly trust: TrustStore;
  readonly log: (line: string) => void;
  readonly now?: () => number;
  readonly rename?: (from: string, to: string) => void;
}): RuleAdmin {
  const now = options.now ?? Date.now;
  const rename = options.rename ?? renameSync;

  function readState(file: string): RuleFileState {
    const read = readRuleFile(file);
    if (read.kind === 'missing') return { state: 'missing', hash: null };
    if (read.kind === 'bad') {
      options.log(`automation rule file ${file} was skipped: ${read.error}`);
      return { state: 'bad', hash: null };
    }
    const { bytes } = read;
    const parsed = parseRuleBytes(bytes);
    if (!parsed.ok) return { state: 'bad', hash: parsed.hash };
    return { state: 'ok', hash: parsed.hash, bytes, json: parsed.json, rules: parsed.rules };
  }

  function isTrusted(scope: AutoScope, file: string, { state, hash }: RuleFileState): boolean {
    if (scope === 'user' || state === 'missing') return true;
    return hash !== null && options.trust.isTrusted(file, hash);
  }

  function gitIgnored(cwd: string, root: string, file: string): boolean | undefined {
    const top = options.gitRun(['rev-parse', '--show-toplevel'], cwd);
    // Also not when the top level is a folder that `ruleRoot` does not take.
    if (top !== root) return undefined;
    return options.gitRun(['check-ignore', '-q', '--', file], root) !== null;
  }

  function readScopes(root: string): Readonly<Record<AutoScope, ScopeRead>> {
    const paths = rulePaths(options.userFile, root);
    const read = (scope: AutoScope): ScopeRead => {
      const file = paths[scope];
      const current = readState(file);
      return { scope, file, current, trusted: isTrusted(scope, file, current) };
    };
    return { user: read('user'), project: read('project'), local: read('local') };
  }

  const rootOf = (cwd: string): string => ruleRoot(cwd, options.gitRun);

  function view(cwd: string): AutoRulesView {
    const root = rootOf(cwd);
    const scopes = readScopes(root);
    const read = AUTO_SCOPES.map((scope) => scopes[scope]);
    const statuses = ruleStatuses(read.map(ruleFileOf));
    const files = read.map(({ scope, file, current, trusted }): AutoFileView => {
      const ignored = scope === 'local' ? gitIgnored(cwd, root, file) : undefined;
      const complete = current.state === 'ok' ? completeIds(current.json) : new Set<string>();
      return {
        scope,
        path: file,
        state: current.state,
        hash: current.hash,
        trusted,
        ...(ignored === undefined ? {} : { gitIgnored: ignored }),
        rules:
          current.state === 'ok'
            ? statuses
                .filter((item) => item.scope === scope)
                .map(({ rule, status, by }) => ({
                  ...rule,
                  status,
                  ...(by === undefined ? {} : { by }),
                  complete: complete.has(rule.id),
                }))
            : [],
        unreadable: current.state === 'ok' ? unreadableCount(current.json) : 0,
      };
    });
    const recent = readAutoLog(options.home, AUTO_LOG_MAX).filter(({ event }) => event === 'answer').slice(0, RECENT_MAX).map(({ at, ruleId, scope, root: from }) => ({ at, ruleId, scope, root: from }));
    return { root, engineOn: options.engineOn, files, recent };
  }

  /** null when the file is now trusted. */
  function trustFile(file: string, hash: string): Refusal | null {
    const current = readState(file);
    if (current.hash !== hash) return staleRefusal(file);
    if (current.state === 'bad') return badRefusal(file);
    if (options.trust.trust(file, hash)) return null;
    // The store only says no. An unchanged file means that the record was not saved.
    return readState(file).hash === hash ? { code: 'trust-not-saved', message: `the trust of ${file} could not be saved` } : staleRefusal(file);
  }

  /** null when all changes are written. No wait between the first read and the last rename (spec, section 3). */
  function changeFiles(root: string, { expected, changes, accept = [] }: AutoChangeRequest): Refusal | null {
    const reads = readScopes(root);
    const touched = touchedScopes(changes).map((scope) => reads[scope]);

    // Also the files of the accepted rules: those rules turn on only with the text the owner was shown.
    const seen = [...touched, ...accept.map(({ scope }) => reads[scope])];
    const stale = seen.find(({ scope, current }) => current.hash !== expected[scope]);
    if (stale !== undefined) return staleRefusal(stale.file);
    const untrusted = touched.find(({ trusted }) => !trusted);
    if (untrusted !== undefined) return { code: 'untrusted', message: `${untrusted.file} is not trusted` };
    const bad = touched.find(({ current }) => current.state === 'bad');
    if (bad !== undefined) return badRefusal(bad.file);
    // One file in two scopes: a write for one scope would change the other with no check, or be lost under its write.
    const { user, project, local } = reads;
    const pairs = [[user, project], [user, local], [project, local]] as const;
    const same = pairs.find(([first, second]) => isSameFile(first.file, second.file));
    if (same !== undefined) return { code: 'unsafe-path', message: `${same[0].file} and ${same[1].file} are the same file` };
    const targets: (ScopeRead & { readonly target: string })[] = [];
    for (const read of touched) {
      const target = safeTarget(read.scope, read.file, root);
      if (target === null) return { code: 'unsafe-path', message: `Herd does not write ${read.file}: a link may lead it to another place` };
      targets.push({ ...read, target });
    }

    const raw = { user: jsonOf(reads.user), project: jsonOf(reads.project), local: jsonOf(reads.local) };
    const edited = applyRuleChanges(raw, changes, new Date(now()).toISOString());
    if (!edited.ok) return { code: edited.code, message: EDIT_MESSAGES[edited.code], change: edited.change };

    const before = AUTO_SCOPES.map((scope) => ruleFileOf(reads[scope]));
    const after = new Map(before.map((file) => [file.scope, file]));
    const writes: PlannedWrite[] = [];
    const toTrust: { path: string; hash: string }[] = [];
    for (const { scope, file, target, current } of targets) {
      const bytes = Buffer.from(`${JSON.stringify(edited.files[scope], null, 2)}\n`);
      // Read back what the judge will read, not what was meant.
      const parsed = parseRuleBytes(bytes);
      if (!parsed.ok) return unsavableRefusal(file, parsed.error);
      after.set(scope, { scope, trusted: true, rules: parsed.rules });
      writes.push({ scope, target, bytes, before: current.state === 'ok' ? current.bytes : null });
      // By the path the reader uses, never by the target of a link. For these scopes `target` is that path too.
      if (scope !== 'user') toTrust.push({ path: file, hash: parsed.hash });
    }

    const activates = newlyActive(ruleStatuses(before), ruleStatuses([...after.values()]), changes);
    const accepted = new Set(accept.map(refKey));
    if (activates.some((ref) => !accepted.has(refKey(ref)))) {
      return { code: 'activates', message: 'this would also turn on rules that no change names', activates };
    }

    const codes: string[] = [];
    const written = writeRuleFiles(writes, () => options.trust.trustAhead(toTrust), rename, (code) => codes.push(code));
    if (written.ok) return null;
    // The trust store logs the code of a failed trust save itself.
    options.log(`automation rule change: ${written.code}${codes.length === 0 ? '' : ` (${codes.join(', ')})`} for ${writes.map(({ target }) => target).join(', ')}`);
    return { ...written, message: WRITE_MESSAGES[written.code] };
  }

  const answer = (cwd: string, refused: Refusal | null): AutoChangeAnswer =>
    refused === null ? { ok: true, view: view(cwd) } : { ...refused, ok: false, view: view(cwd) };

  /** Runs `act` only for the project the caller was shown, before any other check. */
  const inShown = ({ cwd, root: shown }: { readonly cwd: string; readonly root: string }, act: (root: string) => Refusal | null): AutoChangeAnswer | null => {
    if (!isFolder(cwd)) return null;
    const root = rootOf(cwd);
    return answer(cwd, root === shown ? act(root) : movedRefusal(root, shown));
  };

  return {
    list: (cwd) => (isFolder(cwd) ? view(cwd) : null),
    trust: (request) => inShown(request, (root) => trustFile(rulePaths(options.userFile, root)[request.scope], request.hash)),
    change: (request) => inShown(request, (root) => changeFiles(root, request)),
  };
}
