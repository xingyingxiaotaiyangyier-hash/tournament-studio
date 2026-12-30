import {primeCard,resetCards,card,type FlowCard} from '../flow/cardCache';
import {flowSummary} from '../flow/engine';
import {staged,primeRecords} from './liveWorkspace';
import { CIRCUITS,PART,splitRecords,expandRecords } from './partitions';
import { enableDatabaseEncoding } from './workspaceCodec';
import { TEAM_PRESET_KEY, parseTeamPresets } from '../application/teamPresets';
import { WRITE_LOCK, readAuthority, setCoreAuthority } from './compatibility';
import { decodeWorkspace } from './storage';
import { decodeMultiStageWorkspace } from './multiStageStorage';
import { IMPORT_JOURNAL_KEY, MIGRATION_JOURNAL_KEY, MULTISTAGE_KEY, TEAM_DELETION_JOURNAL_KEY, WORKSPACE_KEY, type GateStorage } from './storageGate';

const keys = [WORKSPACE_KEY, MULTISTAGE_KEY, TEAM_PRESET_KEY, IMPORT_JOURNAL_KEY, MIGRATION_JOURNAL_KEY, TEAM_DELETION_JOURNAL_KEY];
// New preferences live in IndexedDB only. Keep legacy-source keys stable across upgrades.
export const RETENTION_KEY='ts.retention.147';
export const FLOW_PRESETS_KEY='ts.flow.presets.1';
const revisionKey = 'revision';
const sourceKey = 'legacy-source';
const store = 'records';
let db: IDBDatabase;
let version = -1;
let values = new Map<string,string>();
let channel: BroadcastChannel;
const partitioned=new Set<string>();

export const coreReader = { getItem(key:string) { if (version < 0) throw Error('核心存储尚未加载'); return values.get(key) ?? null; } };

async function open() {
  return new Promise<IDBDatabase>((resolve,reject)=>{
    const r = indexedDB.open('tournament-studio-core',2);
    r.onupgradeneeded = () => { if(!r.result.objectStoreNames.contains(store))r.result.createObjectStore(store); };
    r.onblocked = ()=>reject(Error('请关闭其他旧版赛事窗口后重新打开。'));
    r.onerror = () => reject(r.error);
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); resolve(r.result); };
  });
}

let desktopSource:number|undefined;
async function oldRevision(){
 return new Promise<number>((resolve,reject)=>{
   const req=db.transaction(store).objectStore(store).get(revisionKey);
   req.onsuccess=()=>resolve(Number(req.result??-1));req.onerror=()=>reject(req.error);
 });
}
async function checkSource(){
 if(desktopSource!==undefined&&await oldRevision()!==desktopSource)throw Error('旧版写入了新的存档。已停止写入，请先分别备份两个版本后再合并。');
}
export function expandSnapshot(result:Map<string,string>,prime=false){
 for(const key of [WORKSPACE_KEY,MULTISTAGE_KEY]){
  const raw=result.get(key);
  if(!raw)continue;
  if(prime&&raw.startsWith('TS2:'))partitioned.add(key);
  const parts=new Map<string,string>();
  const expanded=expandRecords(key,raw,result,parts);
  result.set(key,expanded);
  if(prime&&parts.size)primeRecords(key,expanded,parts);
 }
 for(const key of result.keys())if(key.startsWith(PART))result.delete(key);
 return result;
}
function original(): Promise<Map<string,string>> {
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(store,'readonly'), result=new Map<string,string>();
    const source=tx.objectStore(store);
    const ids=source.getAllKeys(),data=source.getAll();
    tx.oncomplete=()=>{
      try{
        ids.result.forEach((key,i)=>result.set(String(key),data.result[i]));
        resolve(result);
      }catch(error){reject(error)}
    };
    tx.onabort=()=>reject(tx.error);
  });
}

async function snapshot(){
 if(desktopSource!==undefined){
   await checkSource();
   const loaded=await window.StudioVault!.load();
   resetCards();
   for(const [key,raw,info] of loaded as [string,string,FlowCard?][])if(key.includes('/composedEvents/')&&info)primeCard(raw,info);
   return expandSnapshot(new Map(loaded),true);
 }
 return expandSnapshot(await original(),true);
}
function summaries(rows:Map<string,string|null>){
 const result:[string,FlowCard][]=[];
 for(const [key,value] of rows)if(key.startsWith(PART+MULTISTAGE_KEY+'/composedEvents/')&&value){
   const event=JSON.parse(value);
   if(event.kind==='flow-event')result.push([key,card(flowSummary(event))]);
 }
 return result;
}
async function migrateDesktop(){
 const vault=window.StudioVault;
 if(!vault||desktopSource!==undefined)return;
 const rows=await original(),before=expandSnapshot(new Map(rows));
 const w=before.get(WORKSPACE_KEY)??null,m=before.get(MULTISTAGE_KEY)??null;
 if(w!==coreReader.getItem(WORKSPACE_KEY)||m!==coreReader.getItem(MULTISTAGE_KEY))throw Error('迁移前存档有变化，已停止');
 // Do not make a damaged source authoritative. Keep the original IDB records untouched.
 decodeWorkspace(w);decodeMultiStageWorkspace(m);
 await vault.migrate([...rows],summaries(rows));
 desktopSource=Number(rows.get(revisionKey));
 await checkSource();
}
function commit(expected:number, changes:Map<string,string|null>,port?:GateStorage) {
  const writes=new Map(changes);
  for(const key of [WORKSPACE_KEY,MULTISTAGE_KEY]){
    if(!changes.has(key))continue;
    const before=values.get(key),after=changes.get(key);
    const patch=port&&staged(port,key);
    if(patch&&partitioned.has(key)&&before===patch.before&&after===patch.after){
      writes.set(key,patch.index);
      for(const [id,text] of patch.changed)writes.set(id,text);
      continue;
    }
    const old=before?splitRecords(key,before):new Map<string,string>();
    const next=after?splitRecords(key,after):new Map<string,string>();
    for(const [id,text] of next)if(id===key || old.get(id)!==text || !partitioned.has(key))writes.set(id,text);
    for(const id of old.keys())if(!next.has(id))writes.set(id,null);
  }
  if(desktopSource!==undefined){
    writes.set(revisionKey,String(expected+1));
    return checkSource().then(()=>window.StudioVault!.save(expected,[...writes],summaries(writes))).then(()=>{});
  }
  return new Promise<void>((resolve,reject)=>{
    const tx=db.transaction(store,'readwrite'), records=tx.objectStore(store);
    const read=records.get(revisionKey);
    let conflict=false;
    read.onsuccess=()=>{
      if(read.result!== (expected<0?undefined:String(expected))){conflict=true;tx.abort();return;}
      for(const [key,value] of writes) {
        if(value===null) records.delete(key); else records.put(value,key);
      }
      records.put(String(expected+1),revisionKey);
    };
    tx.onabort=()=>reject(conflict?Error('其他窗口已保存，当前操作未写入。请刷新核对。'):tx.error??Error('核心存储事务中断'));
    tx.oncomplete=()=>resolve();
  });
}

const legacySource=()=>JSON.stringify(keys.map(key=>localStorage.getItem(key)));
async function digest(source:string) {
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source));
  return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
}
async function matchesSource(receipt:string|undefined) {
  const source=legacySource();
  return receipt?.startsWith('sha256:') ? receipt==='sha256:'+await digest(source) : receipt===source;
}
function install(records:Map<string,string>){
  const n=records.get(revisionKey);
  if(n===undefined || !/^\d+$/.test(n) || !Number.isSafeInteger(Number(n))) throw Error('核心存储缺少有效版本');
  if(Number(n)<version)return;
  version=Number(n); values=records;
}

export async function initializeCore(approvedDigest?:string) {
  await navigator.locks.request(WRITE_LOCK, async()=>{
    db=await open();
    desktopSource=(await window.StudioVault?.status())?.source;
    let records=await snapshot();
    const authority=await readAuthority(), source=legacySource();
    const pendingDigest = typeof authority==='string' && authority.startsWith('core-quarantine:') ? authority.slice('core-quarantine:'.length) : undefined;
    if(!records.size){
      if(authority!==undefined && authority!=='core-preparing' && !pendingDigest)throw Error('已有迁移标记，但目标库为空，请核对来源。');
      const [workspace,multi,presets,...journals]=JSON.parse(source) as (string|null)[];
      if(journals.some(v=>v!==null))throw Error('旧存储仍有未完成事务，已暂停。');
      const changes=new Map<string,string>();
      const approval=pendingDigest??approvedDigest;
      if(approval!==undefined){
        const fingerprint=await digest(source);
        if(approval!==fingerprint || (approvedDigest!==undefined && approvedDigest!==approval))throw Error('授权的旧存储摘要不匹配。');
        let invalid=false;
        try{decodeWorkspace(workspace??null);}catch{invalid=true;}
        if(!invalid)throw Error('旧工作区可解码，此隔离授权不适用。');
        await setCoreAuthority(`core-quarantine:${fingerprint}`);
        changes.set(sourceKey,'sha256:'+fingerprint);
        changes.set('initialization-receipt',JSON.stringify({version:1,method:'empty-initialization',legacyDisposition:'quarantined-not-migrated',legacyKeys:keys.filter((_,i)=>JSON.parse(source)[i]!==null),sourceSha256:fingerprint,at:new Date().toISOString()}));
      }else{
        const w=decodeWorkspace(workspace??null), m=decodeMultiStageWorkspace(multi??null), p=parseTeamPresets(presets??null);
        if(w.participants.length||w.regions?.length||w.tournaments.length||w.registration.some(Boolean)||m.events.length||m.groupStages?.length||m.composedEvents?.length||p.favoriteTeams.length||p.presets.length)
          throw Error('旧存储仍有数据，已暂停空库初始化。');
        await setCoreAuthority('core-preparing');
        changes.set(sourceKey,source);
        changes.set('initialization-receipt',JSON.stringify({version:1,method:'empty-initialization',legacyDisposition:'empty',at:new Date().toISOString()}));
      }
      if(legacySource()!==source)throw Error('准备迁移期间旧存储已变化。');
      await commit(-1,changes);
      records=await snapshot();
    } else if(authority!=='core-preparing' && authority!=='core-active' && !pendingDigest)throw Error('现有核心库与迁移标记不一致。');
    if(!await matchesSource(records.get(sourceKey)))throw Error('旧存储与迁移来源不一致，已暂停。');
    install(records);
    enableDatabaseEncoding();
    if(authority!=='core-active')await setCoreAuthority('core-active');
    await migrateDesktop();
    channel=new BroadcastChannel('tournament-studio-core-updates');
    channel.onmessage=async()=>{ const next=await snapshot(); if(Number(next.get(revisionKey))>version){install(next);window.dispatchEvent(new StorageEvent('storage'));} };
  });
}

// Business validation can await outside IDB. The transaction rechecks the
// captured revision before changing any records; success follows oncomplete.
export async function writeCore<T>(operation:(port:GateStorage)=>T|Promise<T>):Promise<T>{
  if(version<0||!await matchesSource(values.get(sourceKey)))throw Error('旧存储已变化或新库尚未就绪，已停止写入。');
  const expected=version, base=values, changes=new Map<string,string|null>();
  const ensureKey=(key:string)=>{if(key!==RETENTION_KEY&&key!==CIRCUITS&&key!==FLOW_PRESETS_KEY&&!keys.includes(key))throw Error('未知存储键');};
  const port:GateStorage={
    getItem(key){ensureKey(key);return changes.has(key)?changes.get(key)!:base.get(key)??null;},
    setItem(key,value){ensureKey(key);changes.set(key,value);},
    removeItem(key){ensureKey(key);changes.set(key,null);}
  };
  const result=await operation(port);
  if(!await matchesSource(base.get(sourceKey)))throw Error('旧存储已变化，已停止写入。');
  await commit(expected,changes,port);
  for(const k of [WORKSPACE_KEY,MULTISTAGE_KEY])if(changes.has(k))partitioned.add(k);
  const next=new Map(base);
  for(const [k,v] of changes){if(v===null)next.delete(k);else next.set(k,v);}
  next.set(revisionKey,String(expected+1));install(next);channel.postMessage(expected+1);
  if(changes.has(CIRCUITS))window.dispatchEvent(new Event(CIRCUITS));
  return result;
}
