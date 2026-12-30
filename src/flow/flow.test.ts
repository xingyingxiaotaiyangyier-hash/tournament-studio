import {seriesPayload} from '../application/seriesActions';
import {batchPreview} from '../application/panelActions';
import {activeEventCount,assertParticipantRegionChangeAllowed} from '../application/teamLifecycle';
import {eventCatalog} from '../application/eventCatalog';
import {bundle,parseBundle,validate} from '../circuit/data';
import {applyMulti,factsFor} from '../circuit/facts';
import {insertComposed} from '../composed/storage';
import {emptyMultiStageWorkspace} from '../infrastructure/multiStageStorage';
import {expect,it} from 'vitest';
import {resolveBestOf} from '../core/scorekeeping/config';
import {appendFlow,createFlow,flowSummary,activePart} from './engine';
import {analyze,knockout,presets,spec,type Plan} from './plan';
import {emptyWorkspace} from '../infrastructure/storage';

const at='2026-12-16T13:02:00.000Z';
function setup(plan:Plan){
  const w=emptyWorkspace();
  w.participants=Array.from({length:plan.size},(_,i)=>({id:'p'+i,name:'队伍'+i,attributes:{},extensions:{}}));
  const ids=w.participants.map(p=>p.id);
  const config={version:1 as const,mode:'strength' as const,ratings:Object.fromEntries(ids.map(id=>[id,1500]))};
  return {w,e:createFlow(w,ids,'测试',plan,33,config,'cup',at)};
}
const play={type:'play',mode:'all',seed:9,at} as const;
it.each([...presets,{name:'预选',plan:{size:12,stages:[spec('single',1,8),spec('swiss')]}},
  {name:'逐阶段直邀',plan:{size:20,stages:[spec('group',2,2),{...spec('swiss'),invites:4},{...spec('double'),invites:4}]}},
  {name:'分批进小组和淘汰赛',plan:{size:12,stages:[spec('single',1,2),{...spec('group',2,1),invites:4},{...spec('single'),invites:2}]}},
  {name:'入围决出一队再加直邀',plan:{size:5,stages:[spec('single'),{...spec('single'),invites:1}]}},
  {name:'十队',plan:{size:20,stages:[spec('group',5,2),spec('double')]}},
  {name:'连续瑞士轮',plan:{size:16,stages:[spec('swiss'),spec('swiss'),spec('single')]}}])('$name generates and passes exact entrants',({plan})=>{
  let {e}=setup(plan);
  for(let i=0;i<10&&!flowSummary(e).done;i++){
    const last=flowSummary(e).runs.at(-1)!;
    e=appendFlow(e,last.stage.kind==='swiss'&&last.stage.pending?{...play,mode:'rematch'}:play);
  }
  const result=flowSummary(e);
  expect(result.done).toBe(true);
  expect(result.completed).toBe(result.total);
  expect(result.runs.length).toBe(plan.stages.length);
  expect(!!result.winner).toBe(analyze(plan).championship);
  for(const [i,r] of result.runs.entries()){
    expect(r.output).toHaveLength(result.plan.rows[i]!.output);
    // Verify the played matches, including play-ins and Swiss rounds with mixed stakes.
    const wins=new Map<string,number>(),losses=new Map<string,number>();
    for(const part of r.parts){
      const threshold=r.entries.length===8?1:2;
      for(const m of part.matches){
        const deciding=m.entryIds.some(id=>wins.get(id!)===threshold||losses.get(id!)===threshold);
        const final=!!result.winner&&i===result.runs.length-1&&m===part.matches.at(-1);
        const expected=r.stage.kind==='group'?5:r.stage.kind==='swiss'?(deciding?5:3):final?9:7;
        expect(resolveBestOf(part.seriesConfig!,part.template,m.id)).toBe(expected);
        const score=m.result!.payload;
        expect(Math.max(Number(score.left),Number(score.right))).toBe((expected+1)/2);
        const d=m.result!.decision;
        if(d.status!=='decided')throw Error('未决出胜者');
        wins.set(d.winnerEntryId,(wins.get(d.winnerEntryId)??0)+1);
        losses.set(d.loserEntryId,(losses.get(d.loserEntryId)??0)+1);
      }
    }
    const row=result.plan.rows[i]!;
    const incoming=e.entries.slice(row.start,row.start+row.direct);
    const expected=[...(result.runs[i-1]?.output??[]),...incoming];
    expect(r.entries.map(p=>p.id).sort()).toEqual(expected.map(p=>p.id).sort());
  }
  expect(()=>appendFlow({...e,lockedAt:at},play)).toThrow();
},30000);
it('preserves saved BO values on replay and export',()=>{
  const plan={size:8,stages:[{...spec('group',2,2),bo:3,decisive:3},{...spec('single'),bo:3,decisive:5}]};
  const {e,w}=setup(plan);
  const finished=appendFlow(e,play);
  const data=bundle(w,insertComposed(emptyMultiStageWorkspace(),finished),{version:1,archive:[],leagues:[]},at);
  const saved=parseBundle(data).data.multiStage!.composedEvents![0]!;
  if(saved.kind!=='flow-event')throw Error('存档类型错误');
  expect(saved.plan).toEqual(plan);
  const [group,playoffs]=flowSummary(saved).runs;
  expect(activePart(group!).seriesConfig!.defaultBestOf).toBe(3);
  const t=activePart(playoffs!);
  expect(t.seriesConfig!.defaultBestOf).toBe(3);
  expect(resolveBestOf(t.seriesConfig!,t.template,t.matches.at(-1)!.id)).toBe(5);
});
it('blocks incompatible or empty plans',()=>{
  expect(analyze({size:12,stages:[spec('swiss')]}).error).toContain('8 或 16');
  expect(analyze({size:8,stages:[spec('single'),spec('group')]}).error).toContain('仅剩 1 队');
  expect(analyze({size:4,stages:[spec('group',1,1),spec('single')]}).error).toContain('仅剩 1 队');
  expect(analyze({size:8,stages:[]}).error).toBeTruthy();
});
it('records a game, stops at stage boundary and removes dependent draws on undo',()=>{
  const {e}=setup(presets[0]!.plan);
  const m=activePart(flowSummary(e).runs[0]!).matches[0]!;
  const next=appendFlow(e,{...play,mode:'winner',match:m.id,winner:m.entryIds[0]!});
  const done=appendFlow(next,{...play,mode:'stage'});
  expect(flowSummary(done).runs).toHaveLength(2);
  const back=flowSummary(appendFlow(done,{type:'undo',at,target:1}));
  expect(back.runs).toHaveLength(1);
  expect(activePart(back.runs[0]!).matches[0]!.result?.payload.left).toBe(1);
});
it.each([
  {name:'双瑞士轮直邀',plan:{size:24,stages:[spec('swiss'),{...spec('swiss'),invites:8}]}},
  {name:'小组出线即结束',plan:{size:8,stages:[spec('group',2,2)]}},
  {name:'入围赛接瑞士轮',plan:{size:12,stages:[spec('single',1,8),spec('swiss')]}},
  {name:'瑞士轮接单败',plan:{size:8,stages:[spec('swiss'),spec('single')]}},
  {name:'单败只取前三',plan:{size:9,stages:[spec('single',1,3)]}},
])('$name remains a single event through series, export and region change',({plan})=>{
  const {w,e}=setup(plan);
  const empty=emptyMultiStageWorkspace();
  const m=insertComposed(empty,e);
  const config={...e.config,ratings:{...e.config.ratings,p0:1711},form:{seed:'late-entry',active:true}};
  const applied=applyMulti(m,factsFor(w,m).get(e.id)!,config,at).composedEvents![0]!;
  if(applied.kind!=='flow-event')throw Error();
  expect(flowSummary(applied).config.ratings.p0).toBe(1711);
  const match=activePart(flowSummary(applied).runs[0]!).matches[0]!;
  let next=appendFlow(applied,{...play,mode:'next',match:match.id});
  const progress=insertComposed(empty,next);
  expect(activeEventCount(w,progress)).toBe(1);
  expect(()=>assertParticipantRegionChangeAllowed(w,progress,'p0')).toThrow();
  for(let i=0;i<12&&!flowSummary(next).done;i++){
    const s=flowSummary(next).runs.at(-1)!.stage;
    next=appendFlow(next,s.kind==='swiss'&&s.pending?{...play,mode:'rematch'}:play);
  }
  const v=flowSummary(next);
  expect(v.done).toBe(true);
  const full=insertComposed(empty,{...next,lockedAt:at});
  const parsed=parseBundle(bundle(w,full,{version:1,archive:[],leagues:[]},at)).data.multiStage!;
  expect(parsed.composedEvents).toEqual(full.composedEvents);
  expect(eventCatalog(w,parsed)).toMatchObject([{status:'已完成',completed:v.completed}]);
  expect(activeEventCount(w,parsed)).toBe(0);
  expect(()=>assertParticipantRegionChangeAllowed(w,parsed,'p0')).not.toThrow();
  const f=factsFor(w,parsed).get(e.id)!;
  expect(f.done).toBe(true);
  expect(f.champ).toBe(v.winner?.participantId);
  expect(f.results).toHaveLength(v.completed);
  if(!v.winner)expect(f.qualifiers!.flatMap(g=>g.teams).sort()).toEqual(v.runs.at(-1)!.output.map(p=>p.id).sort());
  expect(()=>validate({version:1,archive:[f],leagues:[]})).not.toThrow();
},20000);
it('rejects incomplete locks, bad history and broken plans in backups',()=>{
  const {e}=setup(presets[0]!.plan);
  expect(()=>flowSummary({...e,lockedAt:at})).toThrow();
  expect(()=>flowSummary({...e,actions:[{type:'undo',target:0,at}]})).toThrow();
  expect(()=>flowSummary({...e,plan:{size:16,stages:[spec('double')]}})).toThrow();
});
it('uses every seed once for all 2–64 team single elimination cutoffs',()=>{
  for(let n=2;n<=64;n++)for(let take=1;take<n;take++){
    const t=knockout(n,spec('single',1,take));
    const seeds=t.matches.flatMap(m=>m.sources.flatMap(s=>s.kind==='seed'?[s.seed]:[]));
    const remaining=new Set(Array.from({length:n},(_,i)=>i+1));
    for(const seed of seeds)expect(remaining.delete(seed)).toBe(true);
    expect(t.matches.length).toBe(n-take);
    expect(remaining.size).toBe(n<2*take?2*take-n:0);
  }
});
it('honors decisive BO, draw order and the upper field limit',()=>{
  const {e}=setup({size:64,stages:[{...spec('single'),draw:false,bo:1,decisive:5}]});
  const v=flowSummary(appendFlow(e,play));
  const t=activePart(v.runs[0]!);
  expect(t.matches[0]!.entryIds).toEqual(['p0','p63']);
  expect(v.completed).toBe(63);
  expect(t.matches.at(-1)!.result?.payload.games).toHaveProperty('length');
  expect((t.matches.at(-1)!.result!.payload.games as unknown[]).length).toBeGreaterThanOrEqual(3);
});
it('validates invitation limits and disallows registering a participant twice',()=>{
  const {e}=setup({size:24,stages:[spec('swiss'),{...spec('swiss'),invites:8}]});
  const result=flowSummary(e);
  expect(result.plan.rows.map(r=>[r.advanced,r.direct,r.input,r.output])).toEqual([[0,16,16,8],[8,8,16,8]]);
  expect(result.total).toBe(66);
  expect(result.runs[0]!.entries.map(p=>p.id).sort()).toEqual(e.entries.slice(0,16).map(p=>p.id).sort());
  const duplicate=structuredClone(e);
  duplicate.entries[18]={...e.entries[0]!,seed:19};
  expect(()=>flowSummary(duplicate)).toThrow();
  for(const invites of [-1,0.5,7,23,25]){
    const invalid=structuredClone(e);
    invalid.plan.stages[1]!.invites=invites;
    expect(()=>flowSummary(invalid)).toThrow();
  }
  expect(analyze({size:16,stages:[{...spec('swiss'),invites:2}]}).error).toBeTruthy();
  expect(analyze({size:10,stages:[spec('double'),{...spec('single'),invites:2}]}).error).toBeTruthy();
});
it('keeps late invitees out of prior results and restores their ratings on entry',()=>{
  const {e,w}=setup({size:12,stages:[spec('single',1,4),{...spec('swiss'),invites:4,draw:false}]});
  const event=appendFlow(e,{type:'config',at,config:{...e.config,ratings:{...e.config.ratings,p8:1742},form:{active:true,seed:'form'}}});
  const first=appendFlow(event,{...play,mode:'stage'});
  const runs=flowSummary(first).runs;
  const stage2=runs[1]!;
  const invited=e.entries.slice(8).map(p=>p.id);
  expect(stage2.entries.slice(4).map(p=>p.id)).toEqual(invited);
  expect(stage2.entries.slice(0,4).map(p=>p.id)).toEqual(runs[0]!.output.map(p=>p.id));
  expect(activePart(stage2).simulationConfig?.ratings.p8).toBe(1742);
  const facts=factsFor(w,insertComposed(emptyMultiStageWorkspace(),first)).get(e.id)!;
  expect(facts.teams).toHaveLength(12);
  expect(facts.results).toHaveLength(4);
  expect(facts.results.every(r=>!invited.includes(r.a)&&!invited.includes(r.b))).toBe(true);
  const undone=appendFlow(first,{type:'undo',target:1,at});
  expect(flowSummary(undone).runs).toHaveLength(1);
  expect(flowSummary(appendFlow(undone,{...play,mode:'stage'})).runs[1]!.entries).toEqual(stage2.entries);
});
it('reopens a completed bracket after a correction and restores the title on undo',()=>{
 const {e,w}=setup({size:16,stages:[spec('group',4,2),{...spec('single'),classic:true}]});
 const end=appendFlow(e,play);
 const prior=flowSummary(end),t=activePart(prior.runs[1]!);
 expect(prior.winner).toBeDefined();
 const last=seriesPayload(t.matches[0]!.result!).games.at(-1)!;
 const detail={type:'detail' as const,match:'M1',stage:1,part:0,seed:15,at};
 const corrected=appendFlow(end,{...detail,request:{kind:'score',at,actor:'裁判',reason:'复核',command:{
   kind:'select-winner',winnerEntryId:null,index:last.input.index,expectedRevision:last.revision
 }}});
 const revised=flowSummary(corrected);
 expect(revised.done).toBe(false);
 expect(revised.winner).toBeUndefined();
 expect(revised.runs[1]!.output).toEqual([]);
 const changed=activePart(revised.runs[1]!);
 expect(changed.matches.find(m=>m.id==='M5')?.result).toBeFalsy();
 expect(changed.matches.find(m=>m.id==='M7')?.result).toBeFalsy();
 expect(changed.matches.find(m=>m.id==='M6')?.result).toEqual(t.matches.find(m=>m.id==='M6')?.result);
 const raw=bundle(w,insertComposed(emptyMultiStageWorkspace(),corrected),{version:1,leagues:[],archive:[]},at);
 const stored=parseBundle(raw).data.multiStage!.composedEvents![0]!;
 if(stored.kind!=='flow-event')throw Error('wrong type');
 expect(flowSummary(stored).done).toBe(false);
 const undo=appendFlow(stored,{type:'undo',target:1,at});
 expect(flowSummary(undo).winner).toEqual(prior.winner);
 expect(()=>appendFlow(end,{...detail,stage:0,request:{kind:'game-undo',at,seed:0}})).toThrow();
 expect(()=>appendFlow({...end,lockedAt:at},{...detail,request:{kind:'game-undo',at,seed:0}})).toThrow();
});
it('replays a classic simulation preview and can undo it without changing the previous stage',()=>{
 const {e}=setup({size:16,stages:[spec('group',4,2),{...spec('single'),classic:true}]});
 const afterGroups=appendFlow(e,{...play,mode:'stage'});
 const detail={type:'detail' as const,match:'M1',stage:1,part:0,seed:6,at};
 const request={kind:'batch' as const,at,mode:'play' as const,scope:'all',seed:109};
 const expected=batchPreview(activePart(flowSummary(afterGroups).runs[1]!),request);
 const completed=appendFlow(afterGroups,{...detail,request});
 expect(activePart(flowSummary(completed).runs[1]!).matches).toEqual(expected.next.matches);
 expect(flowSummary(completed).done).toBe(true);
 const undone=appendFlow(completed,{...detail,request:{...request,mode:'undo'}});
 expect(flowSummary(undone).done).toBe(false);
 expect(flowSummary(undone).runs[0]).toEqual(flowSummary(afterGroups).runs[0]);
});
