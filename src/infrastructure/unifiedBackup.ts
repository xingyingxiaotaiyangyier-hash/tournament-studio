import type { Workspace } from '../domain/models';
import type { MultiStageWorkspace } from '../domain/swissEvent';
import { applyContinuations } from './continuation';
import { strictWorkspace as strictLegacy, parseBackup } from './workspaceBackup';
import { parseMultiStageBackup } from './multiStageBackup';
import { decodeMultiStageWorkspace, shape, validateMultiStageWorkspace } from './multiStageStorage';
import { decodeWorkspace } from './storage';
import { encodeWorkspace } from './workspaceCodec';
import { commitUnifiedImport, type ImportStorage } from './unifiedTransaction';
import { assertInternalGroupsPreserved } from '../groupStage/storage';
import { preserveComposed } from '../composed/storage';

export const UNIFIED_FORMAT = 'tournament-studio-unified-backup';
export const MAX_UNIFIED_BYTES = 256 * 1024 * 1024;
export interface UnifiedData { legacy: Workspace | null; multiStage: MultiStageWorkspace | null }
function checkIds(data: UnifiedData) {
  const ids = [...(data.legacy?.tournaments ?? []), ...(data.multiStage?.events ?? []), ...(data.multiStage?.groupStages ?? []), ...(data.multiStage?.composedEvents ?? [])].map(t => t.id);
  if (new Set(ids).size !== ids.length) throw new Error('文件内部存在重复赛事 ID（含跨赛制冲突），不能导入。');
}
export function exportUnifiedBackup(legacy: Workspace, multiStage: MultiStageWorkspace, at = new Date().toISOString()) {
  const data = { legacy: strictLegacy(legacy), multiStage: validateMultiStageWorkspace(multiStage) };
  checkIds(data);
  const text = JSON.stringify({ format: UNIFIED_FORMAT, version: multiStage.version >= 8 ? 4 : multiStage.version >= 7 ? 3 : 2, exportedAt: at, ...data });
  if (new TextEncoder().encode(text).length > MAX_UNIFIED_BYTES) throw new Error('统一备份超过256 MiB，无法重新导入。请分开导出。');
  return text;
}
export function parseUnifiedBackup(raw: string): UnifiedData {
  if (new TextEncoder().encode(raw).length > MAX_UNIFIED_BYTES) throw new Error('统一备份超过256 MiB，未导入。');
  const data = JSON.parse(raw.replace(/^\uFEFF/, ''));
  let parsed: UnifiedData;
  if (data?.format === UNIFIED_FORMAT) {
    const v = shape(data, 'format version exportedAt legacy multiStage');
    if (typeof v.version !== 'number' || ![1, 2, 3, 4].includes(v.version) || typeof v.exportedAt !== 'string' || !Number.isFinite(Date.parse(v.exportedAt))) throw new Error('统一备份版本或时间无效。');
    parsed = { legacy: strictLegacy(v.legacy as Workspace), multiStage: validateMultiStageWorkspace(v.multiStage) };
    if (parsed.multiStage!.version === 7 && v.version !== 3) throw new Error('内部阶段备份需要统一备份版本3。');
    if (parsed.multiStage!.version === 8 && v.version !== 4) throw new Error('组合赛事备份需要统一备份版本4。');
  } else if (data?.format === 'tournament-studio-multistage-backup') parsed = { legacy: null, multiStage: parseMultiStageBackup(raw) };
  else parsed = { legacy: parseBackup(raw), multiStage: null };
  checkIds(parsed); return parsed;
}
export function importConflicts(current: { legacy: Workspace; multiStage: MultiStageWorkspace }, incoming: UnifiedData) {
  const ids = new Set([...current.legacy.tournaments, ...current.multiStage.events, ...(current.multiStage.groupStages ?? []), ...(current.multiStage.composedEvents ?? [])].map(t => t.id));
  const events = [...(incoming.legacy?.tournaments ?? []), ...(incoming.multiStage?.events ?? []), ...(incoming.multiStage?.groupStages ?? []), ...(incoming.multiStage?.composedEvents ?? [])].filter(t => ids.has(t.id)).map(t => ({ id: t.id, name: t.name }));
  const profiles = new Map(current.legacy.participants.map(p => [p.id, p]));
  const participants = (incoming.legacy?.participants ?? []).filter(p => profiles.has(p.id) && JSON.stringify(p) !== JSON.stringify(profiles.get(p.id))).map(p => ({ id: p.id, name: p.name }));
  return { events, participants };
}
/** Additive by default. Only explicitly selected, verified continuations may advance an existing event. */
export function mergeUnifiedBackup(current: { legacy: Workspace; multiStage: MultiStageWorkspace }, incoming: UnifiedData, policy: 'reject' | 'keep-local', selected: string[] = []) {
  checkIds(incoming);
  const conflicts = importConflicts(current, incoming);
  if ((conflicts.events.length || conflicts.participants.length) && policy !== 'keep-local') throw new Error('存在 ID 冲突，须明确选择保留本机并跳过冲突，或取消导入。');
  const blockedIds = new Set(conflicts.events.map(t => t.id));
  const legacy = structuredClone(current.legacy), multiStage = structuredClone(current.multiStage);
  const advanced = selected.length ? applyContinuations({legacy, multiStage}, incoming, selected) : null;
  const addedLegacy = (incoming.legacy?.tournaments ?? []).filter(t => !blockedIds.has(t.id));
  const addedMulti = (incoming.multiStage?.events ?? []).filter(t => !blockedIds.has(t.id));
  legacy.tournaments.push(...structuredClone(addedLegacy)); multiStage.events.push(...structuredClone(addedMulti));
  // Never attach incoming children to a conflicting local parent under keep-local.
  const addedGroups = (incoming.multiStage?.groupStages ?? []).filter(s => !blockedIds.has(s.id) && !blockedIds.has(s.parentEventId));
  if (addedGroups.length) multiStage.groupStages = [...(multiStage.groupStages ?? []), ...structuredClone(addedGroups)];
  const addedComposed = (incoming.multiStage?.composedEvents ?? []).filter(e => !blockedIds.has(e.id));
  if (addedComposed.length) { multiStage.composedEvents = [...(multiStage.composedEvents ?? []), ...structuredClone(addedComposed)]; multiStage.activeComposedId ??= addedComposed[0]!.id; }
  const noProfiles = legacy.participants.length === 0;
  const existingProfiles = new Set(legacy.participants.map(p => p.id));
  const newProfiles = (incoming.legacy?.participants ?? []).filter(p => !existingProfiles.has(p.id));
  legacy.participants.push(...structuredClone(newProfiles));
  // V0.9 regions are independent records. Existing IDs are never overwritten.
  const currentRegions = legacy.regions ?? [];
  const incomingRegions = (incoming.legacy?.regions ?? []).filter(region => !currentRegions.some(existing => existing.id === region.id));
  legacy.regions = [...currentRegions, ...structuredClone(incomingRegions)];
  if (noProfiles && incoming.legacy) legacy.registration = [...incoming.legacy.registration];
  legacy.activeTournamentId ??= addedLegacy.find(t => t.id === incoming.legacy?.activeTournamentId)?.id ?? addedLegacy[0]?.id ?? null;
  multiStage.activeEventId ??= addedMulti.find(t => t.id === incoming.multiStage?.activeEventId)?.id ?? addedMulti[0]?.id ?? null;
  if (addedMulti.length || addedGroups.length || addedComposed.length) multiStage.version = Math.max(multiStage.version, incoming.multiStage?.version ?? 1) as MultiStageWorkspace['version'];
  if (multiStage.version === 8) { multiStage.composedEvents ??= []; multiStage.activeComposedId ??= null; }
  if (advanced?.legacy || addedLegacy.length || newProfiles.length || incomingRegions.length) legacy.revision++;
  if (advanced?.multi || addedMulti.length || addedGroups.length || addedComposed.length) multiStage.revision++;
  return { legacy: strictLegacy(legacy), multiStage: validateMultiStageWorkspace(multiStage), added: addedLegacy.length + addedMulti.length + addedComposed.length, addedStages: addedGroups.length, conflicts };
}
export function persistUnifiedBackup(storage: ImportStorage, baseline: [string | null, string | null], next: { legacy: Workspace; multiStage: MultiStageWorkspace }) {
  const legacy = strictLegacy(next.legacy), multiStage = validateMultiStageWorkspace(next.multiStage);
  checkIds({ legacy, multiStage });
  assertInternalGroupsPreserved(decodeMultiStageWorkspace(baseline[1]), multiStage);
  preserveComposed(decodeMultiStageWorkspace(baseline[1]), multiStage);
  const left = JSON.stringify(legacy), right = JSON.stringify(multiStage);
  commitUnifiedImport(storage, baseline, [JSON.stringify(decodeWorkspace(baseline[0])) === left ? baseline[0] : encodeWorkspace(left), JSON.stringify(decodeMultiStageWorkspace(baseline[1])) === right ? baseline[1] : encodeWorkspace(right)]);
}
