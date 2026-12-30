import {periodsOf,type PeriodInfo} from './periods';
import {clamp,expected,triangle} from './form';

export const weights={'S+':2,S:1.5,A:1.25,B:1,C:.75,D:.4,'不计分':0};
export type Level=keyof typeof weights;
export type Mode='season'|'event'|'off';
export type Item={id:string;date:string;level:Level;half:number;manual:boolean;star?:boolean};
export type Season={stable?:true;opening?:Record<string,number>;g2?:import('./g2').Year;periods?:PeriodInfo[];id:string;name:string;closed:boolean;mode:Mode;ordered:boolean;items:Item[]};
export type League={id:string;name:string;initial:Record<string,number>;half:number;manual:boolean;form:boolean;seasons:Season[];lineage:string[]};
export type Result={score?:number[];games?:string[];a:string;b:string;y:number;bo:number;origin:'混合'|'模拟'|'手动';stage:string;match:string;offset:[number,number]};
export type Fact={g2?:import('./g2').Snapshot;retention?:"standard"|"compact"|"result";qualifiers?:{group:string;teams:string[]}[];id:string;name:string;date:string;family:'legacy'|'swiss'|'composed';done:boolean;locked:boolean;started:boolean;champ?:string;seed?:string;
  teams:{id:string;entry:string;name:string;r:number;form:number}[];results:Result[]};
export type Book={systems?:import('../ecosystem/model').System[];version:1|2;leagues:League[];archive:Fact[]};
export const newSeason=(n:number,mode:Mode='season'):Season=>({id:crypto.randomUUID(),name:'第 '+n+' 赛季',closed:false,mode,ordered:false,items:[]});
export const createLeague=(name:string):League=>({id:crypto.randomUUID(),name,initial:{},half:4,manual:false,form:true,seasons:[newSeason(1)],lineage:[]});
export const stableHalf=16;
export const halfOptions=(stable?:boolean)=>stable?Array.from({length:29},(_,i)=>i+4):[3,4,5,6,7,8];
export function stableLeague(name:string):League{
  const l=createLeague(name);
  l.half=stableHalf;
  l.seasons[0]!.stable=true;
  return l;
}
export function stableSeason(l:League):Season{
  const last=l.seasons.at(-1)!;
  return {...newSeason(l.seasons.length+1,last.mode==='off'?'off':'season'),stable:true,
    ...(last.g2?{opening:Object.fromEntries(Object.entries(last.g2.teams).map(([id,r])=>[id,clamp(r.B)]))}:{})};
}
const caps:Record<Level,number>={'S+':30,S:25,A:20,B:15,C:10,D:5,'不计分':0};
export const amplitude=(r:number,w:number)=>w?clamp(Math.round(20*w-(r-1500)/20),8,45):0;
export const initial=(l:League,id:string)=>Object.hasOwn(l.initial,id)?l.initial[id]!:1500;
export const seed=(l:League,id:string)=>l.id+'/'+id;
export type Change={adjustments?:{name:string;limit:number;weight:number;amount:number}[];name:string;before:number;decay:number;delta:number;weight:number;limit:number;natural:number;after:number;count:number};
export type Row={id:string;name:string;r:number;wins:number;count:number;titles:number;history:Change[]};
export function standings(league:League,facts:Map<string,Fact>){
  const table=new Map<string,Row>(),bases=new Map<string,Map<string,number>>();
  const pending=new Set<string>(),deferred=new Set<string>();
  const status=new Map<string,string>();
  let waiting=false;
  const carried=new Map<string,number>();
  const rating=(id:string)=>table.get(id)?.r??carried.get(id)??initial(league,id);
  for(const season of league.seasons){
    // Transfer only the locked base when leaving G2+, never its temporary bonuses.
    if(season.opening){
      for(const [id,start] of Object.entries(season.opening)){
        const row=table.get(id);
        carried.set(id,start);
        if(row&&row.r!==start){
          row.history.push({name:'转入稳定版 · 起始实力',before:row.r,after:start,count:0,delta:0,decay:0,natural:0,limit:0,weight:0});
          row.r=start;
        }
      }
    }
    const opening=new Map<string,number>();
    const played=new Map<string,{max:number;sum:number;n:number}>();
    function settle(row:Row,name:string,half:number,delta:number,count:number,draws:{key:string;name:string;weight:number}[]){
      const before=row.r;
      if(!opening.has(row.id))opening.set(row.id,before);
      const anchor=season.stable?opening.get(row.id)!:1500;
      let decay=half?(before-anchor)*(2**(-1/half)-1):0;
      if(season.stable){
        // Fade this season's run without reversing or amplifying a result.
        decay=delta>0?clamp(decay,-delta,0):delta<0?clamp(decay,0,-delta):0;
      }
      const result=clamp(before+decay+delta);
      // Per-event draws keep their original seeds. All use the same post-performance
      // rating so rearranging two events cannot change either draw's amplitude.
      const adjustments=draws.map(d=>{
        const limit=season.stable?clamp(Math.round(6*d.weight-(result-1500)/100),3,12):amplitude(result,d.weight);
        return {name:d.name,limit,weight:d.weight,amount:triangle(limit,'v1',league.id,d.key,row.id)};
      });
      const limit=adjustments.reduce((sum,a)=>sum+a.limit,0);
      const weight=adjustments[0]?.weight??0;
      row.r=clamp(result+adjustments.reduce((sum,a)=>sum+a.amount,0));
      row.history.push({name,before,decay,delta,weight,limit,natural:row.r-result,after:row.r,count,
        ...(adjustments.length>1?{adjustments}:{})});
    }
    for(const period of periodsOf(season)){
      const key=JSON.stringify([season.id,period.id]);
      const scoring=period.items.filter(it=>weights[it.level]>0);
      const missing=scoring.filter(it=>!facts.get(it.id)?.done);
      for(const it of missing)pending.add(it.id);
      if(waiting){
        for(const it of period.items)deferred.add(it.id);
        status.set(key,'等待前期结算');
        continue;
      }
      // Take every event's snapshot before changing even one team's rating.
      for(const it of period.items){
        const f=facts.get(it.id);
        if(f)bases.set(it.id,new Map(f.teams.map(t=>[t.id,rating(t.id)])));
      }
      if(period.hold&&!season.closed){status.set(key,'待统一结算');waiting=true;continue}
      if(!scoring.length){status.set(key,period.items.length?'不计分':'空时间段');continue}
      if(missing.length){
        status.set(key,'待完赛 '+(scoring.length-missing.length)+' / '+scoring.length);
        // Flat V1.1 histories skipped an unfinished standalone event. Preserve
        // that interpretation until the season is explicitly divided.
        if(season.periods)waiting=true;
        continue;
      }
      const changes=new Map<string,{delta:number;count:number;draws:{key:string;name:string;weight:number}[]}>();
      // Canonical accumulation also fixes floating point and tie-break ordering.
      scoring.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
      for(const item of scoring){
        const f=facts.get(item.id)!,w=weights[item.level],base=bases.get(f.id)!;
        const totals=new Map<string,{sum:number;n:number;wins:number}>();
        for(const m of f.results){
          if(item.manual&&m.origin!=='手动')continue;
          const change=(season.stable?10:24)*w*(m.y-expected(base.get(m.a)!,base.get(m.b)!,m.bo));
          for(const id of [m.a,m.b]){
            const v=totals.get(id)??{sum:0,n:0,wins:0};
            v.sum+=id===m.a?change:-change;v.n++;if((id===m.a?m.y:1-m.y)===1)v.wins++;
            totals.set(id,v);
          }
        }
        for(const t of f.teams){
          const v=totals.get(t.id);
          if(!v)continue;
          const row=table.get(t.id)??{id:t.id,name:t.name,r:base.get(t.id)!,count:0,wins:0,titles:0,history:[]};
          row.name=t.name;if(f.champ===t.id)row.titles++;
          row.count+=v.n;row.wins+=v.wins;table.set(t.id,row);
          const p=played.get(t.id)??{max:0,sum:0,n:0};
          p.sum+=w;p.n++;p.max=Math.max(p.max,w);played.set(t.id,p);
          const c=changes.get(t.id)??{delta:0,count:0,draws:[]};
          const cap=season.stable?caps[item.level]:60;
          c.delta+=clamp(v.sum/Math.max(1,Math.sqrt(v.n/4)),-cap,cap);
          c.count+=v.n;
          if(season.mode==='event')c.draws.push({key:'event/'+f.id,name:f.name,weight:w});
          changes.set(t.id,c);
        }
      }
      if(!changes.size){status.set(key,'无有效战绩');continue}
      status.set(key,'已结算');
      const name=period.name||scoring.map(it=>facts.get(it.id)!.name).join('、');
      for(const row of table.values()){
        const c=changes.get(row.id);
        if(season.stable&&!c)continue;
        settle(row,name,period.half,season.stable?clamp(c!.delta,-30,30):c?.delta??0,c?.count??0,c?.draws??[]);
      }
    }
    if(!waiting&&season.closed&&season.mode==='season'){
      for(const [id,p] of played)settle(table.get(id)!,season.name+' · 自然调整',0,0,0,
        [{key:'season/'+season.id,name:season.name,weight:.6*p.max+.4*p.sum/p.n}]);
    }
  }
  return {rating,table,bases,pending,deferred,status,ranking:[...table.values()].sort((a,b)=>b.r-a.r||b.wins-a.wins)};
}
