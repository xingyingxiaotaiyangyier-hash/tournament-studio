import {knockout,type Spec} from './plan';
import {largeKnockoutTemplate,shuffleWithSeed} from '../templates/large-knockout';
export const methods={random:'随机抽签',strength:'实力自动分档',pots:'手动分档',snake:'种子排序',manual:'手动安排',fixed:'固定落位',cross:'交叉落位',rank:'按成绩落位',tier:'分档抽签',wait:'晋级后手动安排'};
export type Placement={method:keyof typeof methods;seed?:number;count?:number;order?:number[];pots?:number[];locks?:number[];avoid?:number[][];region?:boolean;group?:boolean;history?:boolean;cross?:number};
export type Entrant={id:string;displayName:string;regionId?:string;regionName?:string};
export type DrawContext={teams:Entrant[];ratings:Record<string,number>;prev?:Spec;met?:string[][];performance?:number[]};
export const indices=(n:number)=>Array.from({length:n},(_,i)=>i);
export const isGroup=(s?:Spec)=>s?.kind==='group'||s?.kind==='gsl';
export const isOrder=(a:number[]|undefined,n:number):a is number[]=>Array.isArray(a)&&a.length===n&&new Set(a).size===n&&a.every(i=>Number.isInteger(i)&&i>=0&&i<n);
export const groupName=(i:number)=>String.fromCharCode(65+i);
export function nameAt(i:number,p?:Spec){
 if(!p)return '签位 '+(i+1);
 if(isGroup(p))return i<p.groups*p.take?groupName(i%p.groups)+(1+Math.floor(i/p.groups)):'直邀 '+(i+1-p.groups*p.take);
 return '晋级 '+(i+1);
}
export function validatePlacement(p:Placement,n:number){
 if(!p||typeof p!=='object'||!Object.hasOwn(methods,p.method)||Object.keys(p).some(k=>!['method','seed','count','order','pots','locks','avoid','region','group','history','cross'].includes(k)))throw Error('无效的席位规则');
 if(p.seed!==undefined&&(!Number.isInteger(p.seed)||p.seed<0||p.seed>0xffffffff))throw Error('抽签种子无效');
 if([p.order,p.pots].some(a=>a!==undefined&&!isOrder(a,n))||[p.region,p.group,p.history].some(x=>x!==undefined&&typeof x!=='boolean')||
   p.count!==undefined&&(!Number.isInteger(p.count)||p.count<2||p.count>n)||p.cross!==undefined&&![0,1,2].includes(p.cross)||
   p.locks!==undefined&&(!Array.isArray(p.locks)||(!p.order&&p.locks.length>0)||new Set(p.locks).size!==p.locks.length||p.locks.some(i=>!indices(n).includes(i)))||
   p.avoid!==undefined&&(!Array.isArray(p.avoid)||p.avoid.some(a=>!Array.isArray(a)||a.length!==2||a[0]===a[1]||a.some(i=>!indices(n).includes(i)))))throw Error('签位与参赛名单不符，请重新设置。');
}
// Blocks are the real seed numbers used by each first match or group, never visual row numbers.
export function blocks(s:Spec,n:number):number[][]{
 if(isGroup(s))return indices(s.groups).map(g=>indices(n).filter(i=>i%s.groups===g));
 if(s.kind==='swiss')return indices(n/2).map(i=>[i,n-1-i]);
 const template=s.kind==='single'&&s.classic&&[16,32].includes(n)?largeKnockoutTemplate(n===16?'16':'32',0):knockout(n,s);
 const matches=template.matches.filter(m=>m.sources.every(x=>x.kind==='seed')).map(m=>m.sources.map(x=>x.kind==='seed'?x.seed-1:-1));
 return [...matches,...indices(n).filter(i=>!matches.flat().includes(i)).map(i=>[i])];
}
export function tiers(p:Placement,c:DrawContext){
 const n=c.teams.length,ids=indices(n);
 if(p.method==='pots'&&p.pots)return p.pots;
 if(p.method==='strength')ids.sort((i,j)=>(c.ratings[c.teams[j]!.id]??1500)-(c.ratings[c.teams[i]!.id]??1500));
 return ids;
}
export function solver(s:Spec,p:Placement,c:DrawContext){
 const {teams,prev}=c,n=teams.length,ids=indices(n),b=blocks(s,n);
 validatePlacement(p,n);
 const g=isGroup(prev)?prev!.groups:0,qualified=g*(prev?.take??0);
 const tiered=['tier','strength','pots'].includes(p.method),k=p.count??2,ranking=tiers(p,c);
 const tier=ids.map(i=>Math.floor(ranking.indexOf(i)*k/n));
 const seen=new Set<string>();
 for(const pair of c.met??[]){seen.add(JSON.stringify(pair));seen.add(JSON.stringify(pair.slice().reverse()))}
 function conflict(t:number,others:number[],size:number){
   const a=teams[t]!;
   for(const j of others){
     const m=teams[j]!;
     if(p.region&&a.regionId&&a.regionId===m.regionId)return '同赛区 · '+a.displayName+' / '+m.displayName;
     if(p.group&&g&&j<qualified&&t<qualified&&j%g===t%g)return '来自同一小组';
     if(p.history&&seen.has(JSON.stringify([a.id,m.id])))return '此前已交手';
     if(p.avoid?.some(pair=>pair.includes(t)&&pair.includes(j)))return '指定队伍相遇';
   }
   if(tiered&&others.filter(i=>tier[i]===tier[t]).length>=Math.ceil(size/k))return '同档队伍过多';
   return '';
 }
 function check(a:number[]){
   if(!isOrder(a,n))return '席位缺失或重复';
   for(const [i,slots] of b.entries()){
     const others:number[]=[];
     for(const slot of slots){
       const t=a[slot]!,why=conflict(t,others,slots.length);
       if(why)return (isGroup(s)?groupName(i)+' 组':'对阵 '+(i+1))+' · '+why;
       others.push(t);
     }
   }
   return '';
 }
 function generate(seed:number){
   seed=p.seed??seed;
   const flat=b.flat();
   const native=(slots:number[])=>{const r=ids.slice();flat.forEach((x,j)=>r[x]=slots[j]!);return r};
   if(p.method==='cross'){
     if(g===4&&n===8&&qualified===8){
       const pair=[[1,0,3,2],[2,3,0,1],[3,2,1,0]][p.cross??0]!;
       return native(pair.flatMap((x,i)=>[i,x+4]));
     }
     if(n%2===0)return native(indices(n/2).flatMap(i=>[i,n/2+(i+(qualified===n?1:0))%(n/2)]));
   }
   if(p.method==='rank')return c.performance??ids;
   if(['manual','wait','fixed'].includes(p.method))return p.order??ids;
   const result=ids.map(i=>p.locks?.includes(i)?p.order![i]!:-1);
   const initial=ids.filter(i=>!result.includes(i));
   const bySeed=p.method==='snake';
   const col=indices(Math.max(...b.map(x=>x.length))).flatMap(j=>(j%2&&bySeed?b.slice().reverse():b).flatMap(a=>a[j]===undefined?[]:[a[j]]));
   const slots=col.filter(x=>result[x]===-1);
   const group=ids.map(i=>b.findIndex(a=>a.includes(i)));
   let attempts=0;
   function fill(pos:number,rest:number[]):boolean{
     if(!rest.length)return true;
     if(++attempts>12000)return false;
     const slot=slots[pos]!,set=b[group[slot]!]!,used=set.map(i=>result[i]!).filter(i=>i>=0);
     const candidates=bySeed?rest.slice():shuffleWithSeed(rest,(seed+Math.imul(attempts,2654435761))>>>0);
     if(tiered)candidates.sort((i,j)=>tier[i]!-tier[j]!);
     const equal=new Set<string>();
     for(const t of candidates){
       const tag=p.history||p.avoid?.length?t+'':JSON.stringify([p.group&&g&&t<qualified?t%g:-1,p.region?teams[t]!.regionId:null,tiered?tier[t]:0]);
       if(equal.has(tag)||conflict(t,used,set.length))continue;
       equal.add(tag);result[slot]=t;
       if(fill(pos+1,rest.filter(i=>i!==t)))return true;
       result[slot]=-1;
     }
     return false;
   }
   if(!fill(0,initial))throw Error('未找到符合限制的签位，请检查锁定位置、分档和规避条件。');
   return result;
 }
 return {check,generate,blocks:b};
}
