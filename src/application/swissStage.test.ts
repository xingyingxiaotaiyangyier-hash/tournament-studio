import { it, expect } from 'vitest';
import { emptyWorkspace } from '../infrastructure/storage';
import { emptyMultiStageWorkspace, protectMulti, decodeMultiStageWorkspace } from '../infrastructure/multiStageStorage';
import { defaultSeriesConfig } from '../core/scorekeeping/config';
import { appendSwissAction, createSwissEvent, replaySwissEvent } from './swissActions';
import { prepareSwissBatch, randomFirstRound } from './swissBatchSimulation';
import { isSwissEventComplete, lockSwissEvent } from './eventLock';
import { swissEventStatus } from './teamLifecycle';
import { swissRecord } from './eventCatalog';
import { swissProjection } from './swissStage';
import { factsFor } from '../circuit/facts';
import { bundle, parseBundle, validate } from '../circuit/data';
import { calculateSwissStandings } from '../core/swiss/standings';
import { preparePlayoffs } from './playoffDraw';
import type { SwissEvent } from '../domain/swissEvent';

const at='2026-12-15T12:00:00.000Z';
function setup(size:8|16, standalone=true) {
  const w=emptyWorkspace();
  w.participants=Array.from({length:size},(_,i)=>({id:'p'+i,name:'参赛队'+i,attributes:{},extensions:{}}));
  const raw=createSwissEvent('cup','地区预选赛',w.participants,'winner',defaultSeriesConfig,at,{normal:1,decisive:3},size,null,[],standalone);
  const rated=appendSwissAction(raw,0,{type:'simulation-configure',at,config:{version:1,mode:'strength',ratings:Object.fromEntries(raw.entries.map(e=>[e.id,1500]))}});
  const draw=appendSwissAction(rated,1,randomFirstRound(rated,11,'r1',at));
  return {w,draw};
}
function workspace(e:SwissEvent) {return {...emptyMultiStageWorkspace(),events:[e],activeEventId:e.id}}
function finish(e:SwissEvent){
  for(let seed=0;seed<25;seed++){
    const next=prepareSwissBatch(e,'swiss',seed,'batch',at).next;
    if(replaySwissEvent(next).event.swiss.status==='completed')return next;
  }
  throw Error('no draw');
}
it.each([8,16] as const)('emits only the %i-team Swiss qualifiers and preserves all scores through archival',size=>{
  const {w,draw}=setup(size);
  const half=prepareSwissBatch(draw,size===8?2:3,1,'half',at).next;
  const partial=replaySwissEvent(half).event.swiss;
  expect(calculateSwissStandings(partial.entries,partial.rounds,partial.rules).some(t=>t.status==='qualified')).toBe(true);
  expect(swissProjection(partial).outputEntryIds).toEqual([]);
  expect(()=>lockSwissEvent(workspace(half),half.id,at)).toThrow();
  const done=finish(draw), view=replaySwissEvent(done);
  expect(isSwissEventComplete(done)).toBe(true);
  expect(swissEventStatus(done).complete).toBe(true);
  expect(swissRecord(done,[])).toMatchObject({status:'已完成',stage:'赛事结束'});
  expect(view.event.playoffs.status).toBe('unconfigured');
  const stage=swissProjection(view.event.swiss);
  expect(stage.outputEntryIds).toHaveLength(size/2);
  expect(new Set(stage.outputEntryIds).size).toBe(size/2);
  expect(stage.qualifiers.every(q=>q.wins===(size===8?2:3))).toBe(true);
  const locked=lockSwissEvent(workspace(done),done.id,at);
  const copy=parseBundle(bundle(w,locked,{version:1,leagues:[],archive:[]},at));
  expect(copy.data.multiStage!.events[0]).toEqual(locked.events[0]);
  const fact=factsFor(w,workspace(done)).get(done.id)!;
  expect(fact.done).toBe(true);
  expect(fact.champ).toBeUndefined();
  expect(fact.results).toHaveLength(size===8?10:33);
  expect(fact.qualifiers!.flatMap(g=>g.teams)).toEqual(stage.qualifiers.map(t=>t.participantId));
  const saved=parseBundle(bundle(w,emptyMultiStageWorkspace(),{version:1,leagues:[],archive:[fact]},at)).book;
  expect(saved.archive[0]).toEqual(fact);
  saved.archive[0]!.qualifiers![0]!.teams.pop();
  expect(()=>validate(saved)).toThrow();
  const undone=appendSwissAction(done,done.actions.length,{type:'simulation-batch-undo',batchId:'batch',at});
  expect(isSwissEventComplete(undone)).toBe(false);
  expect(swissProjection(replaySwissEvent(undone).event.swiss).outputEntryIds).toEqual([]);
});
it('keeps original events on their playoff path and protects the saved format',()=>{
  const old=finish(setup(8,false).draw);
  expect(isSwissEventComplete(old)).toBe(false);
  expect(swissRecord(old,[]).stage).toContain('待配置');
  const done=finish(setup(8).draw);
  expect(()=>protectMulti(workspace(old),workspace({...old,standalone:true}))).toThrow();
  expect(()=>decodeMultiStageWorkspace(JSON.stringify(workspace({...done,standalone:false} as unknown as SwissEvent)))).toThrow();
  expect(()=>prepareSwissBatch(done,'champion',1,'x',at)).toThrow('独立瑞士轮');
  expect(()=>preparePlayoffs(done,replaySwissEvent(done),{format:'single-elimination-4',drawMethod:'random'},1,defaultSeriesConfig,at)).toThrow('独立瑞士轮');
  expect(()=>appendSwissAction(done,done.actions.length,{type:'playoff-simulation',matchId:'M1',mode:'match',at,seed:1})).toThrow('独立瑞士轮');
});
