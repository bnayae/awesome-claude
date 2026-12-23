import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { resolvePlace, type GitRun } from '@herd/git';
import { AUTO_SCOPES, mergeAutoRules, parseAutoRuleFile, type AutoRule, type AutoScope, type ScopedRule } from '@herd/model';
import { hashFile, type TrustStore } from './auto-trust-store.js';

export interface UntrustedFile {
  readonly path: string;
  readonly scope: AutoScope;
  readonly hash: string;
  /** The file's enabled rules only. */
  readonly rules: readonly { readonly id: string; readonly when: string }[];
}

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

interface Cached {
  readonly mtimeMs: number;
  readonly size: number;
  readonly hash: string;
  /** Empty for a bad file. */
  readonly rules: readonly AutoRule[];
}

function readRules(file: string): { hash: string; rules: readonly AutoRule[] } | Error {
  try {
    const bytes = readFileSync(file);
    let json: unknown;
    try {
      json = JSON.parse(bytes.toString('utf8'));
    } catch {
      // A SyntaxError message can quote file text, so the log gets a fixed text.
      return new Error('rule file is not valid JSON');
    }
    const parsed = parseAutoRuleFile(json);
    return parsed instanceof Error ? parsed : { hash: hashFile(bytes), rules: parsed.rules };
  } catch {
    return new Error('rule file could not be read');
  }
}

/** Reads the rule files for a session's `cwd`. Files are cached by `mtimeMs`. */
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
    try {
      ({ mtimeMs, size } = statSync(file));
    } catch {
      cache.delete(file);
      return undefined;
    }
    const hit = cache.get(file);
    if (hit?.mtimeMs === mtimeMs && hit.size === size) return hit;
    const read = readRules(file);
    if (read instanceof Error) {
      options.log(`automation rule file ${file} was skipped: ${read.message}`);
      const bad: Cached = { mtimeMs, size, hash: '', rules: [] };
      cache.set(file, bad);
      return bad;
    }
    const fresh: Cached = { mtimeMs, size, ...read };
    cache.set(file, fresh);
    return fresh;
  }

  return (cwd) => {
    const root = resolvePlace(cwd, options.gitRun).place.path;
    const paths = rulePaths(options.userFile, root);
    const files: { scope: AutoScope; rules: readonly AutoRule[] }[] = [];
    const untrusted: UntrustedFile[] = [];
    for (const scope of AUTO_SCOPES) {
      const file = paths[scope];
      const loaded = load(file);
      if (loaded === undefined) continue;
      // Local skips trust only when git positively says the file is untracked (empty output).
      const needsTrust = scope === 'project' || (scope === 'local' && options.gitRun(['ls-files', '--', file], root) !== '');
      if (!needsTrust || options.trust.isTrusted(file, loaded.hash)) {
        files.push({ scope, rules: loaded.rules });
        continue;
      }
      files.push({ scope, rules: loaded.rules.filter((rule) => !rule.enabled) });
      const enabled = loaded.rules.filter((rule) => rule.enabled);
      if (enabled.length > 0) {
        untrusted.push({ path: file, scope, hash: loaded.hash, rules: enabled.map(({ id, when }) => ({ id, when })) });
      }
    }
    return { rules: mergeAutoRules(files), untrusted };
  };
}
