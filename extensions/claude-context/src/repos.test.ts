import { describe, expect, it } from 'vitest';
import type { Agent } from '@fleet/model';
import { fleetRepos, repoRoots } from './repos.js';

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
