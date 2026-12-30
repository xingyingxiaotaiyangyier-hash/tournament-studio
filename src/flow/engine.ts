import {card,compact} from './cardCache';
import {solver,validatePlacement,isGroup,type DrawContext} from './placement';
import {batchPreview} from '../application/panelActions';
import type {Tournament, TournamentEntry, Workspace} from '../domain/models';
import type {SwissEvent, SwissEventAction, SwissEventView} from '../domain/swissEvent';
import type {ComposedEvent, ComposedView} from '../composed/model';
import {advance,replayComposed} from '../composed/engine';
import {qualification} from '../composed/qualification';
import {exact} from '../composed/validation';
import {replayGroupStage} from '../groupStage/engine';
import {appendSwissAction,replaySwissEvent} from '../application/swissActions';
import {swissRoundTournament} from '../application/swissMatchAdapter';
import {swissProjection} from '../application/swissStage';
import {prepareSwissDraw} from '../core/swiss/pairing';
import {createTournament,champion} from '../core/engine';
import {defaultSeriesConfig} from '../core/scorekeeping/config';
import {validateSimulationConfig,type SimulationConfig} from '../core/strength';
import {configureSimulation} from '../application/strengthSettings';
import {prepareSeriesChange,seriesScoreRef} from '../application/seriesActions';
import {simulateNextGame,simulateStageMatch,undoLastSimulatedGame} from '../application/simulation';
import {drawRandom} from '../application/playoffDraw';
import {advanceG2} from '../circuit/g2';
import {carryForm} from '../circuit/form';
import {analyze,knockout,seats,splitGroups,type FlowEvent,type Action,type Plan} from './plan';

type Play=Extract<Action,{type:'play'|'detail'}>;
type Stage =
 | {kind:'group';source:ComposedEvent;view:ComposedView}
 | {kind:'swiss';source:SwissEvent;view:SwissEventView;pending?:ReturnType<typeof prepareSwissDraw>}
 | {kind:'knockout'};
export type Run={index:number;entries:TournamentEntry[];stage:Stage;parts:Tournament[];output:TournamentEntry[]};
export const activePart=(run:Run)=>run.parts.at(-1)!;
export function snapshotEntries(w:Workspace,ids:string[],offset=0){
 return ids.map((pid,i)=>{
    const team=w.participants.find(p=>p.id===pid);
    if(!team)throw Error('队伍档案已变化，请重新选择。');
    const region=w.regions?.find(r=>r.id===team.regionId);
    return {id:pid,participantId:pid,displayName:team.name,seed:offset+i+1,
      ...(team.avatarUrl?{avatarUrl:team.avatarUrl}:{}),...(region?{regionId:region.id,regionName:region.name}:{})};
 });
}
export function createFlow(w:Workspace,ids:string[],name:string,plan:Plan,seed:number,config:SimulationConfig,id=crypto.randomUUID() as string,createdAt=new Date().toISOString(),deferred=false):FlowEvent{
  const entries=snapshotEntries(w,ids);
  const event:FlowEvent={kind:'flow-event',version:1,...(deferred?{deferred:true as const}:{}),id,name:name.trim(),plan:structuredClone(plan),seed,createdAt,entries,config:structuredClone(config),actions:[]};
  flowSummary(event);
  return event;
}

function incoming(e:FlowEvent,runs:Run[]){
  const i=runs.length,prev=e.plan.stages[i-1],first=e.plan.stages[i-2]
  const output=runs.at(-1)?.output??[]
  if(prev?.byeFirst)return output.slice(prev.groups)
  if(first?.byeFirst)return [...output,...runs[i-2]!.output.slice(0,first.groups)]
  return output
}
function start(e:FlowEvent,runs:Run[],base:SimulationConfig,at:string,plan:ReturnType<typeof analyze>,placed?:number[]):Run{
  const index=runs.length, spec=e.plan.stages[index]!,id=e.id+':stage:'+(index+1);
  const {start:offset,direct,input}=plan.rows[index]!;
  const registered=e.entries.slice(offset,offset+direct);
  const entrants=[...incoming(e,runs),...registered];
  if(entrants.length!==input||new Set(entrants.map(p=>p.id)).size!==input)throw Error('阶段参赛名单与报名名额不符');
  const entries=seats(entrants,placed?{...spec,placement:{method:'fixed',order:placed}}:spec,(e.seed+index*2654435761)>>>0);
  const prior=runs.at(-1);
  const config=base.form?.g2&&prior?advanceG2(base,incoming(e,runs).map(e=>e.id),prior.parts[0]!.simulationConfig):carryForm(base,runs.flatMap(r=>r.parts));
  // Only stage entrants are eligible. Keep the same entry IDs across all stages.
  const simulation:SimulationConfig={...config,ratings:Object.fromEntries(entries.map(p=>[p.id,config.ratings[p.id]!])),
    ...(config.grades?{grades:Object.fromEntries(entries.map(p=>[p.id,config.grades![p.id]!]))}:{})};
  const meta={index,entries,output:[]};
  const seriesConfig={...structuredClone(defaultSeriesConfig),defaultBestOf:spec.bo};
  if(isGroup(spec)){
    const groups=splitGroups(entries,spec.groups);
    const source:ComposedEvent={kind:'composed-event',version:1,id,standalone:true,name:e.name,createdAt:at,actions:[],playoffs:null,
      group:{kind:'round-robin-stage',version:1,dataOrigin:'registered',parentEventId:id,id:id+':group',entries,groups,
        actions:[],createdAt:at,name:e.name,scoring:{mode:'bo',bestOf:spec.bo},simulationConfig:simulation,
          ...(spec.kind==='gsl'?{format:'gsl' as const}:spec.cycles===2?{format:'double' as const}:{}),
          ...(spec.priority?{priority:spec.priority,cutoffOnly:!spec.byeFirst&&(!e.plan.stages[index+1]||e.plan.stages[index+1]!.placement?.method==='random'&&!e.plan.stages[index+1]!.placement?.avoid?.length||(!e.plan.stages[index+1]!.placement&&!!e.plan.stages[index+1]?.draw))}:{})},
      rules:{boRanking:spec.ranking??'wins',points:null,perGroup:Object.fromEntries(groups.map(g=>[g.id,spec.take]))}};
    const view=replayComposed(source);
    return {...meta,stage:{kind:'group',source,view},parts:[replayGroupStage(view.group).tournament]};
  }
  if(spec.kind==='swiss'){
    let source:SwissEvent={kind:'swiss-event',version:5,id,standalone:true,name:e.name,createdAt:at,actions:[],entries,seriesConfig,
      swissSize:entries.length as 8|16,swissBo:{normal:spec.bo,decisive:spec.decisive},scoringMode:'winner'};
    source=appendSwissAction(source,0,{type:'simulation-configure',config:simulation,at});
    const pairings=entries.slice(0,entries.length/2).map((p,i)=>({matchId:id+':R1M'+(i+1),entryIds:[p.id,entries[entries.length-1-i]!.id] as [string,string]}));
    source=appendSwissAction(source,1,{type:'draw',proposal:{id:id+':draw1',roundNumber:1,baseRevision:0,createdAt:at,method:'manual',pairings}});
    const view=replaySwissEvent(source);
    return {...meta,stage:{kind:'swiss',source,view},parts:[swissRoundTournament(source,view,1)]};
  }
  const template=knockout(entries.length,spec);
  const t=createTournament(id,e.name,entries,seriesScoreRef,at,template);
  t.scoringMode='winner';
  if(index===plan.rows.length-1&&plan.championship)seriesConfig.matchBestOf={[t.matches.at(-1)!.id]:spec.decisive};
  t.seriesConfig=seriesConfig;
  return {...meta,stage:{kind:'knockout'},parts:[configureSimulation(t,simulation,at)]};
}
function swissStep(s:Extract<Stage,{kind:'swiss'}>,action:SwissEventAction){
  s.source=appendSwissAction(s.source,s.source.actions.length,action);
  s.view=replaySwissEvent(s.source);
  return swissRoundTournament(s.source,s.view,s.view.event.swiss.rounds.length);
}
function output(run:Run,ids:string[]){
  run.output=ids.map(id=>run.entries.find(p=>p.id===id)!);
  if(run.output.some(p=>!p)||new Set(ids).size!==ids.length)throw Error('晋级名单无效');
}

function validateDetail(a:Extract<Action,{type:'detail'}>){
  exact(a,'type stage part match request at seed');
  const r=a.request;
  if(!Number.isInteger(a.stage)||!Number.isInteger(a.part)||typeof a.match!=='string'||!a.match||r.at!==a.at)throw Error('比赛详情操作无效');
  drawRandom(a.seed);
  if(r.kind==='score'){
    exact(r,'kind command actor reason at');
    if(typeof r.actor!=='string'||!r.actor.trim()||typeof r.reason!=='string'||!r.reason.trim())throw Error('缺少操作人或理由');
    if(r.command.kind==='record-winner')exact(r.command,'kind expectedMatchRevision winnerEntryId');
    else if(r.command.kind==='select-winner')exact(r.command,'kind index expectedRevision winnerEntryId');
    else throw Error('仅支持逐局胜者');
  }else if(r.kind==='batch'){
    exact(r,'kind scope mode at seed');
    if(!['play','redo','target','undo'].includes(r.mode)||(r.scope!==a.match&&r.scope!=='all'))throw Error('模拟范围无效');
    drawRandom(r.seed);
  }else if(r.kind==='game-undo'||r.kind==='game-next'){
    exact(r,'kind at seed');drawRandom(r.seed);
  }else if(r.kind==='strength')exact(r,'kind at config');
  else throw Error('比赛操作类型无效');
}
function step(run:Run,a:Play,seed:number,deferGroupView=false){
  const s=run.stage,t=activePart(run),at=a.at;
  const request=a.type==='detail'?a.request:undefined;
  const actionMode=a.type==='play'?a.mode:request?.kind==='game-undo'?'undo':'next';
  if(a.type==='detail'&&(a.stage!==run.index||a.part!==run.parts.length-1))throw Error('比赛阶段已变化，请重新打开比赛。');
  if(s.kind==='swiss'&&s.pending){
    if(actionMode!=='rematch')throw Error('请先确认不可避免的重赛。');
    const {proposal,repeatedPairs}=s.pending;
    run.parts.push(swissStep(s,{type:'draw',proposal:{...proposal,rematchConfirmation:{
      entryPairs:repeatedPairs,reason:'确认最少重赛方案',confirmedBy:'本机操作人',confirmedAt:at,
      unavoidableReason:'完整匹配搜索v1：同战绩条件下最少'+repeatedPairs.length+'场重赛'}}}));
    delete s.pending;
    return;
  }
  if(actionMode==='rematch')throw Error('没有待确认的重赛。');
  const match=t.matches.find(m=>(!a.match||m.id===a.match)&&(!!request||m.status==='pending'||m.status==='ready'));
  if(!match)throw Error('该场已完成或尚未解锁。');
  const matchId=match.id;
  const manual=actionMode==='winner'||request?.kind==='score';
  const command=request?.kind==='score'?request.command:{kind:'record-winner' as const,expectedMatchRevision:match.result?.revision??0,winnerEntryId:a.type==='play'?a.winner??'':''};
  const operation={at,actor:request?.kind==='score'?request.actor:'本机操作人',reason:request?.kind==='score'?request.reason:'逐局录入',origin:'manual' as const};
  const mode=actionMode==='undo'?'undo':actionMode==='next'?'next':'match';
  if(s.kind!=='knockout'&&(request?.kind==='batch'||request?.kind==='strength'))throw Error('此操作只适用于淘汰赛。');
  if(s.kind==='group'){
    const action=manual?{type:'series' as const,matchId,command,operation}:
      mode==='undo'?{type:'undo-game' as const,matchId,at}:
      {type:mode==='next'?'simulate-next' as const:'simulate' as const,matchId,at,seed};
    const index=s.view.tiebreaks.length-1;
    s.view=advance(s.source,s.view,index<0?{type:'group',action}:{type:'tiebreak',index,action});
    // A quick batch contains distinct, already unlocked fixtures from one part.
    // Advance the authoritative stage for every result; clone the display only once.
    if(deferGroupView)return;
    const g=replayGroupStage(s.view.tiebreaks.at(-1)??s.view.group);
    run.parts[run.parts.length-1]=g.tournament;
    if(g.status==='completed'){
      const q=qualification(s.view);
      if(q.error)throw Error(q.error);
      if(q.pending.length){
        s.view=advance(s.source,s.view,{type:'tiebreak-start',at});
        run.parts.push(replayGroupStage(s.view.tiebreaks.at(-1)!).tournament);
      }else output(run,q.rows.filter(r=>r.qualifies).sort((a,b)=>a.rank-b.rank).map(r=>r.entryId));
    }
  }else if(s.kind==='swiss'){
    const roundNumber=s.view.event.swiss.rounds.length;
    run.parts[roundNumber-1]=swissStep(s,manual?{type:'series',roundNumber,matchId,command,operation}:
      {type:'simulation',roundNumber,matchId,seed,at,mode});
    const stage=s.view.event.swiss;
    if(stage.status==='completed')output(run,swissProjection(stage).outputEntryIds);
    else if(stage.rounds.at(-1)!.status==='completed'){
      const draw=prepareSwissDraw(stage,roundNumber+1,s.source.id+':draw'+(roundNumber+1),at,seed);
      if(draw.minimumRematches)s.pending=draw;
      else run.parts.push(swissStep(s,{type:'draw',proposal:draw.proposal}));
    }
  }else{
    const next=request?.kind==='batch'?batchPreview(t,request).next:
      request?.kind==='strength'?configureSimulation(t,request.config,at):
      request?.kind==='game-undo'?undoLastSimulatedGame(t,matchId,at):
      manual?prepareSeriesChange(t,matchId,command,operation).next:
      mode==='next'?simulateNextGame(t,matchId,drawRandom(request?.kind==='game-next'?request.seed:seed),at):simulateStageMatch(t,matchId,drawRandom(seed),at);
    run.output=[];
    run.parts[0]=next;
    if(next.status==='completed'){
      if(next.template.id!=='flow-single')output(run,[champion(next)!.id]);
      else{
        const out=new Set(next.matches.map(m=>m.result?.decision).flatMap(d=>d?.status==='decided'?[d.loserEntryId]:[]));
        output(run,run.entries.filter(p=>!out.has(p.id)).map(p=>p.id));
      }
    }
  }
}

function validate(e:FlowEvent){
  exact(e,'kind version id name createdAt plan seed entries config actions','lockedAt deferred');
  const valid=(v:string)=>typeof v==='string'&&v.trim().length>0;
  if(e.kind!=='flow-event'||e.version!==1||!valid(e.id)||!valid(e.name)||e.name.length>80||!Number.isFinite(Date.parse(e.createdAt))||
    (e.lockedAt!==undefined&&!Number.isFinite(Date.parse(e.lockedAt)))||!Array.isArray(e.actions)||!Array.isArray(e.entries))throw Error('自由组合赛事格式错误');
  drawRandom(e.seed);
  exact(e.plan,'size stages');
  if(!Array.isArray(e.plan.stages)||(!e.deferred&&e.plan.size!==e.entries.length)||(e.deferred!==undefined&&e.deferred!==true))throw Error('报名人数与赛制不符');
  for(const spec of e.plan.stages){
    exact(spec,'kind groups take bo decisive draw','invites ranking classic cycles priority placement byeFirst');
    if(typeof spec.draw!=='boolean'||!Number.isInteger(spec.groups)||!Number.isInteger(spec.take))throw Error('阶段参数无效');
  }
  const plan=analyze(e.plan);
  if(plan.error)throw Error(plan.error);
  if(e.deferred&&(!(e.config.form?.g2||e.config.form?.model)||!plan.rows.some((r,i)=>i>0&&r.direct>0&&r.start===e.entries.length)))throw Error('直邀必须以完整阶段为单位补齐');
  e.plan.stages.forEach((s,i)=>{if(s.placement)validatePlacement(s.placement,plan.rows[i]!.input)});
  const ids=e.entries.map(p=>p.id);
  if(new Set(ids).size!==ids.length||e.entries.some((p,i)=>!valid(p.id)||p.id!==p.participantId||!valid(p.displayName)||p.seed!==i+1))throw Error('报名快照无效');
  validateSimulationConfig(e.config,ids);
  return plan;
}
function handoff(e:FlowEvent,runs:Run[],config:SimulationConfig,plan:ReturnType<typeof analyze>){
  const i=runs.length,prior=runs[i-1]!,s=e.plan.stages[i]!,p=s.placement!;
  const row=plan.rows[i]!,teams=incoming(e,runs).concat(e.entries.slice(row.start,row.start+row.direct));
  const prev=e.plan.stages[i-1]!;
  const matches=prior.parts.flatMap(t=>t.matches);
  const met=runs.flatMap(r=>r.parts.flatMap(t=>t.matches.filter(m=>m.result).map(m=>m.entryIds.map(id=>id!))));
  const active=teams.slice(0,row.advanced);
  const scores=active.map((t,index)=>{
    let wins=0,losses=0,diff=0;
    for(const m of matches){
      const side=m.entryIds.indexOf(t.id),d=m.result?.decision;
      if(side===-1||!m.result||d?.status!=='decided')continue;
      if(d.winnerEntryId===t.id)wins++;else losses++;
      diff+=(side?-1:1)*(Number(m.result.payload.left)-Number(m.result.payload.right));
    }
    return {index,rank:isGroup(prev)?Math.floor(index/prev.groups):0,wins,losses,diff};
  }).sort((a,b)=>a.rank-b.rank||b.wins-a.wins||a.losses-b.losses||b.diff-a.diff);
  const performance=[...scores.map(x=>x.index),...teams.slice(scores.length).map((_,j)=>j+scores.length)];
  const ctx:DrawContext={teams,ratings:config.ratings,prev,met,performance};
  const solverAt=solver(s,p,ctx);
  let order=teams.map((_,i)=>i),issue='';
  try{order=solverAt.generate((e.seed+i*2654435761)>>>0);issue=solverAt.check(order)}
  catch(err){issue=(err as Error).message}
  return {ctx,order,issue,index:i};
}
type Prefix={runs:Run[];done:boolean;waiting?:ReturnType<typeof handoff>;needs?:number};
function* projectFlow(e:FlowEvent,prefix?:Prefix){
  const plan=validate(e);
  let config=e.config;
  const stack:number[]=[];
  for(const [i,a] of e.actions.entries()){
    if(!Number.isFinite(Date.parse(a.at)))throw Error('操作时间无效');
    if(a.type==='undo'){
      exact(a,'type target at');
      if(!stack.length||stack.pop()!==a.target)throw Error('撤销目标无效');
    }else if(a.type==='config'){
      exact(a,'type config at');if(e.deferred)throw Error('直邀待定期间不能变更初始配置');
      if(stack.length)throw Error('开赛后不能更换初始实力');
      validateSimulationConfig(a.config,e.entries.map(p=>p.id));config=a.config;
    }else if(a.type==='place'){
      exact(a,'type at stage order relax');
      if(typeof a.relax!=='boolean'||!Number.isInteger(a.stage))throw Error('衔接设置无效');
      stack.push(i);
    }else if(a.type==='quick'){
      exact(a,'type stage part ids seed at');
      if(!Number.isInteger(a.stage)||!Number.isInteger(a.part)||!Array.isArray(a.ids)||!a.ids.length||a.ids.length>2048||
        a.ids.some(id=>typeof id!=='string'||!id)||new Set(a.ids).size!==a.ids.length)throw Error('快速模拟场次无效');
      drawRandom(a.seed);stack.push(i);
    }else if(a.type==='detail'){
      validateDetail(a);stack.push(i);
    }else{
      exact(a,'type mode seed at','match winner through');
      if(a.through!==undefined&&(a.mode!=='all'||!Number.isInteger(a.through)||!plan.rows[a.through]||a.through<1))throw Error('阶段边界无效');
      if(a.type!=='play'||!['next','match','winner','stage','all','rematch','round'].includes(a.mode)||
        (['next','match','winner'].includes(a.mode)!==!!a.match)||((a.mode==='winner')!==!!a.winner))throw Error('比赛操作无效');
      drawRandom(a.seed);stack.push(i);
    }
  }
  const runs:Run[]=prefix?structuredClone(prefix.runs):[];
  if(!prefix)runs.push(start(e,runs,config,e.createdAt,plan));
  let done=prefix?.done??false;
  let waiting:ReturnType<typeof handoff>|undefined=prefix?.waiting;
  let needs=prefix?.needs;
  for(const i of prefix?stack.slice(-1):stack){
    if(needs!==undefined)throw Error('请在赛事体系的资格管理中补齐第 '+(needs+1)+' 阶段直邀');
    const a=e.actions[i] as Play|Extract<Action,{type:'place'|'quick'}>;
    if(a.type==='place'){
      if(!waiting||waiting.index!==a.stage||runs.length!==a.stage)throw Error('当前没有待确认的席位');
      const rule=e.plan.stages[a.stage]!;
      const check=solver(rule,a.relax?{method:'fixed'}:rule.placement!,waiting.ctx).check(a.order);
      if(check)throw Error(check);
      runs.push(start(e,runs,config,a.at,plan,a.order));waiting=undefined;continue;
    }
    if(waiting)throw Error('请先安排下一阶段席位');
    const random=drawRandom(a.seed);
    if(done&&(a.type!=='detail'||runs.at(-1)!.stage.kind!=='knockout'))throw Error('赛事已结束');
    done=false;
    const limit=a.type==='quick'?a.ids.length:128;
    for(let n=0;n<limit;n++){
      const run=runs.at(-1)!;
      const current=activePart(run);
      const round=current.matches.find(m=>m.status==='ready'||m.status==='pending')?.roundId;
      const seed=Math.floor(random()*4294967296);
      if(a.type==='quick'){
        const id=a.ids[n]!,m=current.matches.find(x=>x.id===id);
        if(run.stage.kind!=='group'||a.stage!==run.index||a.part!==run.parts.length-1||
          !m||m.result||m.status!=='ready'||!m.entryIds.every(Boolean))throw Error('所选比赛已开始、未解锁或阶段已变化');
        step(run,{type:'play',match:id,at:a.at,seed,mode:'match'},seed,n+1<limit);
        if(n+1<limit){
          if(run.output.length||activePart(run)!==run.parts[a.part])throw Error('快速模拟不能跨阶段');
          yield n+1;continue;
        }
      }else step(run,a,seed);
      if(run.output.length){
        if(run.output.length!==plan.rows[run.index]!.output)throw Error('实际晋级人数与预设不符');
        if(runs.length===e.plan.stages.length){done=true;break}
        const nextRow=plan.rows[runs.length]!;
        if(nextRow.start+nextRow.direct>e.entries.length){needs=runs.length;break}
        const p=e.plan.stages[runs.length]?.placement;
        if(p){
          const h=handoff(e,runs,config,plan);
          if(p.method==='wait'||h.issue){waiting=h;break}
          runs.push(start(e,runs,config,a.at,plan,h.order));
        }else runs.push(start(e,runs,config,a.at,plan));
        if(a.type!=='play'||a.mode!=='all'||a.through===runs.length-1)break;
      }
      if(a.type==='play'&&a.mode==='round'&&!run.output.length&&run.stage.kind==='group'&&activePart(run).id===current.id&&activePart(run).matches.find(m=>m.status==='ready'||m.status==='pending')?.roundId.split(':round:')[1]===round?.split(':round:')[1])continue;
      if(a.type!=='play'||a.mode!=='all'&&a.mode!=='stage'||run.stage.kind==='swiss'&&run.stage.pending)break;
    }
  }
  if(e.lockedAt&&!done)throw Error('未完赛不能锁定');
  const last=runs.at(-1)!;
  const winner=done&&plan.championship?last.output[0]:undefined;
  const completed=runs.flatMap(r=>r.parts).reduce((n,t)=>n+t.matches.filter(m=>m.status==='completed').length,0);
  const total=plan.total+runs.filter(r=>r.stage.kind==='group').flatMap(r=>r.parts.slice(1)).reduce((n,t)=>n+t.matches.length,0);
  const stage=needs!==undefined?'等待第 '+(needs+1)+' 阶段直邀':waiting?'等待确认阶段席位':done?'已完成':'第 '+runs.length+' 阶段 · '+plan.rows[last.index]!.title;
  return {runs,plan,config,done,waiting,needs,winner,stage,completed,total,started:!!stack.length,undo:stack.at(-1)};
}
function calculate(e:FlowEvent,prefix?:Prefix){
 const task=projectFlow(e,prefix);
 let r=task.next();
 while(!r.done)r=task.next();
 return r.value;
}
export type FlowView=ReturnType<typeof calculate>;
export function quickSteps(e:FlowEvent,action:Extract<Action,{type:'quick'}>){
 if(e.lockedAt)throw Error('赛事已锁定');
 const next={...e,actions:[...e.actions,action]};
 return {next,task:projectFlow(next,flowSummary(e))};
}
const cache=new WeakMap<FlowEvent,{signature:string;value:FlowView}>();
const byContent=new Map<string,FlowView>();
// Only accept projections computed by our worker. Saved games always enter via flowSummary.
export function rememberFlow(e:FlowEvent,value:FlowView){
  const signature=JSON.stringify(e);
  if(byContent.size>=6)byContent.delete(byContent.keys().next().value!);
  byContent.set(signature,value);
  cache.set(e,{signature,value});compact.set(e,card(value));
}
export function flowSummary(e:FlowEvent){
  const signature=JSON.stringify(e);
  const hit=cache.get(e);
  if(hit?.signature===signature)return hit.value;
  let value=byContent.get(signature);
  if(!value){
    const prefix=Array.isArray(e.actions)&&(e.actions.at(-1)?.type==='play'||e.actions.at(-1)?.type==='detail'||e.actions.at(-1)?.type==='quick')
      ?byContent.get(JSON.stringify({...e,actions:e.actions.slice(0,-1)})):undefined;
    value=calculate(e,prefix);
    rememberFlow(e,value);
  }
  cache.set(e,{signature,value});compact.set(e,card(value));
  return value;
}
// Only allow adding full, still-missing cohorts. Preserve all prior seeds,
// participant metadata, G2+ draws, plan, timestamps and the entire action log.
export function extendsRoster(old:FlowEvent,next:FlowEvent){
 if(!old.deferred||old.lockedAt||!(old.config.form?.g2&&next.config.form?.g2||old.config.form?.model&&next.config.form?.model)||next.entries.length<=old.entries.length)return false;
 const base=structuredClone(next);
 base.deferred=true;
 for(const p of base.entries.splice(old.entries.length)){
  delete base.config.ratings[p.id];
  if(base.config.form?.g2)delete base.config.form.g2.rows[p.id];
 }
 // Normalize the optional property order after a final cohort removes the flag.
 return JSON.stringify({deferred:true,...base})===JSON.stringify({deferred:true,...old});
}
export function appendFlow(e:FlowEvent,action:Action){
  if(e.lockedAt)throw Error('赛事已锁定');
  if(e.deferred&&action.type==='play'&&action.mode==='all')
    action={...action,through:analyze(e.plan).rows.findIndex(r=>r.start+r.direct>e.entries.length)};
  const next={...e,actions:[...e.actions,structuredClone(action)]};
  flowSummary(next);
  return next;
}
