// The mod's hand-kept herd-view.d.ts must match the generated herd-view.js: every runtime export is declared,
// and every declared value exists at run time. A drift would let the mod type-check against a value that is not there.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import * as runtime from '../../herd/hooks/lib/herd-view.js';

const LIB = new URL('../../herd/hooks/lib/', import.meta.url);
const declarations = readFileSync(new URL('herd-view.d.ts', LIB), 'utf8');

/** Names declared as values (`export declare const|function`). Types and interfaces have no run-time part. */
const declaredValues = [...declarations.matchAll(/^export declare (?:const|function) ([A-Za-z_$][\w$]*)/gm)].flatMap((m) => (m[1] === undefined ? [] : [m[1]]));

describe('herd-view.d.ts matches herd-view.js', () => {
  test('every run-time export is declared', () => {
    expect(Object.keys(runtime).filter((name) => !declaredValues.includes(name))).toEqual([]);
  });

  test('every declared value exists at run time', () => {
    const names: readonly string[] = Object.keys(runtime);
    expect(declaredValues.filter((name) => !names.includes(name))).toEqual([]);
    expect(declaredValues.length).toBeGreaterThan(10);
  });

  test('declared literal glyphs are the run-time glyphs', () => {
    // The GLYPH declaration's body, in any layout: one line or many, any key order.
    const body = /export declare const GLYPH:\s*\{([^}]*)\}/.exec(declarations)?.[1] ?? '';
    const pairs = [...body.matchAll(/readonly\s+(\w+)\s*:\s*'([^']*)'/g)].flatMap((m): [string, string][] => (m[1] === undefined || m[2] === undefined ? [] : [[m[1], m[2]]]));
    const declared: Readonly<Record<string, string>> = Object.fromEntries(pairs);
    expect(declared).toEqual({ ...runtime.GLYPH });
  });
});
