import {expect,it} from 'vitest';
import {LiveWorkspace,checkLiveSize,staged} from './liveWorkspace';
import {expandRecords,splitRecords} from './partitions';
import {STORAGE_KEY,decodeWorkspace,validateWorkspaceState,protectLegacy} from './storage';
import {MULTISTAGE_KEY,decodeMultiStageWorkspace,emptyMultiStageWorkspace,protectMulti,validateMultiStageWorkspace} from './multiStageStorage';
import {act,at,legacyFixture,swissFixture} from '../test/phase4Fixtures';
import {prepareSimulation,simulateStageMatch} from '../application/simulation';
import {defaultSeriesConfig} from '../core/scorekeeping/config';
import {createRegisteredTournament} from '../application/actions';
import {composedFixture} from '../composed/testFixtures';
import {insertComposed} from '../composed/storage';
import {prepareWholeEvent} from '../composed/engine';

function storage(key:string,initial:string){
  const data=new Map([[key,initial]]);
  return {getItem:(id:string)=>data.get(id)??null,setItem:(id:string,value:string)=>{data.set(id,value)}};
}
function setup(){
  const key=STORAGE_KEY;
  const w=createRegisteredTournament(legacyFixture(),'cup2','南部赛',at,defaultSeriesConfig);
  const raw=JSON.stringify(w);
  const live=new LiveWorkspace(key,decodeWorkspace);
  const port=storage(key,raw);
  const previous=live.read(raw);
  return {key,raw,port,live,previous};
}
it('writes only metadata when switching, then exactly one changed record, preserving UTF-8 sizes and undo',()=>{
  const {key,raw,port,live,previous}=setup();
  const initial=splitRecords(key,raw);
  const first=live.save(port,raw,{...previous,activeTournamentId:'old-event',revision:1},validateWorkspaceState,protectLegacy);
  expect(staged(port,key)!.changed.size).toBe(0);
  live.accept(first);
  expect(Object.isFrozen(first.state.tournaments[0]!.entries[0])).toBe(true);
  expect(first.raw).toBe(JSON.stringify(first.state));
  const next=prepareSimulation(first.state.tournaments[0]!,'all',false,()=>.2,at).next;
  const second=live.save(port,first.raw,{...first.state,tournaments:[next,first.state.tournaments[1]!],revision:2},validateWorkspaceState,protectLegacy);
  live.accept(second);
  const delta=staged(port,key)!;
  expect(delta.changed.size).toBe(1);
  for(const [id,line] of delta.changed)initial.set(id,line!);
  expect(expandRecords(key,delta.index,initial)).toBe(second.raw);
  expect(second.bytes).toBe(new TextEncoder().encode(second.raw).length);
  expect(decodeWorkspace(second.raw)).toEqual(second.state);
  const third=live.save(port,second.raw,{...second.state,tournaments:[second.state.tournaments[0]!] },validateWorkspaceState,protectLegacy);
  expect([...staged(port,key)!.changed.values()]).toEqual([null]);
  expect(decodeWorkspace(third.raw).tournaments).toHaveLength(1);
});
it('does not let stale, corrupted or invalidated linked data into the incremental path',()=>{
  const {raw,port,live,previous,key}=setup();
  const bad=structuredClone(previous);
  bad.tournaments[0]!.matches[0]!.status='completed';
  expect(()=>live.save(port,raw,bad,validateWorkspaceState,protectLegacy)).toThrow();
  expect(()=>live.save(port,raw+' ',previous,validateWorkspaceState,protectLegacy)).toThrow();
  expect(()=>live.save(port,raw,{...previous,activeTournamentId:'missing'},validateWorkspaceState,protectLegacy)).toThrow();
  expect(port.getItem(key)).toBe(raw);
  const w=structuredClone(previous);
  w.regions=[{id:'cn',name:'中国',createdAt:at,updatedAt:at}];w.tournaments[0]!.regionId='cn';
  const text=JSON.stringify(w),local=storage(key,text),current=live.read(text);
  expect(()=>live.save(local,text,{...current,regions:[]},validateWorkspaceState,protectLegacy)).toThrow('赛区');
  expect(()=>checkLiveSize(128*1024*1024+1)).toThrow('128 MiB');
});
it('keeps locked records immutable across partial writes',()=>{
  const {live,previous,key}=setup();
  const done=prepareSimulation(previous.tournaments[0]!,'all',false,()=>.4,at).next;
  const raw=JSON.stringify({...previous,tournaments:[{...done,lockedAt:at}],activeTournamentId:done.id});
  const port=storage(key,raw),state=live.read(raw);
  expect(()=>live.save(port,raw,{...state,tournaments:[],activeTournamentId:null},validateWorkspaceState,protectLegacy)).toThrow('锁定');
  expect(port.getItem(key)).toBe(raw);
});
it('handles Swiss and composed actions, checks reviewed deletions and restores from the same database layout',()=>{
  const key=MULTISTAGE_KEY,live=new LiveWorkspace(key,decodeMultiStageWorkspace);
  const w=insertComposed(emptyMultiStageWorkspace(),composedFixture().e);
  w.events=[swissFixture()];const raw=JSON.stringify(w),port=storage(key,raw);
  const first=live.read(raw);
  const e=act(first.events[0]!,{type:'simulation',roundNumber:1,matchId:'R1M1',mode:'match',seed:39,at});
  const a=live.save(port,raw,{...first,events:[e]},validateMultiStageWorkspace,protectMulti);live.accept(a);
  expect(staged(port,key)!.changed.size).toBe(1);
  const done=prepareWholeEvent(a.state.composedEvents!.find(item=>item.kind==='composed-event')!,42,at).next;
  const b=live.save(port,a.raw,{...a.state,composedEvents:[done]},validateMultiStageWorkspace,protectMulti);live.accept(b);
  expect(staged(port,key)!.changed.size).toBe(1);
  expect(decodeMultiStageWorkspace(b.raw)).toEqual(b.state);
  expect(()=>live.save(port,b.raw,{...b.state,events:[]},validateMultiStageWorkspace,protectMulti)).toThrow();
});
it('stage simulation and ordinary simulation retain identical outcomes and audit data',()=>{
  const w=legacyFixture();let t=w.tournaments[0]!;
  t.seriesConfig!.defaultBestOf=3;
  for(const id of t.matches.map(m=>m.id)){
    const before=JSON.stringify(t);
    const batch=prepareSimulation(t,id,false,()=>.2,at).next;
    const stage=simulateStageMatch(t,id,()=>.2,at);
    delete batch.simulation!.undo;
    expect(stage).toEqual(batch);
    expect(JSON.stringify(t)).toBe(before);
    t=stage;
  }
});
