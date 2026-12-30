import type {SimulationConfig} from '../core/strength';
import type {Tournament} from '../domain/models';

// This version is immutable: a future parameter set needs a new replay ID.
export const G2=Object.freeze({version:'G2+.1' as const,mean:1500,retention:2**(-1/3.5),innovation:43*Math.sqrt(1-2**(-2/3.5)),
  threshold:55,fast:.5,fastNoise:37.1,annual:20,form:45,rho:.825,noise:45*Math.sqrt(1-.825**2),scale:360,
  peakChance:.79,peakPool:16,peakMin:70,peakMax:120,special:.04,specialMin:65,specialMax:130});
type Annual={B:number;A:number;P:number;X:number};
export type Year={version:typeof G2.version;seed:string;variance:number;teams:Record<string,Annual>};
export type State=Annual & {F:number};
export type Snapshot={version:typeof G2.version;year:string;stage:number;rows:Record<string,State>};
type Entry={id:string;participantId:string};
function hash(s:string){
 let a=2166136261;
 for(let i=0;i<s.length;i++)a=Math.imul(a^s.charCodeAt(i),16777619);
 a=Math.imul(a^(a>>>16),0x7feb352d);a=Math.imul(a^(a>>>15),0x846ca68b);
 return (a^(a>>>16))>>>0;
}
function stream(...labels:(string|number)[]){
 let t=hash(JSON.stringify(labels));
 return ()=>{t=(t+0x6d2b79f5)|0;let z=t;z=Math.imul(z^(z>>>15),z|1);
 z^=z+Math.imul(z^(z>>>7),z|61);return (((z^(z>>>14))>>>0)+.5)/4294967296};
}
const normal=(r:()=>number)=>Math.sqrt(-2*Math.log(r()))*Math.cos(2*Math.PI*r());
function annual(seed:string,id:string,B:number):Annual{
 const r=stream(seed,id,'X');
 return {B,A:G2.annual*normal(stream(seed,id,'A')),P:0,
 X:r()<G2.special?(r()<.5?1:-1)*(G2.specialMin+(G2.specialMax-G2.specialMin)*r()):0};
}
export function newYear(seed:string,initial:Record<string,number>,previous?:Year):Year{
 const ids=Object.keys(initial).sort(),n=ids.length||1;
 const mean=ids.reduce((s,i)=>s+initial[i]!,0)/n;
 let variance=previous?.variance??ids.reduce((s,i)=>s+(initial[i]!-mean)**2,0)/n;
 const fast=variance>G2.threshold**2,a=fast?G2.fast:G2.retention,sigma=fast?G2.fastNoise:G2.innovation;
 if(previous)variance=variance*a*a+sigma*sigma;
 const teams=Object.fromEntries(ids.map(id=>{
  const last=previous?.teams[id];
  const B=last?G2.mean+a*(last.B-G2.mean)+sigma*normal(stream(seed,id,'B')):initial[id]!;
  return [id,annual(seed,id,B)];
 }));
 return assignPeak({version:G2.version,seed,variance,teams},ids);
}
// Keep every annual draw except P. The candidate list changes only before season lock.
export function assignPeak(year:Year,pool:string[]):Year{
 const {seed}=year;
 const ids=[...new Set(pool)].filter(id=>Object.hasOwn(year.teams,id)).sort();
 const teams=Object.fromEntries(Object.entries(year.teams).map(([id,row])=>[id,{...row,P:0}]));
 const pick=stream(seed,'peak');
 if(ids.length&&pick()<G2.peakChance){
  ids.sort((a,b)=>teams[b]!.B-teams[a]!.B||hash(seed+a)-hash(seed+b));
  teams[ids[Math.floor(pick()*Math.min(G2.peakPool,ids.length))]!]!.P=G2.peakMin+(G2.peakMax-G2.peakMin)*pick();
 }
 return {...year,teams};
}
export function g2Config(entries:Entry[],seed:string,y:Year):SimulationConfig{
 const rows=Object.fromEntries(entries.map(({id,participantId:p})=>{
  const a=y.teams[p]??annual(y.seed,p,G2.mean);
  return [id,{...a,F:G2.form*normal(stream(seed,p,'F'))}];
 }));
 return {version:1,mode:'strength',ratings:Object.fromEntries(entries.map(e=>[e.id,rows[e.id]!.B])),
  form:{seed,active:true,g2:{version:G2.version,year:y.seed,stage:0,rows}}};
}
export function advanceG2(config:SimulationConfig,ids:string[],previous:SimulationConfig=config){
 const rule=config.form,g=rule?.g2,prev=previous.form?.g2;
 if(!rule||!g||!prev)return config;
 const stage=prev.stage+1,rows={...g.rows};
 for(const id of new Set(ids)){
  const row=prev.rows[id];
  if(row&&rows[id])rows[id]={...row,F:G2.rho*row.F+G2.noise*normal(stream(rule.seed,id,'stage',stage))};
 }
 return {...config,form:{...rule,g2:{...g,stage,rows}}};
}
export const offset=(r:State)=>r.A+r.P+r.X+r.F;
export const effective=(r:State)=>r.B+offset(r);
export const g2Odds=(a:number,b:number)=>1/(1+10**((b-a)/G2.scale));
export function matchSnapshot(t:Tournament,id?:string){
 const cfg=t.simulationConfig;
 if(!cfg?.form?.g2)return;
 if(t.template.id.startsWith('hybrid-double-')&&id&&!t.template.stages[0]!.rounds.some(r=>r.matchIds.includes(id)))
   return advanceG2(cfg,t.entries.map(e=>e.id)).form!.g2;
 return cfg.form.g2;
}
const finite=(v:number)=>Number.isFinite(v)&&Math.abs(v)<=10000;
function checkRows(rows:Record<string,Annual>,event:boolean){
 if(!rows||typeof rows!=='object'||Array.isArray(rows))throw Error('G2+ 队伍快照缺失');
 const peak=Object.values(rows).filter(r=>r.P!==0);
 if(peak.length>1||Object.values(rows).some(r=>![r.B,r.A,r.X,r.P].every(finite)
   ||(r.P!==0&&(r.P<G2.peakMin||r.P>G2.peakMax))||(r.X!==0&&(Math.abs(r.X)<G2.specialMin||Math.abs(r.X)>G2.specialMax))
   ||(event&&!finite((r as State).F))))throw Error('G2+ 实力分量无效');
}
export function checkYear(y:Year){
 if(!y||y.version!==G2.version||typeof y.seed!=='string'||!y.seed||!Number.isFinite(y.variance)||y.variance<0)throw Error('G2+ 年度快照无效');
 checkRows(y.teams,false);
}
export function checkSnapshot(g:Snapshot,ratings:Record<string,number>){
 if(!g||g.version!==G2.version||!g.year||typeof g.year!=='string'||!Number.isSafeInteger(g.stage)||g.stage<0)throw Error('G2+ 赛事快照无效');
 checkRows(g.rows,true);
 for(const id of Object.keys(ratings))if(!Object.hasOwn(g.rows,id)||g.rows[id]!.B!==ratings[id])throw Error('G2+ 基础实力不一致');
}
