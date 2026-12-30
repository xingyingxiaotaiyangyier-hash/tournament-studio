import type {PanelRequest} from '../application/panelActions';
import type { TournamentTemplate, SlotSource, TournamentEntry } from '../domain/models';
import type { SimulationConfig } from '../core/strength';
import { newEventBo } from '../core/scorekeeping/config';
import {singleElimination8} from '../templates/single-elimination-8';
import { modifiedDoubleElimination8A } from '../templates/modified-double-elimination-8-a';
import { modifiedDoubleElimination10A } from '../templates/modified-double-elimination-10-a';
import { shuffleWithSeed } from '../templates/large-knockout';

export const labels={group:'小组赛',swiss:'瑞士轮',single:'单败淘汰赛',double:'双败',gsl:'GSL 小组赛'};
export type Kind=keyof typeof labels;
export type Spec={kind:Kind;bo:number;decisive:number;groups:number;take:number;draw:boolean;classic?:true;byeFirst?:true;ranking?:"wins"|"difference";invites?:number;cycles?:1|2;priority?:string;placement?:import("./placement").Placement};
export type Plan={size:number;stages:Spec[]};
export type Mode='round'|'next'|'match'|'winner'|'stage'|'all'|'rematch';
export type DetailAction={type:'detail';stage:number;part:number;match:string;request:PanelRequest;at:string;seed:number};
export type QuickAction={type:'quick';stage:number;part:number;ids:string[];seed:number;at:string};
export type Action=
  | QuickAction
  | DetailAction
  | {type:'place';at:string;order:number[];stage:number;relax:boolean}
  | {type:'play';mode:Mode;through?:number;seed:number;at:string;match?:string;winner?:string}
  | {type:'config';config:SimulationConfig;at:string}
  | {type:'undo';target:number;at:string};
export type FlowEvent={
  kind:'flow-event';version:1;id:string;name:string;createdAt:string;lockedAt?:string;
  entries:TournamentEntry[];plan:Plan;seed:number;config:SimulationConfig;actions:Action[];
  standalone?:never;
  deferred?:true;
};
export const spec=(kind:Kind,groups=1,take=1):Spec=>({
  kind,groups,take,draw:true,
  bo:kind==='group'||kind==='gsl'?newEventBo.group:kind==='swiss'?newEventBo.swissNormal:newEventBo.knockout,
  decisive:kind==='swiss'?newEventBo.swissDecisive:kind==='group'||kind==='gsl'?newEventBo.group:newEventBo.grandFinal,
});
export const presets:{name:string;plan:Plan}[]=[
  {name:'小组 → 单败',plan:{size:16,stages:[spec('group',4,2),spec('single')]}},
  {name:'小组 → 瑞士轮 → 单败',plan:{size:16,stages:[spec('group',4,2),spec('swiss'),spec('single')]}},
  {name:'瑞士轮 → 双败',plan:{size:16,stages:[spec('swiss'),spec('double')]}},
  {name:'瑞士轮 → 小组 → 单败',plan:{size:16,stages:[spec('swiss'),spec('group',2,2),spec('single')]}},
  {name:'24 队小组 → 双败',plan:{size:24,stages:[spec('group',4,2),spec('double')]}},
  {name:'32 队入围 → 瑞士轮 → 双败',plan:{size:32,stages:[spec('single',1,16),spec('swiss'),spec('double')]}},
  {name:'24 队双瑞士轮 · 第二阶段直邀 8 队',plan:{size:24,stages:[spec('swiss'),{...spec('swiss'),invites:8}]}},
  {name:'双阶段小组赛',plan:{size:32,stages:[spec('group',8,2),spec('group',4,2)]}},
];
const int=(n:number,lo:number,hi:number)=>Number.isInteger(n)&&n>=lo&&n<=hi;
const odd=(n:number)=>int(n,1,99)&&n%2===1;
// Registrations are stored once, in first-appearance order. Missing quotas mean all start together.
export function firstCount(plan:Plan){
  return plan.size-plan.stages.reduce((sum,s,i)=>sum+(i&&Number.isInteger(s.invites)?s.invites!:0),0);
}
export function analyze(plan:Plan){
  let size=0,offset=0;
  const first=firstCount(plan);
  let error=!int(plan.size,2,64)?'全赛事报名总数需为 2 到 64 队。':!plan.stages.length?'请选择至少一个阶段。':'';
  const rows=plan.stages.map((s,i)=>{
    const direct=i?s.invites??0:first;
    const prev=plan.stages[i-1],earlier=plan.stages[i-2];
    const advanced=size-(prev?.byeFirst?prev.groups:0)+(earlier?.byeFirst?earlier.groups:0);
    const input=advanced+direct;
    const start=offset;
    offset+=direct;
    let problem='',matches=0,output=0;
    if(s.byeFirst!==undefined&&(s.byeFirst!==true||s.kind!=='group'||s.take<2||plan.stages[i+1]?.kind!=='swiss'||plan.stages[i+2]?.kind!=='swiss'))problem='小组第一直通第二轮瑞士赛，需要每组至少取两名并衔接两次瑞士赛。';
    else if(s.classic!==undefined&&s.classic!==true)problem='未知的淘汰赛签位。';
    else if(s.ranking!==undefined&&!['wins','difference'].includes(s.ranking))problem='未知的小组排名依据。';
    else if(s.invites!==undefined&&!int(s.invites,0,i?62:0))problem='直邀队数无效，请填写非负整数，首阶段无需直邀。';
    else if(i&&plan.stages[i-1]!.kind==='double')problem='双败 必须放在最后一个阶段。';
    else if(input<2)problem=i===0?'首阶段至少需要 2 队。':input===1?'上阶段仅剩 1 队，请增加晋级或直邀名额。':'请先修正上阶段人数。';
    else if(s.priority!==undefined&&(!/^[WDH]{3}$/.test(s.priority)||new Set(s.priority).size!==3)||s.cycles!==undefined&&![1,2].includes(s.cycles))problem='循环或排名规则无效。';
    else if(s.kind==='gsl'){
      if(input!==4*s.groups||s.take!==2)problem='GSL 每组 4 队，固定晋级 2 队。';
      output=s.groups*2;matches=s.groups*5;
    }else if(s.kind==='group'){
      if(!int(s.groups,1,Math.min(26,Math.floor(input/2))))problem='每组至少 2 队，请减少组数。';
      else{
        const n=Math.floor(input/s.groups),extra=input%s.groups;
        if(n+(extra?1:0)>32)problem='每组最多 32 队，请增加组数。';
        else if(!int(s.take,1,n))problem='最小组只有 '+n+' 队，请调整出线名额。';
        matches=(s.groups*n*(n-1)/2+extra*n)*(s.cycles??1);
        output=s.groups*s.take;
      }
    }else if(s.kind==='swiss'){
      if(input!==8&&input!==16)problem='收到 '+input+' 队，瑞士轮需要 8 或 16 队。请调整晋级或直邀名额，也可以先加单败入围赛。';
      output=input/2;matches=input===8?10:33;
    }else if(s.kind==='double'){
      if(input!==8&&input!==10)problem='收到 '+input+' 队，双败 需要 8 或 10 队。请调整名额或改用单败。';
      output=1;matches=input*2-2;
    }else if(s.kind==='single'){
      if(!int(s.take,1,input-1))problem='单败晋级数须为 1 到 '+(input-1)+'，取 1 队即决出冠军。';
      output=s.take;matches=input-output;
    }else problem='未知的赛制。';
    if(!odd(s.bo)||((s.kind!=='single'||s.take===1)&&!odd(s.decisive)))problem='BO 需为 1 到 99 的奇数。';
    if(problem&&!error)error='第 '+(i+1)+' 阶段 · '+problem;
    size=output;
    return {input,output,matches,problem,title:labels[s.kind],advanced,direct,start};
  });
  return {rows,error,total:rows.reduce((n,r)=>n+r.matches,0),championship:!!rows.length&&size===1&&['single','double'].includes(plan.stages.at(-1)!.kind)};
}

export function seats(entries:TournamentEntry[],s:Spec,seed:number){
  const list=s.placement?.order;
  const order=list?list.map(i=>entries[i]!):s.draw?shuffleWithSeed(entries,seed):entries;
  return order.map((e,i)=>({...e,seed:i+1}));
}
export function splitGroups(entries:TournamentEntry[],count:number){
  return Array.from({length:count},(_,i)=>({
    id:String.fromCharCode(65+i),entryIds:entries.filter((_,j)=>j%count===i).map(e=>e.id)
  }));
}

// Reduce the field to a multiple of the cutoff with preliminary matches.
// Each bye carries the original seed forward without inventing a win.
export function knockout(input:number,s:Spec):TournamentTemplate{
  if(s.classic&&input===8&&s.kind==='single'&&s.take===1)return singleElimination8;
  if(s.kind==='double')return input===8?modifiedDoubleElimination8A:modifiedDoubleElimination10A;
  if(s.kind!=='single'||!int(s.take,1,input-1)||!int(input,2,64))throw Error('单败人数或晋级数无效');
  const rounds:TournamentTemplate['stages'][number]['rounds']=[];
  const matches:TournamentTemplate['matches']=[];
  let slots:SlotSource[]=Array.from({length:input},(_,i)=>({kind:'seed',seed:i+1}));
  while(slots.length>s.take){
    let remain=s.take;
    while(remain*2<slots.length)remain*=2;
    const n=slots.length-remain,bye=remain-n;
    const id='R'+(rounds.length+1);
    const next=slots.slice(0,bye);
    const matchIds:string[]=[];
    for(let j=0;j<n;j++){
      const matchId=id+'-'+(j+1);
      matches.push({id:matchId,roundId:id,sources:[slots[bye+j]!,slots[slots.length-1-j]!]});
      matchIds.push(matchId);
      next.push({kind:'match-result',matchId,outcome:'winner'});
    }
    rounds.push({id,name:remain===1?'决赛':slots.length+' 进 '+remain,matchIds});
    slots=next;
  }
  return {id:'flow-single',version:1,name:'单败淘汰赛',entrantCount:input,matches,
    stages:[{id:'knockout',name:'单败淘汰赛',format:{id:'single-elimination',version:1,config:{}},rounds}]};
}
