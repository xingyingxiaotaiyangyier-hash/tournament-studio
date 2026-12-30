import type { Participant, Region, Tournament, Workspace } from '../domain/models';

/**
 * Pure V0.8 -> V0.9 workspace migration planning.
 *
 * This module never writes storage. It returns either a complete schema-2
 * workspace or a strict conflict list. Callers must abort on any conflict and
 * leave the original save untouched.
 */

export type MigrationConflictCode =
  | 'invalid-workspace'
  | 'invalid-region'
  | 'invalid-participant'
  | 'invalid-member'
  | 'duplicate-member'
  | 'team-multi-region'
  | 'event-multi-region'
  | 'event-roster-mismatch'
  | 'duplicate-region-id'
  | 'duplicate-region-name-not-allowed';

export interface MigrationConflict {
  code: MigrationConflictCode;
  message: string;
  regionIds?: string[];
  participantId?: string;
  participantName?: string;
  eventId?: string;
  eventName?: string;
}

export interface LegacyRegionSummary {
  id: string;
  name: string;
  memberCount: number;
  legacyEventId: string;
}

export interface WorkspaceMigrationPlan {
  /** Null when any blocking conflict exists. */
  state: Workspace | null;
  conflicts: MigrationConflict[];
  alreadyMigrated: boolean;
  regions: LegacyRegionSummary[];
  assignedTeams: number;
  unassignedTeams: number;
}

type RecordValue = Record<string, unknown>;
const record = (value: unknown): value is RecordValue => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const time = (value: unknown): value is string => text(value) && Number.isFinite(Date.parse(value));
const unique = (values: unknown[]) => new Set(values).size === values.length;

function conflict(code: MigrationConflictCode, message: string, extra: Partial<MigrationConflict> = {}): MigrationConflict {
  return { code, message, ...extra };
}

function parseLegacyWorkspace(value: unknown): { state: Workspace | null; conflicts: MigrationConflict[]; regions: LegacyRegionSummary[] } | null {
  if (!record(value) || value.schemaVersion !== 1) return null;
  const conflicts: MigrationConflict[] = [];
  if (!Array.isArray(value.participants)) return { state: value as unknown as Workspace, conflicts: [conflict('invalid-workspace', '参与者列表格式无效。')], regions: [] };
  if (!Array.isArray(value.registration)) return { state: value as unknown as Workspace, conflicts: [conflict('invalid-workspace', '报名草稿格式无效。')], regions: [] };
  if (!Array.isArray(value.tournaments)) return { state: value as unknown as Workspace, conflicts: [conflict('invalid-workspace', '赛事列表格式无效。')], regions: [] };

  const participants = value.participants as Participant[];
  const participantIds = new Set(participants.map(person => person.id));
  const legacyRegions = value.regions;
  if (legacyRegions !== undefined && !Array.isArray(legacyRegions)) {
    return { state: value as unknown as Workspace, conflicts: [conflict('invalid-workspace', '赛区列表格式无效。')], regions: [] };
  }
  const entries = (legacyRegions ?? []) as RecordValue[];
  if (!unique(entries.map(region => region.id))) {
    conflicts.push(conflict('duplicate-region-id', '旧赛区 ID 重复，无法安全迁移。'));
  }

  const membership = new Map<string, string[]>();
  const summaries: LegacyRegionSummary[] = [];
  const newRegions: Region[] = [];

  for (const old of entries) {
    if (!record(old) || !text(old.id) || !text(old.eventId) || !text(old.name) || !Array.isArray(old.memberIds)
      || !time(old.createdAt) || !time(old.updatedAt)) {
      conflicts.push(conflict('invalid-region', `旧赛区 ${String(old?.id ?? '未知')} 字段无效。`));
      continue;
    }
    if (old.name.length > 40) {
      conflicts.push(conflict('invalid-region', `旧赛区 ${old.id} 名称超过 40 个字符。`, { regionIds: [old.id] }));
    }
    if (!unique(old.memberIds)) {
      conflicts.push(conflict('duplicate-member', `旧赛区 ${old.name} 含重复成员。`, { regionIds: [old.id] }));
    }
    for (const memberId of old.memberIds) {
      if (!text(memberId) || !participantIds.has(memberId)) {
        conflicts.push(conflict('invalid-member', `旧赛区 ${old.name} 含不存在的战队 ${String(memberId)}。`, { regionIds: [old.id] }));
        continue;
      }
      const regions = membership.get(memberId) ?? [];
      regions.push(old.id);
      membership.set(memberId, regions);
    }
    newRegions.push({
      id: old.id,
      name: old.name,
      createdAt: old.createdAt,
      updatedAt: old.updatedAt,
      legacyEventId: old.eventId,
    });
    summaries.push({ id: old.id, name: old.name, memberCount: old.memberIds.length, legacyEventId: old.eventId });
  }

  for (const [participantId, regionIds] of membership) {
    if (regionIds.length > 1) {
      const person = participants.find(item => item.id === participantId);
      conflicts.push(conflict('team-multi-region', `战队 ${person?.name ?? participantId} 同时属于多个旧赛区：${regionIds.join('、')}。`, {
        participantId, participantName: person?.name, regionIds,
      }));
    }
  }

  // Map unambiguous event -> legacy region associations for legacy tournaments.
  // The actual audited data has zero legacy tournaments, but old backups may.
  const oldRegionsByEvent = new Map<string, Region[]>();
  for (const old of entries) {
    if (!text(old.id) || !text(old.eventId)) continue;
    const list = oldRegionsByEvent.get(old.eventId) ?? [];
    list.push(newRegions.find(region => region.id === old.id)!);
    oldRegionsByEvent.set(old.eventId, list);
  }

  const tournaments = (value.tournaments as Tournament[]).map(tournament => {
    const next = structuredClone(tournament);
    const candidates = oldRegionsByEvent.get(tournament.id) ?? [];
    if (candidates.length === 0) return next;
    if (candidates.length > 1) {
      conflicts.push(conflict('event-multi-region', `赛事 ${tournament.name} 关联了多个旧赛区，无法自动确定。`, {
        eventId: tournament.id, eventName: tournament.name, regionIds: candidates.map(region => region.id),
      }));
      return next;
    }
    const region = candidates[0]!;
    const regionMembers = new Set((entries.find(old => old.id === region.id)?.memberIds as string[] | undefined) ?? []);
    const missing = next.entries.filter(entry => !regionMembers.has(entry.participantId));
    if (missing.length > 0) {
      conflicts.push(conflict('event-roster-mismatch', `赛事 ${tournament.name} 的参赛名单不属于旧赛区 ${region.name}，无法自动归属。`, {
        eventId: tournament.id, eventName: tournament.name, regionIds: [region.id],
      }));
      return next;
    }
    next.regionId = region.id;
    next.regionName = region.name;
    next.entries = next.entries.map(entry => ({
      ...entry,
      regionId: region.id,
      regionName: region.name,
    }));
    return next;
  });

  const nextParticipants = participants.map(person => {
    const regionIds = membership.get(person.id) ?? [];
    if (regionIds.length > 1) return { ...person };
    if (regionIds.length === 0) {
      const { regionId: _none, ...rest } = person;
      return rest as Participant;
    }
    return { ...person, regionId: regionIds[0]! };
  });

  const next: Workspace = {
    ...(value as unknown as Workspace),
    schemaVersion: 2,
    revision: Math.max(0, Number(value.revision) || 0) + 1,
    participants: nextParticipants,
    tournaments,
    regions: newRegions,
  };

  return {
    state: conflicts.length ? null : next,
    conflicts,
    regions: summaries,
  };
}

export function planWorkspaceMigration(value: unknown): WorkspaceMigrationPlan {
  if (record(value) && value.schemaVersion === 2) {
    const participants = Array.isArray(value.participants) ? value.participants as Participant[] : [];
    return {
      state: value as unknown as Workspace,
      conflicts: [],
      alreadyMigrated: true,
      regions: [],
      assignedTeams: participants.filter(person => person.regionId).length,
      unassignedTeams: participants.filter(person => !person.regionId).length,
    };
  }
  const parsed = parseLegacyWorkspace(value);
  if (!parsed) {
    return {
      state: null,
      conflicts: [conflict('invalid-workspace', '工作区不是可迁移的 V0.8 存档。')],
      alreadyMigrated: false,
      regions: [],
      assignedTeams: 0,
      unassignedTeams: 0,
    };
  }
  const participants = parsed.state?.participants ?? [];
  return {
    state: parsed.state,
    conflicts: parsed.conflicts,
    alreadyMigrated: false,
    regions: parsed.regions,
    assignedTeams: participants.filter(person => person.regionId).length,
    unassignedTeams: participants.filter(person => !person.regionId).length,
  };
}

/** Used by the storage decoder for legacy schema 1 objects. */
export function migrateWorkspaceV1(value: unknown): Workspace {
  const plan = planWorkspaceMigration(value);
  if (plan.conflicts.length) {
    throw new Error(`旧版赛区数据存在无法自动迁移的冲突，未写入：${plan.conflicts.map(item => item.message).join(' ')}`);
  }
  if (!plan.state) throw new Error('旧版工作区迁移未生成结果。');
  return plan.state;
}
