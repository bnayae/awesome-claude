/** What the pane reads and does with the rule files. Reads the bytes on disk each time, never the judge's cache. */
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { resolvePlace, type GitRun } from '@herd/git';
import {
  AUTO_SCOPES,
  isComplete,
  isRecord,
  parseAutoRuleFile,
  ruleStatuses,
  unreadableCount,
  type AutoChangeAnswer,
  type AutoChangeCode,
  type AutoFileView,
  type AutoRule,
  type AutoRulesView,
  type AutoScope,
  type AutoTrustRequest,
  type JsonRecord,
} from '@herd/model';
import { readAutoLog } from './auto-log.js';
import { rulePaths } from './auto-rules-store.js';
import { hashFile, type TrustStore } from './auto-trust-store.js';

const RECENT_MAX = 10;

export interface RuleAdmin {
  /** null when `cwd` is not an existing folder. */
  list(cwd: string): AutoRulesView | null;
  /** null when `cwd` is not an existing folder. */
  trust(request: AutoTrustRequest): AutoChangeAnswer | null;
}

/** One rule file as it is on disk now. `hash` is null when the bytes could not be read. */
type RuleFileState =
  | { readonly state: 'missing'; readonly hash: null }
  | { readonly state: 'bad'; readonly hash: string | null }
  | { readonly state: 'ok'; readonly hash: string; readonly json: JsonRecord; readonly rules: readonly AutoRule[] };

function isFolder(cwd: string): boolean {
  try {
    return path.isAbsolute(cwd) && statSync(cwd).isDirectory();
  } catch {
    return false;
  }
}

function errorCode(error: unknown): string {
  return error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : 'unknown';
}

export function createRuleAdmin(options: {
  readonly userFile: string;
  readonly home: string;
  readonly engineOn: boolean;
  readonly gitRun: GitRun;
  readonly trust: TrustStore;
  readonly log: (line: string) => void;
}): RuleAdmin {
  function readBytes(file: string): Buffer | 'missing' | 'unreadable' {
    try {
      // Only a regular file is read: a FIFO would block the service.
      if (statSync(file).isFile()) return readFileSync(file);
      options.log(`automation rule file ${file} is not a regular file`);
    } catch (error) {
      const code = errorCode(error);
      if (code === 'ENOENT' || code === 'ENOTDIR') return 'missing';
      options.log(`automation rule file ${file} could not be read (${code})`);
    }
    return 'unreadable';
  }

  function readState(file: string): RuleFileState {
    const bytes = readBytes(file);
    if (bytes === 'missing') return { state: 'missing', hash: null };
    if (bytes === 'unreadable') return { state: 'bad', hash: null };
    const hash = hashFile(bytes);
    let json: unknown;
    try {
      json = JSON.parse(bytes.toString('utf8'));
    } catch {
      return { state: 'bad', hash };
    }
    const parsed = parseAutoRuleFile(json);
    return parsed instanceof Error || !isRecord(json) ? { state: 'bad', hash } : { state: 'ok', hash, json, rules: parsed.rules };
  }

  function isTrusted(scope: AutoScope, file: string, { state, hash }: RuleFileState): boolean {
    if (scope === 'user' || state === 'missing') return true;
    return hash !== null && options.trust.isTrusted(file, hash);
  }

  function gitIgnored(cwd: string, root: string, file: string): boolean | undefined {
    const top = options.gitRun(['rev-parse', '--show-toplevel'], cwd);
    if (top === null || top === '') return undefined;
    return options.gitRun(['check-ignore', '-q', '--', file], root) !== null;
  }

  const rootOf = (cwd: string): string => resolvePlace(cwd, options.gitRun).place.path;

  function view(cwd: string): AutoRulesView {
    const root = rootOf(cwd);
    const paths = rulePaths(options.userFile, root);
    const read = AUTO_SCOPES.map((scope) => {
      const file = paths[scope];
      const current = readState(file);
      return { scope, file, current, trusted: isTrusted(scope, file, current) };
    });
    const statuses = ruleStatuses(
      read.map(({ scope, current, trusted }) => ({ scope, trusted, rules: current.state === 'ok' ? current.rules : [] })),
    );
    const files = read.map(({ scope, file, current, trusted }): AutoFileView => {
      const ignored = scope === 'local' ? gitIgnored(cwd, root, file) : undefined;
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
                  complete: isComplete(current.json, rule.id),
                }))
            : [],
        unreadable: current.state === 'ok' ? unreadableCount(current.json) : 0,
      };
    });
    const recent = readAutoLog(options.home, RECENT_MAX).map(({ at, ruleId, scope, root: from }) => ({ at, ruleId, scope, root: from }));
    return { root, engineOn: options.engineOn, files, recent };
  }

  /** null when the file is now trusted. */
  function trustFile(file: string, hash: string): { code: AutoChangeCode; message: string } | null {
    const stale = { code: 'stale', message: `${file} changed or is gone` } as const;
    const current = readState(file);
    if (current.hash !== hash) return stale;
    if (current.state === 'bad') return { code: 'bad-file', message: `${file} is not a rule file Herd can read` };
    if (options.trust.trust(file, hash)) return null;
    // The store only says no. An unchanged file means that the record was not saved.
    return readState(file).hash === hash ? { code: 'trust-not-saved', message: `the trust of ${file} could not be saved` } : stale;
  }

  return {
    list: (cwd) => (isFolder(cwd) ? view(cwd) : null),
    trust: ({ cwd, scope, hash }) => {
      if (!isFolder(cwd)) return null;
      const refused = trustFile(rulePaths(options.userFile, rootOf(cwd))[scope], hash);
      return refused === null ? { ok: true, view: view(cwd) } : { ok: false, ...refused, view: view(cwd) };
    },
  };
}
