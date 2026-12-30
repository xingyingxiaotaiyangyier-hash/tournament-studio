import type { MultiStageWorkspace, SwissEvent } from '../domain/swissEvent';
import type { CombinedEvent } from '../composed/model';
import { replaySwissEvent } from '../application/swissActions';
import { assertLockedSwissPreserved } from '../application/eventLock';
import { decodeStoredWorkspace, encodeWorkspace, storageFailure } from './workspaceCodec';
import { assertWriteAllowed, guardedSet, type WritePermit } from './storageGate';
import { validateInternalGroupStages, assertInternalGroupsPreserved } from '../groupStage/storage';
import { validateComposedWorkspace, preserveComposed } from '../composed/storage';

export const MULTISTAGE_KEY = 'tournament-studio.multistage.v1';
export const MAX_SWISS_IMPORT_BYTES = 128 * 1024 * 1024;
export const emptyMultiStageWorkspace = (): MultiStageWorkspace => ({ format: 'tournament-studio-multistage', version: 6, revision: 0, events: [], activeEventId: null });

export function shape(value: unknown, required: string, optional = ''): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('存档对象格式错误');
  const object = value as Record<string, unknown>;
  const keys = required.split(' ').filter(Boolean), allowed = [...keys, ...optional.split(' ').filter(Boolean)];
  if (keys.some(key => !Object.hasOwn(object, key)) || Object.keys(object).some(key => !allowed.includes(key))) throw new Error('存档含缺失或未知字段，版本可能不兼容');
  return object;
}
function list(value: unknown, visit: (value: unknown) => void) {
  if (!Array.isArray(value)) throw new Error('存档列表格式错误');
  value.forEach(visit);
}
function text(value: unknown) { if (typeof value !== 'string') throw new Error('存档文本格式错误'); }
function time(value: unknown) { text(value); if (!Number.isFinite(Date.parse(value as string))) throw new Error('存档时间无效'); }
function pair(value: unknown) {
  if (!Array.isArray(value) || value.length !== 2) throw new Error('对阵格式错误');
  value.forEach(text);
}
function eventShape(value: unknown) {
  const event = shape(value, 'kind version id name entries scoringMode seriesConfig createdAt actions', 'swissBo swissSize regionId regionName lockedAt standalone');
  if (event.swissBo !== undefined) shape(event.swissBo, 'normal decisive');
  text(event.id); text(event.name); time(event.createdAt);
  if (event.regionId !== undefined) text(event.regionId);
  if (event.regionName !== undefined) text(event.regionName);
  if (event.lockedAt !== undefined) time(event.lockedAt);
  list(event.entries, value => {
    const e = shape(value, 'id participantId displayName seed', 'regionId regionName avatarUrl');
    text(e.id); text(e.participantId); text(e.displayName);
    if (e.regionId !== undefined) text(e.regionId);
    if (e.regionName !== undefined) text(e.regionName);
    if (e.avatarUrl !== undefined) text(e.avatarUrl);
  });
  const config = shape(event.seriesConfig, 'defaultBestOf stageBestOf matchBestOf gameRule');
  shape(config.stageBestOf, ''); shape(config.matchBestOf, '');
  shape(config.gameRule, 'id version min max decimalPlaces higherWins');
  list(event.actions, value => {
    if (!value || typeof value !== 'object' || !('type' in value)) throw new Error('操作格式错误');
    if (value.type === 'manual-draw') {
      const a = shape(value, 'type proposal actor reason'); text(a.actor); text(a.reason);
      eventShape({ ...event, actions: [{ type: 'draw', proposal: a.proposal }] });
    } else if (value.type === 'history-change') {
      const a = shape(value, 'type id roundNumber matchId command operation seed'); text(a.id);
      eventShape({ ...event, actions: [{ type: 'series', roundNumber: a.roundNumber, matchId: a.matchId, command: a.command, operation: a.operation }] });
    } else if (value.type === 'history-change-undo') {
      const a = shape(value, 'type id at'); text(a.id); time(a.at);
    } else if (value.type === 'simulation-batch') {
      const a = shape(value, 'type id target actions at'); text(a.id); time(a.at);
      list(a.actions, child => { if (!child || typeof child !== 'object' || !('type' in child) || !['draw', 'simulation', 'playoff-simulation'].includes(String(child.type))) throw new Error('批次不能嵌套或包含用户配置'); });
      eventShape({ ...event, actions: a.actions });
    } else if (value.type === 'simulation-batch-undo') {
      const a = shape(value, 'type batchId at'); text(a.batchId); time(a.at);
    } else if (value.type === 'simulation-configure') {
      const a = shape(value, 'type config at'); time(a.at);
      shape(a.config, 'version mode ratings', 'grades form');
    } else if (value.type === 'draft') {
      const a = shape(value, 'type selections at'); time(a.at); list(a.selections, text);
    } else if (value.type === 'draw') {
      const a = shape(value, 'type proposal');
      const p = shape(a.proposal, 'id roundNumber baseRevision createdAt method pairings', 'algorithm rematchConfirmation');
      text(p.id); time(p.createdAt);
      list(p.pairings, value => { const m = shape(value, 'matchId entryIds'); text(m.matchId); pair(m.entryIds); });
      if (p.algorithm !== undefined) { const algorithm = shape(p.algorithm, 'id version seed'); text(algorithm.id); text(algorithm.version); text(algorithm.seed); }
      if (p.rematchConfirmation !== undefined) {
        const c = shape(p.rematchConfirmation, 'entryPairs reason unavoidableReason confirmedBy confirmedAt');
        list(c.entryPairs, pair); text(c.reason); text(c.unavoidableReason); text(c.confirmedBy); time(c.confirmedAt);
      }
    } else if (value.type === 'playoff-confirm' || value.type === 'playoff-configure') {
      const a = shape(value, value.type === 'playoff-confirm' ? 'type configuration seed seriesConfig at' : 'type seriesConfig at'); time(a.at);
      if (value.type === 'playoff-confirm') shape(a.configuration, 'format drawMethod');
      const c = shape(a.seriesConfig, 'defaultBestOf stageBestOf matchBestOf gameRule');
      shape(c.gameRule, 'id version min max decimalPlaces higherWins');
    } else if (value.type === 'simulation' || value.type === 'playoff-simulation') {
      const a = shape(value, value.type === 'simulation' ? 'type roundNumber matchId mode seed at' : 'type matchId mode seed at');
      time(a.at); text(a.matchId);
    } else if (value.type === 'series' || value.type === 'playoff-series') {
      const a = shape(value, value.type === 'series' ? 'type roundNumber matchId command operation' : 'type matchId command operation'); text(a.matchId);
      const op = shape(a.operation, 'actor reason at', 'origin'); text(op.actor); text(op.reason); time(op.at);
      if (op.origin !== undefined && op.origin !== 'manual') throw new Error('不支持该操作来源');
      if (!a.command || typeof a.command !== 'object' || !('kind' in a.command)) throw new Error('计分操作格式错误');
      const fields: Record<string, string> = {
        'record-winner': 'winnerEntryId expectedMatchRevision', 'select-winner': 'index expectedRevision winnerEntryId',
        record: 'scores', rescore: 'index expectedRevision scores', adjudicate: 'index expectedRevision winnerEntryId', revoke: 'index expectedRevision',
      };
      const kind = String(a.command.kind);
      if (!Object.hasOwn(fields, kind)) throw new Error('未知计分操作');
      const command = shape(a.command, `kind ${fields[kind]}`);
      if ('scores' in command) {
        if (!Array.isArray(command.scores) || command.scores.length !== 2) throw new Error('评分格式错误');
        command.scores.forEach(scores => list(scores, text));
      }
    } else throw new Error('未知操作类型');
  });
}

export function validateMultiStageWorkspace(value: unknown, unchanged?:WeakSet<object>,local=false): MultiStageWorkspace {
  const state = shape(value, 'format version revision events activeEventId', 'groupStages composedEvents activeComposedId');
  if (state.format !== 'tournament-studio-multistage' || ![1, 2, 3, 4, 5, 6, 7, 8].includes(Number(state.version)) || typeof state.version !== 'number' || !Number.isSafeInteger(state.revision) || Number(state.revision) < 0) throw new Error('不支持的多阶段存档版本');
  list(state.events, event=>{if(!unchanged?.has(event as object))eventShape(event)});
  const events = state.events as SwissEvent[];
  if (events.some(e => e.version > Number(state.version))) throw new Error('赛事需要新版工作区格式');
  if (state.version === 1 && events.some(e => e.version !== 1)) throw new Error('新版赛事需要新版工作区格式');
  if (new Set(events.map(e => e.id)).size !== events.length) throw new Error('赛事编号重复');
  if (state.activeEventId !== null && !events.some(e => e.id === state.activeEventId)) throw new Error('当前赛事不存在');
  for(const event of events)if(!unchanged?.has(event))replaySwissEvent(event);
  validateInternalGroupStages(state.groupStages, events, Number(state.version));
  validateComposedWorkspace(value as MultiStageWorkspace,unchanged,local);
  return value as MultiStageWorkspace;
}

export function decodeMultiStageWorkspace(raw: string | null,local=false): MultiStageWorkspace {
  if (raw === null) return emptyMultiStageWorkspace();
  if (new TextEncoder().encode(raw).length > MAX_SWISS_IMPORT_BYTES) throw new Error('瑞士轮存档过大，未读取');
  return validateMultiStageWorkspace(JSON.parse(decodeStoredWorkspace(raw)),undefined,local);
}

export interface MultiStageStoragePort { getItem(key: string): string | null; setItem(key: string, value: string): void }
export function persistMultiStage(storage: MultiStageStoragePort, expectedRaw: string | null, next: MultiStageWorkspace, options: { allowLegacy?: boolean; permit?: WritePermit; reviewedDeletion?: SwissEvent | CombinedEvent } = {}): string {
  const permit = options.permit ?? { kind: 'normal' as const };
  assertWriteAllowed(storage, permit);
  if (next.version < 6 && !options.allowLegacy) throw new Error('旧版多阶段存档需要先执行 V0.9 迁移，普通操作未保存。');
  const raw = encodeWorkspace(JSON.stringify(validateMultiStageWorkspace(next)));
  if (storage.getItem(MULTISTAGE_KEY) !== expectedRaw) throw new Error('另一页面已更新瑞士轮存档，请刷新后重试');
  if (permit.kind !== 'import') {
    const previous = expectedRaw === null ? emptyMultiStageWorkspace() : decodeMultiStageWorkspace(expectedRaw);
    protectMulti(previous,next,options.reviewedDeletion);
  }
  assertWriteAllowed(storage, permit);
  // History replay can take long enough for another window to save.
  if (storage.getItem(MULTISTAGE_KEY) !== expectedRaw) throw new Error('另一页面已更新瑞士轮存档，请刷新后重试');
  try { guardedSet(storage, MULTISTAGE_KEY, raw, permit); } catch (error) { throw storageFailure(error); }
  return raw;
}
export function protectMulti(previous:MultiStageWorkspace,next:MultiStageWorkspace,reviewed?:SwissEvent|CombinedEvent){
  assertLockedSwissPreserved(previous,next,reviewed?.kind==='swiss-event'?reviewed:undefined);
  assertInternalGroupsPreserved(previous,next);
  preserveComposed(previous,next,reviewed?.kind==='swiss-event'?undefined:reviewed);
}
/** One verified removal set, no arbitrary workspace substitutions. */
export function archiveMulti(storage:MultiStageStoragePort,baseline:string|null,reviewed:MultiStageWorkspace,ids:Set<string>){
 if(storage.getItem(MULTISTAGE_KEY)!==baseline)throw Error('赛事已变化，请刷新后重新选择');
 const old=decodeMultiStageWorkspace(baseline);
 if(JSON.stringify(old)!==JSON.stringify(reviewed))throw Error('归档名单已变化');
 const drop=[...old.events,...old.composedEvents??[]].filter(e=>ids.has(e.id));
 if(!drop.length)return;
 if(old.version<6||drop.some(t=>t.lockedAt)||old.groupStages?.some(g=>ids.has(g.parentEventId)))throw Error('已锁定或存在子阶段，不能移除');
 const next:MultiStageWorkspace={...old,revision:old.revision+1,events:old.events.filter(e=>!ids.has(e.id)),
   activeEventId:ids.has(old.activeEventId??'')?null:old.activeEventId,
   ...(old.composedEvents?{composedEvents:old.composedEvents.filter(e=>!ids.has(e.id)),activeComposedId:ids.has(old.activeComposedId??'')?null:old.activeComposedId}:{})};
 const raw=encodeWorkspace(JSON.stringify(validateMultiStageWorkspace(next)));
 guardedSet(storage,MULTISTAGE_KEY,raw);
}
