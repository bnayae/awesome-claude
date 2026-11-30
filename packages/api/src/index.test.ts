import type { Agent } from '@fleet/model';
import { expect, expectTypeOf, test } from 'vitest';
import { API_VERSION, type AgentAction, type AgentSource, type AvatarProvider, type BadgeStatProvider, type Disposable, type FleetApi, type Registry, type SessionOpener } from './index.js';

test('version 1', () => {
  expect(API_VERSION).toBe(1);
  expectTypeOf<FleetApi['version']>().toEqualTypeOf<1>();
});

test('registries return a Disposable from register', () => {
  expectTypeOf<Registry<SessionOpener>['register']>().returns.toEqualTypeOf<Disposable>();
  expectTypeOf<FleetApi['sessionOpeners']>().toEqualTypeOf<Registry<SessionOpener>>();
  expectTypeOf<FleetApi['agentActions']>().toEqualTypeOf<Registry<AgentAction>>();
  expectTypeOf<FleetApi['avatars']>().toEqualTypeOf<Registry<AvatarProvider>>();
  expectTypeOf<FleetApi['badgeStats']>().toEqualTypeOf<Registry<BadgeStatProvider>>();
  expectTypeOf<FleetApi['agentSources']>().toEqualTypeOf<Registry<AgentSource>>();
});

test('an opener and an action can be written against the types', () => {
  const opener: SessionOpener = { id: 'x.open', label: 'Open', canOpen: () => true, open: () => undefined };
  const action: AgentAction = { id: 'x.act', label: 'Act', when: (a: Agent) => a.kind === 'session', run: async () => {} };
  expect([opener.id, action.id]).toEqual(['x.open', 'x.act']);
});
