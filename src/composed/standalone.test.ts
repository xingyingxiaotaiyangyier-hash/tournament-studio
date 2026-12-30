import {expect,it} from 'vitest';
import {at, composedFixture} from './testFixtures';
import {groupDraw} from './groupDraw';
import {createComposed} from './registration';
import {appendComposed,prepareWholeEvent,replayComposed} from './engine';
import {composedSummary} from './summary';
import {composedStages} from './stages';
import {qualification} from './qualification';
import {insertComposed} from './storage';
import {emptyMultiStageWorkspace} from '../infrastructure/multiStageStorage';
import {factsFor,applyMulti} from '../circuit/facts';
import {bundle,parseBundle} from '../circuit/data';
import {eventCatalog} from '../application/eventCatalog';
import {activeEventCount,assertParticipantRegionChangeAllowed} from '../application/teamLifecycle';

function fixture(size=7,count=2,top=2) {
  const {w}=composedFixture();
  const groups=groupDraw(w.participants.slice(0,size).map(p=>p.id),count,52);
  const e=createComposed(w,{id:'standalone',name:'春季赛',at,groups,regionSeeds:{},standalone:true,
    playoffs:null,scoring:{mode:'bo',bestOf:1},rules:{points:null,boRanking:'wins',perGroup:Object.fromEntries(groups.map(g=>[g.id,top]))}});
  return {e,w};
}
it('balances draws and preserves explicit assignments',()=>{
  const ids=['a','b','c','d','e','f','g'];
  const groups=groupDraw(ids,3,100);
  expect(groupDraw(ids,3,100)).toEqual(groups);
  expect(groupDraw(ids,3,101)).not.toEqual(groups);
  expect(groups.map(g=>g.participantIds.length)).toEqual([3,2,2]);
  expect(groups.flatMap(g=>g.participantIds).sort()).toEqual(ids);
  expect(groupDraw(ids,2,1,{a:1,b:1,c:0,d:0,e:0,f:0,g:0})[1]!.participantIds).toEqual(['a','b']);
  expect(()=>groupDraw(['a','a'],2,3)).toThrow();
});
it('ends at the qualifying positions even with odd group sizes, survives lock and backup, and can undo',()=>{
  const {e,w}=fixture();
  const result=prepareWholeEvent(e,123,at).next;
  const {done,winner,view,completed,total}=composedSummary(result);
  expect(done).toBe(true);expect(winner).toBeUndefined();expect(view.tournament).toBeNull();
  expect(completed).toBe(total);expect(total).toBeGreaterThanOrEqual(9);
  expect(composedStages(view).every(s=>s.kind==='round-robin')).toBe(true);
  expect(qualification(view).rows.filter(r=>r.qualifies).map(r=>r.rank)).toEqual([1,2,1,2]);
  const m=insertComposed(emptyMultiStageWorkspace(),{...result,lockedAt:at});
  expect(eventCatalog(w,m).at(-1)).toMatchObject({status:'已完成',format:'独立小组赛'});
  const book={version:1 as const,leagues:[],archive:[]};
  const copy=parseBundle(bundle(w,m,book,at));
  expect(copy.data.multiStage!.composedEvents![0]).toEqual(m.composedEvents![0]);
  const undone=appendComposed(result,1,{type:'undo',at,target:0,reason:'重赛'});
  expect(composedSummary(undone).done).toBe(false);
  expect(composedSummary(prepareWholeEvent(undone,123,at).next).done).toBe(true);
});
it('allows transfers after standalone completion, including locked events, until results are undone',()=>{
  const {e,w}=fixture();
  const id=e.group.entries[0]!.participantId;
  const finished=prepareWholeEvent(e,123,at).next;
  for(const event of [finished,{...finished,lockedAt:at}]){
    const m=insertComposed(emptyMultiStageWorkspace(),event);
    expect(activeEventCount(w,m)).toBe(0);
    expect(()=>assertParticipantRegionChangeAllowed(w,m,id)).not.toThrow();
  }
  const undone=appendComposed(finished,1,{type:'undo',at,target:0,reason:'重赛'});
  const m=insertComposed(emptyMultiStageWorkspace(),undone);
  expect(activeEventCount(w,m)).toBe(1);
  expect(()=>assertParticipantRegionChangeAllowed(w,m,id)).toThrow('春季赛');
  const {standalone: _standalone,...combo}=finished;
  expect(()=>assertParticipantRegionChangeAllowed(w,insertComposed(emptyMultiStageWorkspace(),combo),id)).toThrow('春季赛');
});
it('settles three-way ties through replayable matches, leaving irrelevant ties alone',()=>{
  const {e,w}=fixture(3,1,1);
  let tie=false;
  for(let seed=0;seed<40;seed++){
    const {next}=prepareWholeEvent(e,seed,at);
    const view=replayComposed(next);
    if(!view.tiebreaks.length)continue;
    tie=true;
    const batch=next.actions[0]!;
    if(batch.type!=='batch')throw Error();
    const pending=appendComposed(e,0,{...batch,steps:batch.steps.slice(0,3)});
    expect(composedSummary(pending).done).toBe(false);
    const m=insertComposed(emptyMultiStageWorkspace(),pending);
    expect(()=>assertParticipantRegionChangeAllowed(w,m,e.group.entries[0]!.participantId)).toThrow('春季赛');
    expect(qualification(replayComposed(pending)).pending).toHaveLength(1);
    expect(composedSummary(next).done).toBe(true);
    expect(qualification(view).rows.filter(r=>r.qualifies)).toHaveLength(1);
    break;
  }
  expect(tie).toBe(true);
});
it('counts series results and round-trips a lightweight archive without inventing a champion',()=>{
  const {e,w}=fixture(6,2,1);
  const m=insertComposed(emptyMultiStageWorkspace(),e);
  const fact=factsFor(w,m).get(e.id)!;
  const updated=applyMulti(m,fact,{...e.group.simulationConfig,mode:'strength',ratings:Object.fromEntries(fact.teams.map(t=>[t.entry,1600]))},at);
  const result=prepareWholeEvent(updated.composedEvents!.find(item=>item.kind==='composed-event')!,17,at).next;
  const finished=factsFor(w,insertComposed(emptyMultiStageWorkspace(),result)).get(e.id)!;
  expect(finished.done).toBe(true);expect(finished.champ).toBeUndefined();
  expect(finished.qualifiers?.map(g=>g.teams.length)).toEqual([1,1]);
  expect(finished.teams.every(t=>t.r===1600)).toBe(true);
  const copy=parseBundle(bundle(w,emptyMultiStageWorkspace(),{version:1,leagues:[],archive:[finished]},at));
  expect(copy.book.archive[0]).toEqual(finished);
});
it('protects unfinished groups, legacy unconfigured events and playoff restrictions',()=>{
  const {e}=fixture();
  expect(()=>fixture(5,2,3)).toThrow();
  expect(()=>insertComposed(emptyMultiStageWorkspace(),{...e,lockedAt:at})).toThrow('未完成');
  expect(()=>appendComposed(e,0,{type:'playoff-start',at,seed:1})).toThrow('淘汰赛');
  expect(()=>appendComposed(e,0,{type:'rules',rules:e.rules,playoffs:composedFixture().e.playoffs,at})).toThrow();
  const {standalone,...legacy}=e;
  expect(standalone).toBe(true);
  expect(()=>prepareWholeEvent(legacy,123,at)).toThrow('八强');
});
