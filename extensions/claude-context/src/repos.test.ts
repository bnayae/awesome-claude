import { describe, expect, it } from 'vitest';
import type { Agent } from '@fleet/model';
import { chooseRepo, fleetRepos, repoRoots } from './repos.js';

function agent(root: string): Agent {
  return {
    id: root, kind: 'session', sessionId: root, name: 'n', repo: { name: 'r', root }, place: { kind: 'branch', name: 'main', path: root },
    startedAt: 0, lastStepAt: 0, toolCalls: 0, errors: 0, recentSteps: [], activity: [],
  };
}

describe('repoRoots', () => {
  it('collects roots of running and ended agents once', () => {
    expect(repoRoots({ agents: { a: agent('/r/a'), b: agent('/r/b') }, history: [agent('/r/a'), agent('/r/c')] })).toEqual(['/r/a', '/r/b', '/r/c']);
  });
});

describe('fleetRepos', () => {
  it('gives nothing when no service file exists, and never starts a service', async () => {
    expect(await fleetRepos({ FLEET_HOME: '/nonexistent/fleet-home' })).toEqual([]);
  });
});

describe('chooseRepo', () => {
  const folders = ['/w/api', '/w/web'];
  it('the header choice wins, including user scope only', () => {
    expect(chooseRepo('/x', '/w/web', '/w/api', folders)).toBe('/x');
    expect(chooseRepo(null, '/w/web', '/w/api', folders)).toBeNull();
  });
  it('with no choice, follows the active editor folder', () => {
    expect(chooseRepo(undefined, '/w/web', '/w/api', folders)).toBe('/w/web');
  });
  it('first load with no editor gives the first folder', () => {
    expect(chooseRepo(undefined, null, null, folders)).toBe('/w/api');
    expect(chooseRepo(undefined, null, null, [])).toBeNull();
  });
  it('multi-root: no editor keeps the last repo, not the first folder', () => {
    expect(chooseRepo(undefined, null, '/w/web', folders)).toBe('/w/web');
  });
  it('a last repo that is no longer open falls back to the first folder', () => {
    expect(chooseRepo(undefined, null, '/gone', folders)).toBe('/w/api');
  });
});
