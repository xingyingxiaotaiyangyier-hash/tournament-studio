import type { Workspace } from '../domain/models';
import { decodeWorkspace, STORAGE_KEY, type StoragePort } from './storage';
import { encodeWorkspace, storageFailure } from './workspaceCodec';
import { assertWriteAllowed, guardedSet } from './storageGate';
import { assertNoImport } from './unifiedTransaction';

export const MAX_BACKUP_BYTES = 128 * 1024 * 1024;
const FORMAT = 'tournament-studio-backup';
function keys(value: unknown, allowed: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('存档对象格式错误。');
  const object = value as Record<string, unknown>;
  if (Object.keys(object).some(key => !allowed.split(' ').includes(key))) throw new Error('文件含未知字段，可能来自不兼容的新版本；未导入。');
  return object;
}
function list(value: unknown, visit: (value: unknown) => void) {
  if (!Array.isArray(value)) throw new Error('存档列表格式错误。');
  value.forEach(visit);
}
function rule(value: unknown) { keys(value, 'id version min max decimalPlaces higherWins'); }
function gameSnapshot(value: unknown, history = false) {
  const item = keys(value, `input revision adjudication${history ? ' history' : ''}`);
  const base = keys(item.input, 'mode id seriesId index entryIds rule scores winnerEntryId');
  const input = keys(base, base.mode === 'winner' ? 'mode id seriesId index entryIds winnerEntryId' : 'mode id seriesId index entryIds rule scores');
  if (input.rule !== undefined) rule(input.rule);
  if (item.adjudication !== null) keys(item.adjudication, 'origin actor reason at winnerEntryId gameRevision inputFingerprint');
  if (history) list(item.history, value => {
    const audit = keys(value, 'origin actor reason at id action before after');
    if (audit.before !== null) gameSnapshot(audit.before);
    gameSnapshot(audit.after);
  });
}
function result(value: unknown) {
  if (value === null) return;
  const item = keys(value, 'id matchId entryIds scoring payload decision origin recordedAt revision');
  const module = keys(item.scoring, 'id version config');
  const decision = keys(item.decision, 'status reason winnerEntryId loserEntryId');
  keys(decision, decision.status === 'pending' ? 'status reason' : 'status winnerEntryId loserEntryId');
  if (module.id === 'game-series') {
    const payload = keys(item.payload, 'bestOf games left right');
    list(payload.games, game => gameSnapshot(game, true));
  } else keys(item.payload, 'left right');
}
function tournament(value: unknown, snapshot = false) {
  const item = keys(value, 'simulationConfig strengthHistory simulation scoringMode seriesConfig regionId regionName lockedAt drawSeed finalDrawSeed schemaVersion id name status entries template scoring matches createdAt updatedAt history');
  list(item.entries, entry => keys(entry, 'id participantId displayName seed regionId regionName avatarUrl'));
  // Templates and module references are compared against supported snapshots by decodeWorkspace.
  if (item.seriesConfig !== undefined) {
    const config = keys(item.seriesConfig, 'defaultBestOf stageBestOf matchBestOf gameRule'); rule(config.gameRule);
  }
  list(item.matches, value => {
    const match = keys(value, 'id roundId sources entryIds status games result'); result(match.result);
    list(match.sources, source => keys(source, 'kind seed matchId outcome'));
  });
  list(item.history, value => {
    const revision = keys(value, 'recordedAt matchId previous replacement clearedResults');
    result(revision.previous); result(revision.replacement); list(revision.clearedResults, result);
  });
  if (item.simulation !== undefined) {
    if (snapshot) throw new Error('撤销快照不能嵌套模拟数据。');
    const simulation = keys(item.simulation, 'history undo');
    list(simulation.history, value => {
      const operation = keys(value, 'id kind at scope affectedMatchIds archivedResults draws'); list(operation.archivedResults, result);
    });
    if (simulation.undo !== undefined) {
      const undo = keys(simulation.undo, 'operationId before after');
      for (const raw of [undo.before, undo.after]) {
        if (typeof raw !== 'string') throw new Error('撤销快照无效。');
        tournament(JSON.parse(raw), true);
      }
    }
  }
}
/** Import-only strict boundary. Ordinary loading remains compatible with existing saves. */
export function strictWorkspace(value: unknown): Workspace {
  const pending: unknown[] = [value];
  while (pending.length) {
    const item = pending.pop();
    if (typeof item === 'number' && !Number.isFinite(item)) throw new Error('存档含超出范围的数值。');
    if (item && typeof item === 'object') for (const child of Object.values(item)) pending.push(child);
  }
  const item = keys(value, 'schemaVersion revision participants registration tournaments activeTournamentId regions');
  list(item.participants, person => keys(person, 'id name avatarUrl attributes extensions regionId'));
  if (item.regions !== undefined) list(item.regions, region => {
    const raw = region as Record<string, unknown>;
    // Accept both the V0.8 event-scoped region and the V0.9 independent region.
    if ('eventId' in raw || 'memberIds' in raw) keys(region, 'id eventId name memberIds createdAt updatedAt');
    else keys(region, 'id name createdAt updatedAt archivedAt legacyEventId');
  });
  list(item.tournaments, value => tournament(value));
  // attributes/extensions are explicitly defined open data containers, not executable rules.
  return decodeWorkspace(JSON.stringify(item));
}
export function parseBackup(raw: string): Workspace {
  if (new TextEncoder().encode(raw).length > MAX_BACKUP_BYTES) throw new Error('存档超过128 MiB，未导入。');
  let value: unknown;
  let formatVersion: number | undefined;
  try { value = JSON.parse(raw.replace(/^\uFEFF/, '')); } catch { throw new Error('文件不是有效的 JSON 存档。'); }
  if (value && typeof value === 'object' && 'format' in value) {
    const envelope = keys(value, 'format formatVersion exportedAt workspace');
    if (envelope.format !== FORMAT || ![1, 2, 3].includes(Number(envelope.formatVersion)) || typeof envelope.formatVersion !== 'number') throw new Error('不支持的备份格式或版本。');
    formatVersion = envelope.formatVersion;
    if (typeof envelope.exportedAt !== 'string' || !Number.isFinite(Date.parse(envelope.exportedAt))) throw new Error('备份时间无效。');
    value = envelope.workspace;
  }
  const state = strictWorkspace(value);
  if (formatVersion === 1 && state.tournaments.some(t => t.schemaVersion === 2)) throw new Error('实力配置需要新版备份格式，不能标记为旧版。');
  return state;
}
export function exportBackup(state: Workspace, at = new Date().toISOString()): string {
  const formatVersion = state.schemaVersion === 2 ? 3 : state.tournaments.some(t => t.schemaVersion === 2) ? 2 : 1;
  return JSON.stringify({ format: FORMAT, formatVersion, exportedAt: at, workspace: strictWorkspace(state) }, null, 2);
}
/** Full replacement has different semantics from a match edit; caller must explicitly confirm. */
export function persistImport(storage: StoragePort, expectedRaw: string | null, incoming: string): { state: Workspace; raw: string } {
  assertNoImport(storage);
  assertWriteAllowed(storage, { kind: 'normal' });
  if (storage.getItem(STORAGE_KEY) !== expectedRaw) throw new Error('工作区已变化，请取消并重新选择文件。');
  const previous = decodeWorkspace(expectedRaw);
  const state = parseBackup(incoming);
  state.revision = Math.max(previous.revision, state.revision) + 1;
  const raw = JSON.stringify(state);
  decodeWorkspace(raw);
  // Check again after validation; setItem is one all-or-nothing storage write.
  if (storage.getItem(STORAGE_KEY) !== expectedRaw) throw new Error('工作区已变化，未导入。');
  const stored = encodeWorkspace(raw);
  assertNoImport(storage);
  assertWriteAllowed(storage, { kind: 'normal' });
  try { guardedSet(storage, STORAGE_KEY, stored, { kind: 'normal' }); } catch (error) { throw storageFailure(error); }
  return { state, raw: stored };
}
