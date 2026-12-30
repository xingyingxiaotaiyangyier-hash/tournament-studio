import {matchSnapshot,offset,type Snapshot} from './g2';
import type { Tournament, Match } from '../domain/models';
import type { SimulationConfig } from '../core/strength';
import { resolveBestOf } from '../core/scorekeeping/config';

export type FormRule = { model?:"stable-v1"; g2?:Snapshot; seed:string; active:boolean; carry?: Record<string,number> };
export const clamp=(x:number,lo=0,hi=3000)=>Math.min(hi,Math.max(lo,x));
export const round=(x:number)=>Math.sign(x)*Math.round(Math.abs(x));

// Independent, reproducible draws. Reading a preview never advances the game RNG.
export function unit(...labels:(string|number)[]){
  let x=2166136261;
  for(const c of JSON.stringify(labels)) x=Math.imul(x^c.charCodeAt(0),16777619);
  x=Math.imul(x^(x>>>16),0x7feb352d); x=Math.imul(x^(x>>>15),0x846ca68b);
  return ((x^(x>>>16))>>>0)/4294967296;
}
export function triangle(limit:number,...labels:string[]){
  return Math.floor(unit(...labels,0)*(limit+1))-Math.floor(unit(...labels,1)*(limit+1));
}
export function expected(a:number,b:number,bo:number){
  const p=1/(1+10**((b-a)/400));
  if(bo<=1 || p===.5) return p;
  // Probability of winning k games before k losses. Sum the less likely side.
  const q=Math.min(p,1-p), k=(bo+1)/2;
  let term=q**k, sum=term;
  for(let losses=1;losses<k && term>0;losses++){
    term*=(k+losses-1)/losses*(1-q); sum+=term;
  }
  return p<.5?sum:1-sum;
}
export function matchBO(t:Tournament,id:string){return t.seriesConfig?resolveBestOf(t.seriesConfig,t.template,id):1}
export function outcome(m:Match){
  if(m.result?.decision.status==='decided')return m.result.decision.winnerEntryId===m.entryIds[0]?1:0;
  if(m.result && !m.result.payload.games && m.result.payload.left!=null && m.result.payload.left===m.result.payload.right)return .5;
  return null;
}
export function finished(t:Tournament){
  const order=new Map<string,number>();
  t.history.forEach((h,i)=>{
    for(const cleared of h.clearedResults)order.delete(cleared.matchId);
    if(!h.previous)order.delete(h.matchId);
    const r=h.replacement;
    if(r.decision.status==='decided'||(!r.payload.games&&r.payload.left===r.payload.right)){
      if(!order.has(h.matchId))order.set(h.matchId,i);
    }else order.delete(h.matchId);
  });
  return t.matches.filter(m=>outcome(m)!==null).sort((a,b)=>(order.get(a.id)??Infinity)-(order.get(b.id)??Infinity));
}
export function evolve(f:number,score:number,base:number,p:number,stable:boolean,noise:number){
  const keep=stable ? .9 : f>0 && score===1 && base<=.35 ? .35 : .65;
  return clamp(round(keep*f+6*(score-p)+noise),-60,60);
}
export function stableConfig(entries:{id:string;participantId:string}[],ratings:Record<string,number>,seed:string):SimulationConfig{
  return {version:1,mode:'strength',ratings:Object.fromEntries(entries.map(e=>[e.id,ratings[e.participantId]??1500])),
    form:{model:'stable-v1',seed,active:true}};
}
export function stableStep(f:number,score:number,p:number,noise:number){
  const step=clamp(round(-.18*f+3*(score-p)+noise),-8,8);
  return clamp(f+step,-30,30);
}
export function forms(t:Tournament,until?:string,visit?:(m:Match,bo:number,a:number,b:number)=>void){
  const cfg=t.simulationConfig, rule=cfg?.form;
  const state:Record<string,number>=Object.create(null);
  if(rule?.g2){
    const snapshot=matchSnapshot(t,until)!;
    for(const e of t.entries)state[e.id]=offset(snapshot.rows[e.id]!);
    if(visit)for(const m of finished(t)){
      const rows=matchSnapshot(t,m.id)!.rows;
      const [a,b]=m.entryIds;
      if(a&&b){state[a]=offset(rows[a]!);state[b]=offset(rows[b]!)}
      visit(m,matchBO(t,m.id),a?state[a]!:0,b?state[b]!:0);
    }
    return state;
  }
  if(!cfg || !rule?.active){
    if(visit)for(const m of finished(t))visit(m,matchBO(t,m.id),0,0);
    return state;
  }
  const team=new Map(t.entries.map(e=>[e.id,e.participantId]));
  for(const e of t.entries)state[e.id]=rule.carry?.[e.id]??triangle(rule.model?20:60,rule.seed,e.participantId,'start');
  for(const m of finished(t)){
    if(m.id===until)break;
    const [a,b]=m.entryIds as [string,string], bo=matchBO(t,m.id);
    visit?.(m,bo,state[a]!,state[b]!);
    const ra=cfg.ratings[a]!,rb=cfg.ratings[b]!;
    const base=expected(ra,rb,bo),p=expected(clamp(ra+state[a]!),clamp(rb+state[b]!),bo);
    const y=outcome(m)!;
    for(const id of [a,b]){
      const who=team.get(id)!;
      if(rule.model){
        state[id]=stableStep(state[id]!,id===a?y:1-y,id===a?p:1-p,triangle(6,rule.seed,who,t.id,m.id,'noise'));
        continue;
      }
      state[id]=evolve(state[id]!,id===a?y:1-y,id===a?base:1-base,id===a?p:1-p,
        unit(rule.seed,who,'stable')<.3,triangle(18,rule.seed,who,t.id,m.id,'noise'));
    }
  }
  return state;
}
export function carryForm(config:SimulationConfig,stages:Tournament[]):SimulationConfig{
  if(config.form?.g2||!config.form?.active)return config;
  const carry:Record<string,number>=Object.create(null);
  for(const t of stages) Object.assign(carry,forms(t));
  return {...config,form:{...config.form,carry}};
}
export function checkForm(form:FormRule){
  if(!form || typeof form.seed!=='string'||!form.seed||typeof form.active!=='boolean'||
     (form.model!==undefined&&(form.model!=='stable-v1'||!!form.g2||!form.active))||
     Object.keys(form).some(k=>!['model','seed','active','carry','g2'].includes(k))||
     (form.carry!==undefined && (!form.carry || Array.isArray(form.carry)||typeof form.carry!=='object'||Object.values(form.carry).some(x=>!Number.isInteger(x)||Math.abs(x)>(form.model?30:60)))))
    throw Error('临场状态参数无效');
}
