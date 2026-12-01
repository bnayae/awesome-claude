import { describe, expect, test } from 'vitest';
import { vscePackageArgs } from './vsce-args.ts';

describe('vscePackageArgs', () => {
  test('a plain package bundles nothing from node_modules and writes to the given file', () => {
    expect(vscePackageArgs('/out/x-0.1.0.vsix', false)).toEqual(['package', '--no-dependencies', '--allow-missing-repository', '--out', '/out/x-0.1.0.vsix']);
  });

  test('a pre-release package is marked as one: vsce publish --pre-release refuses any other', () => {
    expect(vscePackageArgs('/out/x-0.1.0.vsix', true)).toContain('--pre-release');
  });
});
