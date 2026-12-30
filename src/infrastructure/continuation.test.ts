import { composedFixture } from '../composed/testFixtures';
import { insertComposed } from '../composed/storage';
import { prepareWholeEvent } from '../composed/engine';
import { describe, expect, it } from 'vitest';
import { at, act, legacyFixture, swissFixture } from '../test/phase4Fixtures';
import { prepareSimulation } from '../application/simulation';
import { emptyMultiStageWorkspace } from './multiStageStorage';
import { emptyWorkspace } from './storage';
import { continuations } from './continuation';
import { exportUnifiedBackup, mergeUnifiedBackup, parseUnifiedBackup } from './unifiedBackup';

describe('跨设备续赛', () => {
  it('只有赛区发生变化也必须递增版本', () => {
    const local = {legacy:emptyWorkspace(),multiStage:emptyMultiStageWorkspace()};
    const remote = structuredClone(local);
    remote.legacy.regions = [{id:'r1',name:'测试赛区',createdAt:at,updatedAt:at}];
    const merged = mergeUnifiedBackup(local,remote,'reject');
    expect(merged.legacy.revision).toBe(local.legacy.revision+1);
    expect(merged.legacy.regions).toEqual(remote.legacy.regions);
  });
  it('拒绝用字符串、布尔值冒充备份版本号', () => {
    const file = JSON.parse(exportUnifiedBackup(emptyWorkspace(),emptyMultiStageWorkspace()));
    for (const version of [true,'2',[2]]) expect(() => parseUnifiedBackup(JSON.stringify({...file,version}))).toThrow('版本');
  });
  it('保留本地为默认选项，仅接收明确勾选的进度，拒绝分叉、锁定和倒退', () => {
    const legacy = legacyFixture();
    const local = { legacy, multiStage:emptyMultiStageWorkspace() };
    const play = (state: typeof legacy, id: string, draw: number) => {
      const next = structuredClone(state);
      next.tournaments[0] = prepareSimulation(next.tournaments[0]!,id,false,()=>draw,at).next;
      return next;
    };
    const first = play(legacy,'M1',.1);
    const remote = parseUnifiedBackup(exportUnifiedBackup(play(first,'M2',.1),local.multiStage));
    const id = first.tournaments[0]!.id;
    expect(continuations(local,remote).map(t=>t.id)).toEqual([id]);
    expect(mergeUnifiedBackup(local,remote,'keep-local').legacy).toEqual(legacy);
    const updated = mergeUnifiedBackup({...local,legacy:first},remote,'keep-local',[id]);
    expect(updated.legacy.tournaments).toEqual(remote.legacy!.tournaments);
    expect(continuations(updated,local)).toHaveLength(0);
    expect(() => mergeUnifiedBackup({...local,legacy:play(legacy,'M1',.9)},remote,'keep-local',[id])).toThrow('续赛');
    first.tournaments[0]!.lockedAt=at;
    expect(continuations({...local,legacy:first},remote)).toHaveLength(0);
  });
  it('组合赛事保留报名快照并接收后续模拟', () => {
    const {w,e}=composedFixture();
    const next=prepareWholeEvent(e,42,at).next;
    const current={legacy:w,multiStage:insertComposed(emptyMultiStageWorkspace(),e)};
    const incoming=parseUnifiedBackup(exportUnifiedBackup(w,insertComposed(emptyMultiStageWorkspace(),next)));
    expect(continuations(current,incoming)).toHaveLength(1);
    expect(mergeUnifiedBackup(current,incoming,'keep-local',[e.id]).multiStage.composedEvents).toEqual([next]);
  });
  it('统一备份不受旧版单独文件的20 MiB限制，保留非有限数值检查', () => {
    const legacy = emptyWorkspace();
    legacy.participants = [{id:'p',name:'测试',attributes:{},extensions:{note:'x'.repeat(20*1024*1024)}}];
    const raw=exportUnifiedBackup(legacy,emptyMultiStageWorkspace());
    expect(parseUnifiedBackup(raw).legacy!.participants[0]!.extensions.note).toHaveLength(20*1024*1024);
    legacy.participants[0]!.extensions.note=Infinity;
    expect(()=>exportUnifiedBackup(legacy,emptyMultiStageWorkspace())).toThrow('数值');
  });
  it('瑞士轮只接收追加历史', () => {
    const event = swissFixture('grade');
    const local = {legacy:emptyWorkspace(),multiStage:{...emptyMultiStageWorkspace(),version:3 as const,events:[event],activeEventId:event.id}};
    const advance = (seed:number) => act(event,{ type:'simulation',roundNumber:1,matchId:'R1M1',mode:'next',seed,at });
    const remote = parseUnifiedBackup(exportUnifiedBackup(local.legacy,{...local.multiStage,events:[advance(44)]}));
    expect(continuations(local,remote)).toHaveLength(1);
    const updated = mergeUnifiedBackup(local,remote,'keep-local',[event.id]);
    expect(updated.multiStage.events).toEqual(remote.multiStage!.events);
    expect(continuations({...local,multiStage:{...local.multiStage,events:[advance(33)]}},remote)).toHaveLength(0);
  });
});
