import {validateSystem} from '../ecosystem/model';
import {useMemo,useSyncExternalStore} from 'react';
import {coreReader} from '../infrastructure/coreDatabase';
import {CIRCUITS} from '../infrastructure/partitions';
import {guardedSet,type WriteStorage} from '../infrastructure/storageGate';
import {exportUnifiedBackup,parseUnifiedBackup,MAX_UNIFIED_BYTES} from '../infrastructure/unifiedBackup';
import {checkYear,checkSnapshot} from './g2';
import {weights,type Book} from './league';
import type {Workspace} from '../domain/models';
import type {MultiStageWorkspace} from '../domain/swissEvent';

const valid=(id:string)=>typeof id==='string'&&!!id.trim();
function check(ok:unknown){if(!ok)throw Error('系列赛数据无效或版本不兼容。')}
function unique(ids:string[]){check(ids.every(valid)&&new Set(ids).size===ids.length)}
const score=(r:number)=>Number.isFinite(r)&&r>=0&&r<=3000;
const half=(n:number,stable?:boolean)=>Number.isInteger(n)&&(stable?n>=4&&n<=32:n>=3&&n<=8);
export function validate(b:Book){
  check((b.version===1||b.version===2)&&Array.isArray(b.leagues)&&Array.isArray(b.archive));
  if(b.systems){
    unique(b.systems.map(s=>s.id));
    for(const s of b.systems){
      validateSystem(s);check(b.leagues.some(l=>l.id===s.league&&l.seasons.some(y=>y.id===s.season)));
    }
  }
  unique(b.leagues.map(l=>l.id));unique(b.archive.map(f=>f.id));
  for(const l of b.leagues){
    check(valid(l.name)&&half(l.half,l.seasons.at(-1)?.stable)&&typeof l.manual==='boolean'&&typeof l.form==='boolean'&&l.seasons.length);
    check(typeof l.initial==='object'&&!Array.isArray(l.initial)&&Object.values(l.initial).every(score));
    unique(l.lineage);unique(l.seasons.map(s=>s.id));unique(l.seasons.flatMap(s=>s.items.map(i=>i.id)));
    for(const s of l.seasons){
      check(s.stable===undefined||s.stable===true&&s.g2===undefined&&s.mode!=='event');
      if(s.opening!==undefined)check(s.stable&&!!s.opening&&typeof s.opening==='object'&&!Array.isArray(s.opening)&&Object.values(s.opening).every(score));
      if(s.g2!==undefined){checkYear(s.g2);check(s.g2.seed===l.id+'/'+s.id)}
      check(valid(s.name)&&typeof s.ordered==='boolean'&&s.closed===(s!==l.seasons.at(-1))&&['season','event','off'].includes(s.mode));
      if(s.periods!==undefined){
        check(b.version===2&&s.ordered&&Array.isArray(s.periods));
        unique(s.periods.map(p=>p.id));
        let offset=0;
        for(const p of s.periods){
          check(typeof p.name==='string'&&p.name.length<=60&&half(p.half,s.stable)&&Number.isSafeInteger(p.size)&&p.size>=0&&p.size<=s.items.length-offset);
          for(let i=0;i<p.size;i++)check(s.items[offset++]?.half===p.half);
        }
        check(offset===s.items.length);
      }
      for(const i of s.items)check(half(i.half,s.stable)&&typeof i.manual==='boolean'&&Object.hasOwn(weights,i.level)&&Number.isFinite(Date.parse(i.date)));
    }
  }
  for(const f of b.archive){
    check(f.retention===undefined||['standard','compact','result'].includes(f.retention));
    check(f.done===true&&valid(f.name)&&Number.isFinite(Date.parse(f.date))&&['legacy','swiss','composed'].includes(f.family));
    const ids=f.teams.map(t=>t.id);unique(ids);
    if(f.qualifiers!==undefined){
      check((f.family==='composed'||f.family==='swiss')&&f.champ===undefined&&f.results.length>0&&Array.isArray(f.qualifiers)&&f.qualifiers.length>0);
      unique(f.qualifiers.map(g=>g.group));
      check(f.qualifiers.every(g=>Array.isArray(g.teams)&&g.teams.length>0&&g.teams.every(id=>ids.includes(id))));
      const qualifiers=f.qualifiers.flatMap(g=>g.teams);
      unique(qualifiers);
      if(f.family==='swiss'){
        const required=ids.length===8?2:3;
        check([8,16].includes(ids.length)&&qualifiers.length===ids.length/2);
        for(const id of ids){
          const wins=f.results.filter(r=>r.a===id&&r.y===1||r.b===id&&r.y===0).length;
          const losses=f.results.filter(r=>r.a===id&&r.y===0||r.b===id&&r.y===1).length;
          if(qualifiers.includes(id))check(wins===required&&losses<required&&
            f.qualifiers.some(g=>g.group===wins+' 胜 '+losses+' 负'&&g.teams.includes(id)));
          else check(losses===required&&wins<required);
        }
      }
    }else check(ids.includes(f.champ!));
    if(f.g2!==undefined)checkSnapshot(f.g2,Object.fromEntries(f.teams.map(t=>[t.entry,t.r])));
    const validOffset=(v:number)=>f.g2?Number.isFinite(v)&&Math.abs(v)<50000:Number.isInteger(v)&&Math.abs(v)<=60;
    check(f.teams.every(t=>valid(t.name)&&(f.g2?Number.isFinite(t.r):score(t.r))&&validOffset(t.form)));
    check(f.results.every(m=>(m.score===undefined||Array.isArray(m.score)&&m.score.length===2&&m.score.every(Number.isFinite))&&(m.games===undefined||Array.isArray(m.games)&&m.games.every(v=>typeof v==='string'))&&ids.includes(m.a)&&ids.includes(m.b)&&m.a!==m.b&&[0,.5,1].includes(m.y)&&
      Number.isSafeInteger(m.bo)&&m.bo>0&&m.bo<=999&&m.bo%2===1&&['混合','手动','模拟'].includes(m.origin)&&
      Array.isArray(m.offset)&&m.offset.length===2&&m.offset.every(validOffset)));
  }
  return b;
}
export function decodeBook(raw:string|null):Book{return raw===null?{version:1,leagues:[],archive:[]}:validate(JSON.parse(raw))}
export function currentRaw(){return coreReader.getItem(CIRCUITS)}
function subscribe(cb:()=>void){
  window.addEventListener('storage',cb);window.addEventListener(CIRCUITS,cb);
  return ()=>{window.removeEventListener('storage',cb);window.removeEventListener(CIRCUITS,cb)};
}
export function useBook(){
  const raw=useSyncExternalStore(subscribe,currentRaw);
  return useMemo(()=>({raw,book:decodeBook(raw)}),[raw]);
}
function versioned(book:Book):Book{
  return book.leagues.some(l=>l.seasons.some(s=>s.periods))?{...book,version:2}:book;
}
export function writeBook(port:WriteStorage,raw:string|null,b:Book){
  if(port.getItem(CIRCUITS)!==raw)throw Error('系列赛已变化，请重新预览。');
  const text=JSON.stringify(validate(versioned(b)));
  if(new Blob([text]).size>128*1024*1024)throw Error('系列赛档案超过 128 MiB，请分开保存。');
  if(text!==raw&&(raw!==null||b.leagues.length||b.archive.length))guardedSet(port,CIRCUITS,text);
}
const format='tournament-studio-series';
export function bundle(w:Workspace,m:MultiStageWorkspace,b=decodeBook(currentRaw()),at?:string){
  const data=exportUnifiedBackup(w,m,at);
  if(!b.leagues.length&&!b.archive.length)return data;
  const book=validate(versioned(b));
  const text=JSON.stringify({format,version:book.version,book,workspace:JSON.parse(data)});
  if(new Blob([text]).size>MAX_UNIFIED_BYTES)throw Error('统一备份超过 256 MiB，请先分届导出。');
  return text;
}
export function parseBundle(text:string){
  const obj=JSON.parse(text.replace(/^\uFEFF/,''));
  if(obj?.format!==format)return {book:decodeBook(null),data:parseUnifiedBackup(text)};
  check((obj.version===1||obj.version===2)&&obj.version===obj.book?.version);
  return {book:validate(obj.book),data:parseUnifiedBackup(JSON.stringify(obj.workspace))};
}
export function mergeBook(local:Book,file:Book,restore:string[]=[]){
  const leagues=new Map(local.leagues.map(l=>[l.id,l]));
  const archive=new Map(file.archive.map(f=>[f.id,f]));
  for(const f of local.archive)archive.set(f.id,f);
  for(const id of restore)archive.delete(id);
  const kept:string[]=[],updated:string[]=[];
  for(const l of file.leagues){
    const cur=leagues.get(l.id);
    if(!cur)leagues.set(l.id,l);
    else if(cur.lineage.length<l.lineage.length&&cur.lineage.every((v,i)=>v===l.lineage[i])){
      updated.push(l.name);leagues.set(l.id,l);
    }else if(JSON.stringify(l)!==JSON.stringify(cur))kept.push(l.name);
  }
  const systems=new Map(local.systems?.map(s=>[s.id,s]));
  for(const s of file.systems??[]){
    if(!systems.has(s.id)&&leagues.get(s.league)?.seasons.some(y=>y.id===s.season))systems.set(s.id,s);
    else if(JSON.stringify(systems.get(s.id))!==JSON.stringify(s))kept.push(s.name+' · 赛事体系');
  }
  return {kept,updated,book:validate({...(systems.size?{systems:[...systems.values()]}:{}),version:local.version===2||file.version===2?2:1,leagues:[...leagues.values()],archive:[...archive.values()]})};
}
