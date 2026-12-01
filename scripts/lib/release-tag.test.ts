import { describe, expect, test } from 'vitest';
import { releaseProblems } from './release-tag.ts';

const BOTH = [
  { name: 'claude-fleet', version: '0.1.0' },
  { name: 'claude-context', version: '0.1.0' },
] as const;

describe('releaseProblems', () => {
  test('a tag that names the version both extensions carry may publish', () => {
    expect(releaseProblems('v0.1.0', BOTH)).toEqual([]);
  });

  test('a tag ahead of the manifests names each extension that was not bumped', () => {
    const problems = releaseProblems('v0.2.0', BOTH);
    expect(problems).toHaveLength(2);
    expect(problems.some((p) => p.includes('claude-fleet'))).toBe(true);
    expect(problems.some((p) => p.includes('claude-context'))).toBe(true);
  });

  test('one extension left behind stops the release', () => {
    const problems = releaseProblems('v0.2.0', [
      { name: 'claude-fleet', version: '0.2.0' },
      { name: 'claude-context', version: '0.1.0' },
    ]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('claude-context');
  });

  test('a tag without the leading v is not a release tag', () => {
    expect(releaseProblems('0.1.0', BOTH)).not.toEqual([]);
  });

  test('a semver pre-release suffix is refused: the Marketplace takes only major.minor.patch', () => {
    expect(releaseProblems('v0.1.0-rc.1', BOTH)).not.toEqual([]);
  });

  test('no manifests means nothing to publish', () => {
    expect(releaseProblems('v0.1.0', [])).not.toEqual([]);
  });
});
