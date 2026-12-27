import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { resolvePlace, type GitRun } from '@herd/git';
import {
  AUTO_SCOPES,
  isRecord,
  parseAutoRuleFile,
  ruleStatuses,
  type AutoRule,
  type AutoScope,
  type JsonRecord,
  type RuleWithStatus,
  type ScopedRule,
  type ScopedRuleFile,
  type UntrustedRuleFile,
} from '@herd/model';
import { hashFile, type TrustStore } from './auto-trust-store.js';

/** The page shows these, so the shape lives in the model. */
export type UntrustedFile = UntrustedRuleFile;

export interface RuleScan {
  readonly rules: readonly ScopedRule[];
  readonly untrusted: readonly UntrustedFile[];
}

export function rulePaths(userFile: string, root: string): Readonly<Record<AutoScope, string>> {
  return {
    user: userFile,
    project: path.join(root, '.claude', 'herd-auto.json'),
    local: path.join(root, '.claude', 'herd-auto.local.json'),
  };
}

/** The bytes of a rule file, hashed and parsed. `error` is a fixed text, never file text. */
export type ParsedRuleBytes =
  | { readonly ok: true; readonly hash: string; readonly json: JsonRecord; readonly rules: readonly AutoRule[] }
  | { readonly ok: false; readonly hash: string; readonly error: string };

export function parseRuleBytes(bytes: Buffer): ParsedRuleBytes {
  const hash = hashFile(bytes);
  let json: unknown;
  try {
    json = JSON.parse(bytes.toString('utf8'));
  } catch {
    // A SyntaxError message can quote file text.
    return { ok: false, hash, error: 'rule file is not valid JSON' };
  }
  if (!isRecord(json)) return { ok: false, hash, error: 'rule file is not an object' };
  const parsed = parseAutoRuleFile(json);
  return parsed instanceof Error ? { ok: false, hash, error: parsed.message } : { ok: true, hash, json, rules: parsed.rules };
}

interface Cached {
  readonly mtimeMs: number;
  readonly size: number;
  /** A save replaces the file, and the new one can have the same time and size. */
  readonly ino: number;
  readonly hash: string;
  /** Empty for a bad file. */
  readonly rules: readonly AutoRule[];
}

function readRules(file: string): { hash: string; rules: readonly AutoRule[] } | Error {
  try {
    const parsed = parseRuleBytes(readFileSync(file));
    return parsed.ok ? { hash: parsed.hash, rules: parsed.rules } : new Error(parsed.error);
  } catch {
    return new Error('rule file could not be read');
  }
}

/** The rules that are `on`. Ids keep the order they first appear in, and an untrusted rule holds no place. */
function activeRules(statuses: readonly RuleWithStatus[]): readonly ScopedRule[] {
  const counted = statuses.filter((item) => item.status !== 'untrusted');
  const on = new Map(counted.filter((item) => item.status === 'on').map(({ scope, rule }) => [rule.id, { ...rule, scope }]));
  return [...new Set(counted.map((item) => item.rule.id))].flatMap((id) => on.get(id) ?? []);
}

/** Reads the rule files for a session's `cwd`. A file is read again when its time, size or inode changes. */
export function createRuleReader(options: {
  readonly userFile: string;
  readonly gitRun: GitRun;
  readonly trust: TrustStore;
  readonly log: (line: string) => void;
}): (cwd: string) => RuleScan {
  const cache = new Map<string, Cached>();

  function load(file: string): Cached | undefined {
    let mtimeMs: number;
    let size: number;
    let ino: number;
    try {
      ({ mtimeMs, size, ino } = statSync(file));
    } catch {
      cache.delete(file);
      return undefined;
    }
    const hit = cache.get(file);
    if (hit?.mtimeMs === mtimeMs && hit.size === size && hit.ino === ino) return hit;
    const read = readRules(file);
    if (read instanceof Error) {
      options.log(`automation rule file ${file} was skipped: ${read.message}`);
      const bad: Cached = { mtimeMs, size, ino, hash: '', rules: [] };
      cache.set(file, bad);
      return bad;
    }
    const fresh: Cached = { mtimeMs, size, ino, ...read };
    cache.set(file, fresh);
    return fresh;
  }

  return (cwd) => {
    const root = resolvePlace(cwd, options.gitRun).place.path;
    const paths = rulePaths(options.userFile, root);
    const files: ScopedRuleFile[] = [];
    const untrusted: UntrustedFile[] = [];
    for (const scope of AUTO_SCOPES) {
      const file = paths[scope];
      const loaded = load(file);
      if (loaded === undefined) continue;
      // Project and local files can come from a repo, so they always need trust. A git check has path differentials.
      const trusted = scope === 'user' || options.trust.isTrusted(file, loaded.hash);
      files.push({ scope, trusted, rules: loaded.rules });
      if (trusted) continue;
      const enabled = loaded.rules.filter((rule) => rule.enabled);
      if (enabled.length > 0) {
        untrusted.push({ path: file, scope, hash: loaded.hash, rules: enabled.map(({ id, when }) => ({ id, when })) });
      }
    }
    return { rules: activeRules(ruleStatuses(files)), untrusted };
  };
}
