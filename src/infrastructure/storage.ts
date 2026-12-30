import type { Workspace, Tournament, MatchResult } from '../domain/models';
import { matchesRebuild } from '../core/engine';
import { integerScoreRule, integerScoreRef } from '../core/scoring';
import { isLargeKnockoutTemplate, validDrawSeed, finalDrawSeed } from '../templates/large-knockout';
import { singleElimination8 } from '../templates/single-elimination-8';
import { modifiedDoubleElimination10 } from '../templates/modified-double-elimination-10';
import { modifiedDoubleElimination10A } from '../templates/modified-double-elimination-10-a';
import { modifiedDoubleElimination8A } from '../templates/modified-double-elimination-8-a';
import { resolveBestOf, validateSeriesConfig } from '../core/scorekeeping/config';
import { seriesDecision, seriesPayload, seriesScoreRef } from '../application/seriesActions';
import { validateGameHistory, gameDecision } from '../core/scorekeeping/adjudication';
import { validateSimulationConfig, validateDraw } from '../core/strength';
import { decodeStoredWorkspace, encodeWorkspace, storageFailure } from './workspaceCodec';
import { migrateWorkspaceV1 } from '../application/regionMigration';
import { assertLockedTournamentsPreserved } from '../application/eventLock';
import { assertWriteAllowed, guardedSet } from './storageGate';

export const STORAGE_KEY = 'tournament-studio.workspace.v1';
export const emptyWorkspace = (): Workspace => ({ schemaVersion: 2, revision: 0, participants: [], registration: Array<string>(8).fill(''), tournaments: [], activeTournamentId: null, regions: [] });

function ensure(condition: unknown, message = '本地存档格式不兼容或已损坏。'): asserts condition {
  if (!condition) throw new Error(message);
}
function record(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function text(value: unknown): value is string { return typeof value === 'string' && value.trim().length > 0; }
function unique(values: unknown[]) { return new Set(values).size === values.length; }

function validateResult(value: unknown, tournament: Tournament): asserts value is MatchResult {
  ensure(record(value));
  ensure(text(value.id) && text(value.matchId) && tournament.matches.some(match => match.id === value.matchId));
  ensure(Array.isArray(value.entryIds) && value.entryIds.length === 2 && unique(value.entryIds) && value.entryIds.every(id => tournament.entries.some(entry => entry.id === id)));
  ensure(record(value.payload));
  ensure(Number.isSafeInteger(value.revision) && Number(value.revision) > 0 && ['manual', 'simulation'].includes(String(value.origin)) && text(value.recordedAt));
  let decision;
  if (tournament.seriesConfig) {
    ensure(JSON.stringify(value.scoring) === JSON.stringify(seriesScoreRef));
    const payload = seriesPayload(value as unknown as MatchResult);
    ensure(payload.bestOf === resolveBestOf(tournament.seriesConfig, tournament.template, value.matchId));
    decision = seriesDecision(value.matchId, value.entryIds as [string, string], payload);
    for (const game of payload.games) {
      ensure((game.input.mode === 'winner') === (tournament.scoringMode === 'winner'), '小局模式与赛事模式不一致。');
      if (game.input.mode !== 'winner') ensure(JSON.stringify(game.input.rule) === JSON.stringify(tournament.seriesConfig.gameRule));
      validateGameHistory(game);
    }
  } else {
    ensure(JSON.stringify(value.scoring) === JSON.stringify(integerScoreRef));
    decision = integerScoreRule.evaluate(value.entryIds as [string, string], value.payload as MatchResult['payload'], {});
  }
  ensure(JSON.stringify(decision) === JSON.stringify(value.decision));
}

/** All reads are validated. Corrupt data is preserved, never replaced by an empty save. */
const migratedInMemory=new WeakSet<Workspace>();
export function needsExplicitMigration(state:Workspace){return migratedInMemory.has(state)}
export function decodeWorkspace(raw: string | null): Workspace {
  if (raw === null) return emptyWorkspace();
  const parsed: unknown = JSON.parse(decodeStoredWorkspace(raw));
  ensure(record(parsed), '工作区存档格式无效。');
  // V0.8 schema 1 is accepted and migrated in memory only. Callers must not
  // persist it until the explicit migration transaction has run.
  const migrated = parsed.schemaVersion === 1 ? migrateWorkspaceV1(parsed) : parsed;
  const state=validateWorkspaceState(migrated as unknown as Workspace);
  if(parsed.schemaVersion===1)migratedInMemory.add(state);
  return state;
}

export function validateWorkspaceState(value:Workspace,unchanged?:WeakSet<object>){
  const data = value as unknown as Record<string, unknown>;
  ensure(record(data) && data.schemaVersion === 2 && Number.isSafeInteger(data.revision) && Number(data.revision) >= 0);
  ensure(Array.isArray(data.participants) && Array.isArray(data.registration) && Array.isArray(data.tournaments));
  ensure(data.participants.every(person => record(person) && text(person.id) && text(person.name) && person.name.length <= 60
    && (person.regionId === undefined || text(person.regionId))
    && record(person.attributes) && Object.values(person.attributes).every(value => typeof value === 'number' && Number.isFinite(value)) && record(person.extensions)));
  ensure(unique(data.participants.map(person => person.id)));
  const participants = data.participants;
  ensure([8, 10].includes(data.registration.length) && data.registration.every(id => typeof id === 'string' && (!id || participants.some(person => person.id === id))));
  ensure(unique(data.registration.filter(Boolean)));
  const state = data as unknown as Workspace;
  ensure(unique(state.tournaments.map(tournament => tournament.id)));
  ensure(Array.isArray(state.regions), '赛区列表格式无效。');
  const regions = state.regions as unknown as Record<string, unknown>[];
  ensure(regions.every(region => record(region) && text(region.id) && text(region.name) && region.name.length <= 40
    && (region.archivedAt === undefined || (text(region.archivedAt) && Number.isFinite(Date.parse(region.archivedAt))))
    && (region.legacyEventId === undefined || text(region.legacyEventId))
    && text(region.createdAt) && Number.isFinite(Date.parse(region.createdAt))
    && text(region.updatedAt) && Number.isFinite(Date.parse(region.updatedAt))), '赛区数据无效。');
  ensure(unique(regions.map(region => region.id)), '赛区编号重复。');
  const regionIds = new Set(regions.map(region => String(region.id)));
  ensure(participants.every(person => person.regionId === undefined || regionIds.has(person.regionId)), '战队引用了不存在的赛区。');
  for (const tournament of state.tournaments) {
    if(unchanged?.has(tournament)){
      ensure(tournament.regionId === undefined || regionIds.has(tournament.regionId), '赛事引用了不存在的赛区。');
      ensure(tournament.entries.every(e=>e.regionId===undefined||regionIds.has(e.regionId)), '参赛条目引用了不存在的赛区。');
      continue;
    }
    ensure(record(tournament) && [1, 2].includes(tournament.schemaVersion) && text(tournament.id) && text(tournament.name) && tournament.name.length <= 80);
    ensure(text(tournament.createdAt) && text(tournament.updatedAt));
    ensure(tournament.drawSeed === undefined || validDrawSeed(tournament.drawSeed), '赛事抽签种子无效');
    ensure(tournament.finalDrawSeed === undefined || (validDrawSeed(tournament.drawSeed) && tournament.finalDrawSeed === finalDrawSeed(tournament.drawSeed)), '八强抽签种子与赛事种子不一致');
    ensure([singleElimination8, modifiedDoubleElimination8A, modifiedDoubleElimination10A, modifiedDoubleElimination10('A'), modifiedDoubleElimination10('B')].some(template => JSON.stringify(tournament.template) === JSON.stringify(template)) || isLargeKnockoutTemplate(tournament.template, tournament.finalDrawSeed));
    const entrantCount = tournament.template.entrantCount;
    ensure(JSON.stringify(tournament.scoring) === JSON.stringify(integerScoreRef));
    ensure(tournament.scoringMode === undefined || tournament.scoringMode === 'score' || tournament.scoringMode === 'winner');
    ensure(tournament.scoringMode !== 'winner' || tournament.seriesConfig !== undefined);
    if (tournament.seriesConfig !== undefined) {
      ensure(record(tournament.seriesConfig));
      validateSeriesConfig(tournament.seriesConfig, tournament.template);
    }
    ensure(Array.isArray(tournament.entries) && tournament.entries.length === entrantCount);
    ensure(tournament.entries.every(entry => record(entry) && text(entry.id) && text(entry.participantId) && text(entry.displayName) && Number.isInteger(entry.seed)
      && (entry.regionId === undefined || text(entry.regionId))
      && (entry.regionName === undefined || text(entry.regionName))
      && (entry.avatarUrl === undefined || text(entry.avatarUrl))));
    ensure(unique(tournament.entries.map(entry => entry.id)) && unique(tournament.entries.map(entry => entry.participantId)));
    ensure(tournament.regionId === undefined || text(tournament.regionId), '赛事赛区编号无效。');
    ensure(tournament.regionId === undefined || regionIds.has(tournament.regionId), '赛事引用了不存在的赛区。');
    ensure(tournament.regionName === undefined || text(tournament.regionName), '赛事赛区名称无效。');
    ensure(tournament.lockedAt === undefined || (text(tournament.lockedAt) && Number.isFinite(Date.parse(tournament.lockedAt))), '赛事锁定时间无效。');
    ensure(tournament.entries.every(entry => entry.regionId === undefined || regionIds.has(entry.regionId)), '参赛条目引用了不存在的赛区。');
    ensure(tournament.entries.map(entry => entry.seed).sort((a, b) => a - b).every((seed, index) => seed === index + 1));
    if (tournament.schemaVersion === 2) {
      ensure(tournament.simulationConfig && Array.isArray(tournament.strengthHistory) && tournament.strengthHistory.length > 0);
      const ids = tournament.entries.map(e => e.id);
      validateSimulationConfig(tournament.simulationConfig, ids);
      for (const [i, change] of tournament.strengthHistory.entries()) {
        ensure(record(change) && Object.keys(change).every(key => ['at', 'before', 'after'].includes(key)) && text(change.at) && Number.isFinite(Date.parse(change.at)));
        validateSimulationConfig(change.before, ids); validateSimulationConfig(change.after, ids);
        if (i > 0) ensure(JSON.stringify(change.before) === JSON.stringify(tournament.strengthHistory[i - 1]!.after));
      }
      ensure(JSON.stringify(tournament.strengthHistory.at(-1)!.after) === JSON.stringify(tournament.simulationConfig));
    } else ensure(tournament.simulationConfig === undefined && tournament.strengthHistory === undefined);
    ensure(Array.isArray(tournament.matches) && tournament.matches.length === tournament.template.matches.length && unique(tournament.matches.map(match => match.id)));
    for (const match of tournament.matches) {
      ensure(record(match) && Array.isArray(match.games) && match.games.length === 0);
      ensure(match.result === null || record(match.result));
      if (match.result) validateResult(match.result, tournament);
    }
    ensure(Array.isArray(tournament.history));
    for (const revision of tournament.history) {
      ensure(record(revision) && text(revision.recordedAt) && text(revision.matchId) && Array.isArray(revision.clearedResults));
      validateResult(revision.replacement, tournament);
      ensure(revision.replacement.matchId === revision.matchId);
      if (revision.previous !== null) validateResult(revision.previous, tournament);
      for (const result of revision.clearedResults) validateResult(result, tournament);
    }
    ensure(matchesRebuild(tournament), '存档的比分与晋级状态不一致，已阻止覆盖，请保留原存档以便修复。');
    if (tournament.simulation !== undefined) {
      const simulation = tournament.simulation;
      ensure(record(simulation) && Array.isArray(simulation.history) && simulation.history.length > 0);
      ensure(unique(simulation.history.map(item => item.id)));
      for (const item of simulation.history) {
        ensure(record(item) && text(item.id) && ['simulate', 'resimulate', 'undo'].includes(item.kind) && text(item.at) && Number.isFinite(Date.parse(item.at)));
        ensure(item.scope === 'all' || tournament.matches.some(match => match.id === item.scope));
        ensure(Array.isArray(item.affectedMatchIds) && unique(item.affectedMatchIds) && item.affectedMatchIds.every(id => tournament.matches.some(match => match.id === id)));
        ensure(Array.isArray(item.archivedResults));
        for (const result of item.archivedResults) validateResult(result, tournament);
        if (item.draws !== undefined) {
          ensure(tournament.schemaVersion === 2 && Array.isArray(item.draws));
          ensure(unique(item.draws.map(draw => `${draw.resultId}:${draw.gameIndex}`)));
          const records = [...tournament.matches.flatMap(m => m.result ? [m.result] : []),
            ...tournament.history.flatMap(h => [h.replacement, ...(h.previous ? [h.previous] : []), ...h.clearedResults]),
            ...simulation.history.flatMap(h => h.archivedResults)];
          for (const draw of item.draws) {
            validateDraw(draw, tournament);
            // Undo deliberately removes live result revisions; the undo operation archives them.
            // Search historical revisions too: a later manual correction must not rewrite old draws.
            ensure(records.some(result => {
              if (result.matchId !== draw.matchId || JSON.stringify(result.entryIds) !== JSON.stringify(draw.entryIds)) return false;
              const game = tournament.seriesConfig ? seriesPayload(result).games[draw.gameIndex - 1] : undefined;
              if (tournament.seriesConfig ? !game || game.input.id !== draw.gameId : result.id !== draw.resultId || draw.gameIndex !== 1) return false;
              const decision = game ? gameDecision(game) : result.decision;
              return decision.status === 'decided' && decision.winnerEntryId === draw.winnerEntryId;
            }));
          }
        }
      }
      if (simulation.undo !== undefined) {
        ensure(record(simulation.undo) && text(simulation.undo.before) && text(simulation.undo.after));
        ensure(simulation.history.at(-1)?.id === simulation.undo.operationId && simulation.history.at(-1)?.kind !== 'undo');
        const {simulation:_audit,...active}=tournament;
        const current=JSON.stringify(active);
        for (const rawSnapshot of [simulation.undo.before, simulation.undo.after]) {
          // Byte-identical to the validated state above, with no nested history.
          if(rawSnapshot===current)continue;
          const snapshot = JSON.parse(rawSnapshot) as Tournament;
          // Snapshots cannot nest transactions. Validate through the same save decoder.
          ensure(record(snapshot) && !('simulation' in snapshot) && snapshot.id === tournament.id);
          ensure(JSON.stringify(snapshot.template) === JSON.stringify(tournament.template) && JSON.stringify(snapshot.entries) === JSON.stringify(tournament.entries));
          ensure((snapshot.scoringMode ?? 'score') === (tournament.scoringMode ?? 'score'));
          validateWorkspaceState({ ...state, tournaments: [snapshot], activeTournamentId: snapshot.id });
        }
      }
    }
  }
  ensure(state.activeTournamentId === null || state.tournaments.some(tournament => tournament.id === state.activeTournamentId));
  return state;
}

export interface StoragePort { getItem(key: string): string | null; setItem(key: string, value: string): void }

export function persistWorkspace(storage: StoragePort, expectedRaw: string | null, state: Workspace): string {
  assertWriteAllowed(storage);
  if (storage.getItem(STORAGE_KEY) !== expectedRaw) throw new Error('另一页面已经更新了存档。请刷新后重新操作，当前操作未保存。');
  if (expectedRaw !== null) {
    let previousVersion: unknown;
    try { previousVersion = (JSON.parse(decodeStoredWorkspace(expectedRaw)) as { schemaVersion?: unknown }).schemaVersion; } catch { previousVersion = undefined; }
    if (previousVersion === 1) throw new Error('旧版工作区需要先执行 V0.9 迁移，普通操作未保存。');
  }
  const raw = JSON.stringify(state);
  decodeWorkspace(raw);
  if (expectedRaw !== null) {
    const previous = decodeWorkspace(expectedRaw);
    protectLegacy(previous,state);
  }
  const stored = encodeWorkspace(raw);
  assertWriteAllowed(storage);
  try { guardedSet(storage, STORAGE_KEY, stored); } catch (error) { throw storageFailure(error); }
  return stored;
}

export function protectLegacy(previous:Workspace,state:Workspace){
    assertLockedTournamentsPreserved(previous, state);
    const byId=new Map(state.tournaments.map(t=>[t.id,t]));
    for (const old of previous.tournaments) {
      const next = byId.get(old.id);
      if (next && (old.scoringMode ?? 'score') !== (next.scoringMode ?? 'score')) throw new Error('赛事创建后不能切换计分模式。');
    }
}
