import type { Id, Participant, Region, Workspace } from '../domain/models';

/** V0.9 independent-region operations. Membership is Participant.regionId only. */
export const REGION_NAME_LIMIT = 40;

function requireId(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label}无效。`);
}
function normalizeName(value: string) {
  const name = value.trim();
  if (!name) throw new Error('赛区名称不能为空。');
  if (name.length > REGION_NAME_LIMIT) throw new Error(`赛区名称最多 ${REGION_NAME_LIMIT} 个字符。`);
  return name;
}
function requireTime(value: string) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new Error('操作时间无效。');
}
function regionsOf(state: Workspace): Region[] {
  return state.regions ?? [];
}
function replace(state: Workspace, regions: Region[]): Workspace {
  return { ...state, regions };
}

export function listRegions(state: Workspace): Region[] {
  return regionsOf(state);
}
export function regionById(state: Workspace, regionId: Id): Region | undefined {
  return regionsOf(state).find(region => region.id === regionId);
}
export function regionMembers(state: Workspace, regionId: Id): Participant[] {
  return state.participants.filter(person => person.regionId === regionId);
}
export function regionEventCount(state: Workspace, regionId: Id): number {
  return state.tournaments.filter(tournament => tournament.regionId === regionId).length;
}
export function isRegionArchived(region: Region): boolean {
  return region.archivedAt !== undefined;
}
/** Disambiguate preserved duplicate names in selects without merging them. */
export function regionLabel(region: Region, all: Region[]): string {
  const duplicate = all.filter(item => item.name === region.name).length > 1;
  return `${region.name}${duplicate ? ` · ${region.id.slice(0, 6)}` : ''}${region.archivedAt ? '（已归档）' : ''}`;
}
export function createRegion(state: Workspace, name: string, at: string, id: string = crypto.randomUUID()): Workspace {
  requireId(id, '赛区');
  requireTime(at);
  const regionName = normalizeName(name);
  const regions = regionsOf(state);
  if (regions.some(region => region.id === id)) throw new Error('赛区编号重复。');
  return replace(state, [...regions, { id, name: regionName, createdAt: at, updatedAt: at }]);
}
export function renameRegion(state: Workspace, regionId: Id, name: string, at: string): Workspace {
  requireId(regionId, '赛区');
  requireTime(at);
  const target = regionById(state, regionId);
  if (!target) throw new Error('赛区不存在。');
  const regionName = normalizeName(name);
  if (regionName === target.name) return state;
  return replace(state, regionsOf(state).map(region => region.id === regionId ? { ...region, name: regionName, updatedAt: at } : region));
}
export function archiveRegion(state: Workspace, regionId: Id, at: string): Workspace {
  requireId(regionId, '赛区');
  requireTime(at);
  if (!regionById(state, regionId)) throw new Error('赛区不存在。');
  return replace(state, regionsOf(state).map(region => region.id === regionId ? { ...region, archivedAt: at, updatedAt: at } : region));
}
export function unarchiveRegion(state: Workspace, regionId: Id, at: string): Workspace {
  requireId(regionId, '赛区');
  requireTime(at);
  if (!regionById(state, regionId)) throw new Error('赛区不存在。');
  return replace(state, regionsOf(state).map(region => region.id === regionId
    ? { ...region, archivedAt: undefined, updatedAt: at }
    : region));
}
export function deleteRegion(state: Workspace, regionId: Id): Workspace {
  requireId(regionId, '赛区');
  if (!regionById(state, regionId)) throw new Error('赛区不存在。');
  if (regionEventCount(state, regionId) > 0) throw new Error('赛区仍关联赛事，请先归档而不是删除。');
  return {
    ...state,
    regions: regionsOf(state).filter(region => region.id !== regionId),
    participants: state.participants.map(person => person.regionId === regionId
      ? (() => { const { regionId: _removed, ...rest } = person; return rest as Participant; })()
      : person),
  };
}
export function setParticipantRegion(state: Workspace, participantId: Id, regionId: Id | null, at: string): Workspace {
  requireId(participantId, '战队');
  requireTime(at);
  if (regionId !== null) {
    const region = regionById(state, regionId);
    if (!region) throw new Error('赛区不存在。');
    if (region.archivedAt) throw new Error('赛区已归档，不能加入新战队。');
  }
  if (!state.participants.some(person => person.id === participantId)) throw new Error('战队不存在。');
  return {
    ...state,
    participants: state.participants.map(person => {
      if (person.id !== participantId) return person;
      if (regionId === null) {
        const { regionId: _removed, ...rest } = person;
        return rest as Participant;
      }
      return { ...person, regionId };
    }),
  };
}
export function transferParticipantRegion(state: Workspace, participantId: Id, regionId: Id | null, at: string): Workspace {
  return setParticipantRegion(state, participantId, regionId, at);
}
