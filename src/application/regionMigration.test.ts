import { describe, expect, it } from 'vitest';
import { planWorkspaceMigration, migrateWorkspaceV1 } from './regionMigration';
import type { Workspace } from '../domain/models';

const at = '2026-10-31T00:00:00.000Z';
const legacyEventId = '31e4a2e9-1fdd-4005-a7f6-099f0cdfec49';

function participant(id: string, name = id) {
  return { id, name, attributes: {}, extensions: {} };
}

function legacyWorkspace(regionMembers: string[][], extraPlayers = 0): Record<string, unknown> {
  const ids = [...new Set(regionMembers.flat())];
  const participants = [...ids, ...Array.from({ length: extraPlayers }, (_, index) => `u${index}`)].map(id => participant(id));
  return {
    schemaVersion: 1,
    revision: 3,
    participants,
    registration: Array<string>(8).fill(''),
    tournaments: [],
    activeTournamentId: null,
    regions: regionMembers.map((members, index) => ({
      id: `r${index + 1}`,
      eventId: legacyEventId,
      name: ['中国赛区', '太平洋及欧美赛区', '游戏赛区', 'AI赛区'][index] ?? `赛区${index + 1}`,
      memberIds: members,
      createdAt: at,
      updatedAt: at,
    })),
  };
}

describe('V0.8 -> V0.9 region migration plan', () => {
  it('maps four orphan regions and keeps unassigned teams unassigned', () => {
    const raw = legacyWorkspace([['a', 'b'], ['c', 'd'], ['e', 'f'], ['g', 'h', 'i', 'j']], 2);
    const plan = planWorkspaceMigration(raw);
    expect(plan.conflicts).toEqual([]);
    expect(plan.alreadyMigrated).toBe(false);
    expect(plan.state?.schemaVersion).toBe(2);
    expect(plan.state?.revision).toBe(4);
    expect(plan.state?.regions).toHaveLength(4);
    expect(plan.state?.regions?.every(region => region.legacyEventId === legacyEventId)).toBe(true);
    expect(plan.state?.regions?.map(region => region.name)).toEqual(['中国赛区', '太平洋及欧美赛区', '游戏赛区', 'AI赛区']);
    expect(plan.state?.participants.filter(person => person.regionId).length).toBe(10);
    expect(plan.state?.participants.filter(person => !person.regionId).map(person => person.id)).toEqual(['u0', 'u1']);
    expect(plan.assignedTeams).toBe(10);
    expect(plan.unassignedTeams).toBe(2);
  });

  it('preserves exact counts for the audited 38/4/36/2 shape', () => {
    const regions = [
      Array.from({ length: 8 }, (_, i) => `c${i}`),
      Array.from({ length: 8 }, (_, i) => `p${i}`),
      Array.from({ length: 8 }, (_, i) => `g${i}`),
      Array.from({ length: 12 }, (_, i) => `ai${i}`),
    ];
    const raw = legacyWorkspace(regions, 2);
    raw.participants = (raw.participants as Record<string, unknown>[]).map((person, index) => index >= 36 ? { ...person, name: index === 36 ? 'aa' : 'FNC' } : person);
    const plan = planWorkspaceMigration(raw);
    expect(plan.conflicts).toEqual([]);
    expect(plan.state?.participants).toHaveLength(38);
    expect(plan.state?.participants.filter(person => person.regionId)).toHaveLength(36);
    expect(plan.state?.participants.filter(person => !person.regionId).map(person => person.name)).toEqual(['aa', 'FNC']);
    expect(plan.state?.regions?.map(region => region.id)).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(plan.state?.tournaments).toEqual([]);
  });

  it('aborts on a team belonging to two old regions', () => {
    const raw = legacyWorkspace([['a', 'b'], ['a', 'c']]);
    const plan = planWorkspaceMigration(raw);
    expect(plan.state).toBeNull();
    expect(plan.conflicts.some(item => item.code === 'team-multi-region')).toBe(true);
    expect(plan.conflicts[0]?.participantName).toBe('a');
    expect(() => migrateWorkspaceV1(raw)).toThrow('冲突');
  });

  it('aborts on invalid members and duplicate region ids', () => {
    const invalid = legacyWorkspace([['a']]);
    (invalid.regions as Record<string, unknown>[])[0]!.memberIds = ['a', 'missing'];
    expect(planWorkspaceMigration(invalid).conflicts.some(item => item.code === 'invalid-member')).toBe(true);
    const duplicate = legacyWorkspace([['a'], ['b']]);
    (duplicate.regions as Record<string, unknown>[])[1]!.id = 'r1';
    expect(planWorkspaceMigration(duplicate).conflicts.some(item => item.code === 'duplicate-region-id')).toBe(true);
  });

  it('is idempotent for schema 2 input', () => {
    const state = planWorkspaceMigration(legacyWorkspace([['a'], ['b']])).state as Workspace;
    const again = planWorkspaceMigration(state);
    expect(again.alreadyMigrated).toBe(true);
    expect(again.conflicts).toEqual([]);
    expect(again.state).toBe(state);
  });
});
