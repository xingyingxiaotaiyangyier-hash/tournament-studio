import {reviewChange} from '../ecosystem/storage';
import {LiveWorkspace} from '../infrastructure/liveWorkspace';
import { coreReader } from '../infrastructure/coreDatabase';
import { withBrowserWrite } from '../infrastructure/browserWrite';
import { useEffect, useRef, useState } from 'react';
import type { MultiStageWorkspace, SwissEvent } from '../domain/swissEvent';
import { decodeMultiStageWorkspace, emptyMultiStageWorkspace, MULTISTAGE_KEY, persistMultiStage, protectMulti, validateMultiStageWorkspace } from '../infrastructure/multiStageStorage';
import { assertNoImport, IMPORT_JOURNAL_KEY } from '../infrastructure/unifiedTransaction';
import { MIGRATION_JOURNAL_KEY, TEAM_DELETION_JOURNAL_KEY, migrationPending } from '../infrastructure/storageGate';
import type { CombinedEvent } from '../composed/model';

export function deriveMultiStageVersion(previousVersion: MultiStageWorkspace['version'], candidate: MultiStageWorkspace): MultiStageWorkspace['version'] {
  let version = candidate.version;
  if (candidate.events.some(e => e.version === 2)) version = 2;
  if (candidate.events.some(e => e.version === 3) || previousVersion === 3) version = 3;
  if (candidate.events.some(e => e.version === 4) || previousVersion === 4) version = 4;
  if (candidate.events.some(e => e.version === 5) || previousVersion === 5) version = 5;
  // Event versions are a lower-level schema; a migrated v6 workspace may still
  // contain v5 events. Never let an ordinary update lower the workspace version.
  return Math.max(version, candidate.version, previousVersion, candidate.groupStages !== undefined ? 7 : 1, candidate.composedEvents !== undefined ? 8 : 1) as MultiStageWorkspace['version'];
}

const live=new LiveWorkspace(MULTISTAGE_KEY,raw=>decodeMultiStageWorkspace(raw,true));
function load() {
  let raw: string | null = null;
  try {
    if (coreReader.getItem(TEAM_DELETION_JOURNAL_KEY) !== null) throw new Error('战队删除事务尚未结束，请刷新后重试。');
    assertNoImport(coreReader); raw = coreReader.getItem(MULTISTAGE_KEY);
    const state = live.read(raw);
    const pending = migrationPending(coreReader);
    return { state, raw, blocked: false, needsMigration: state.version < 6, migrationPending: pending, error: pending ? '存在未完成或进行中的 V0.9 迁移，已暂停写入。' : '' };
  } catch (error) {
    return { state: emptyMultiStageWorkspace(), raw, blocked: true, needsMigration: false, migrationPending: false, error: `瑞士轮存档读取失败，已停止写入并保留原数据：${error instanceof Error ? error.message : '存储不可用'}` };
  }
}

export function useMultiStageWorkspace() {
  const [snapshot, setSnapshot] = useState(load);
  const current = useRef(snapshot);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [unsaved, setUnsaved] = useState<MultiStageWorkspace | null>(null);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key !== MULTISTAGE_KEY && event.key !== IMPORT_JOURNAL_KEY && event.key !== MIGRATION_JOURNAL_KEY && event.key !== TEAM_DELETION_JOURNAL_KEY && event.key !== null) return;
      const fresh = load(); current.current = fresh; setSnapshot(fresh); setError('瑞士轮存档已在其他页面变化，请重新核对输入与预览。'); setMessage('');
    };
    window.addEventListener('storage', sync); return () => window.removeEventListener('storage', sync);
  }, []);
  async function update(action: (state: MultiStageWorkspace) => MultiStageWorkspace, success: string, expectedRaw?: string | null, reviewedDeletion?: SwissEvent | CombinedEvent): Promise<boolean> {
    let candidate: MultiStageWorkspace | null = null;
    try {
      const previous = current.current;
      if (previous.blocked) throw new Error(previous.error);
      if (previous.needsMigration) throw new Error('旧版多阶段存档需要先执行 V0.9 迁移，普通操作未保存。');
      if (previous.migrationPending || migrationPending(coreReader)) throw new Error('存在未完成或进行中的 V0.9 迁移，普通操作未保存。');
      if (expectedRaw !== undefined && expectedRaw !== previous.raw) throw new Error('存档已变化，请重新预览');
      const changed=action(previous.state);
      reviewChange(previous.state,changed);
      candidate = { ...changed, revision: previous.state.revision + 1 };
      candidate.version = deriveMultiStageVersion(previous.state.version, candidate);
      if(candidate.version<6)throw Error('旧版多阶段存档需要先执行 V0.9 迁移。');
      const saved=await withBrowserWrite(port=>live.save(port,previous.raw,candidate!,validateMultiStageWorkspace,
        (prev,next)=>protectMulti(prev,next,reviewedDeletion)));
      live.accept(saved);
      const fresh = { state:saved.state, raw:saved.raw, blocked: false, needsMigration: candidate.version < 6, migrationPending: false, error: '' };
      current.current = fresh; setSnapshot(fresh); setUnsaved(null); setError(''); setMessage(success); return true;
    } catch (failure) {
      if (candidate) setUnsaved(candidate);
      setMessage(''); setError(`操作未保存：${failure instanceof Error ? failure.message : '存储不可用'}`); return false;
    }
  }
  async function importBackup(state: MultiStageWorkspace, expectedRaw: string | null): Promise<boolean> {
    try {
      const previous = current.current;
      if (previous.blocked || previous.migrationPending || previous.raw !== expectedRaw) throw new Error('当前存档不可写或已变化，请重新核对。');
      const candidate = { ...state, version: state.version };
      const raw = await withBrowserWrite(port => persistMultiStage(port, expectedRaw, candidate, { allowLegacy: true, permit: { kind: 'import' } }));
      const fresh = { state: candidate, raw, blocked: false, needsMigration: candidate.version < 6, migrationPending: false, error: '' };
      current.current = fresh; setSnapshot(fresh); setUnsaved(null); setError(''); setMessage('瑞士轮存档已导入。'); return true;
    } catch (failure) {
      setMessage(''); setError(`导入未保存：${failure instanceof Error ? failure.message : '存储不可用'}`); return false;
    }
  }
  return { state: snapshot.state, blocked: snapshot.blocked, needsMigration: snapshot.needsMigration, migrationPending: snapshot.migrationPending,
    error: error || snapshot.error, message, unsaved, update, importBackup,
    reload: () => { const fresh = load(); current.current = fresh; setSnapshot(fresh); setUnsaved(null); setError(''); setMessage(''); },
    rawSnapshot: () => current.current.raw,
    reportError: (text: string) => { setError(text); setMessage(''); } };
}
export type MultiStageController = ReturnType<typeof useMultiStageWorkspace>;

import {extendsRoster} from '../flow/engine'
export function stageFlow(port:import('../infrastructure/storageGate').WriteStorage,raw:string|null,m:MultiStageWorkspace,flow:import('../flow/plan').FlowEvent){
 if(live.read(raw)!==m||m.version<6)throw Error('工作区已更新，请刷新后重试。')
 const old=m.composedEvents??[],exists=old.find(e=>e.id===flow.id)
 if(exists&&!(exists.kind==='flow-event'&&extendsRoster(exists,flow))&&(exists.kind!=='flow-event'||exists.lockedAt||flow.actions.length!==exists.actions.length+1||JSON.stringify({...flow,actions:flow.actions.slice(0,-1)})!==JSON.stringify(exists)))throw Error('赛事进度已变化')
 const next={...m,version:8 as const,revision:m.revision+1,composedEvents:exists?old.map(e=>e.id===flow.id?flow:e):[...old,flow],activeComposedId:flow.id}
 const saved=live.save(port,raw,next,validateMultiStageWorkspace,protectMulti)
 return ()=>live.accept(saved)
}

export function stageMultiRemoval(port:import('../infrastructure/storageGate').WriteStorage,raw:string|null,m:MultiStageWorkspace,ids:ReadonlySet<string>){
 const drop=[...m.events,...m.composedEvents??[]].filter(e=>ids.has(e.id));
 if(!drop.length)return;
 if(live.read(raw)!==m||m.version<6||drop.some(e=>e.lockedAt)||m.groupStages?.some(g=>ids.has(g.parentEventId)))
   throw Error('赛事已变化、锁定或仍有关联阶段，请重新选择。');
 const kept={...m,events:m.events.filter(e=>!ids.has(e.id)),activeEventId:ids.has(m.activeEventId??'')?null:m.activeEventId,
   ...(m.composedEvents?{composedEvents:m.composedEvents.filter(e=>!ids.has(e.id)),activeComposedId:ids.has(m.activeComposedId??'')?null:m.activeComposedId}:{})};
 // All survivors must be the original shared objects. Avoid replaying unrelated events.
 const saved=live.save(port,raw,{...kept,revision:m.revision+1},validateMultiStageWorkspace,(_old,next)=>{
   for(const key of ['events','composedEvents','groupStages'] as const){
     const before=kept[key]??[],after=next[key]??[];
     if(before.length!==after.length||before.some((v,i)=>v!==after[i]))throw Error('其他赛事发生变化。');
   }
 });
 return ()=>live.accept(saved);
}
