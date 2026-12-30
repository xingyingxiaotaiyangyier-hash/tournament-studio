import { PART } from './partitions';
import { guardedSet, type WriteStorage } from './storageGate';
import { WorkspaceCapacityError } from './workspaceCodec';

// Only the live controllers use this path. Imports and recovery still run full
// validation. A shared record is reusable only after validation and deep freeze.
type Packed={raw:string; bytes:number};
const enc=new TextEncoder();
const records=new WeakMap<object,Packed>();
const frozen=new WeakSet<object>();
function immutable(value:object){
  // JSON trees contain no cycles. Reuse only roots already frozen by this owner.
  const stack=[value];
  while(stack.length){
    const node=stack.pop()!;
    if(frozen.has(node))continue;
    for(const child of Object.values(node))if(child&&typeof child==='object')stack.push(child);
    Object.freeze(node);
  }
  frozen.add(value);
  for(const key of fields){
    const items=(value as Record<string,unknown>)[key];
    if(Array.isArray(items))for(const event of items)frozen.add(event);
  }
}
export function isCommitted(value:object){return frozen.has(value)}
function pack(value:object){
  const hit=records.get(value);
  if(hit)return hit;
  const raw=JSON.stringify(value);
  const result={raw,bytes:enc.encode(raw).length};
  if(frozen.has(value))records.set(value,result);
  return result;
}
const primed=new Map<string,{raw:string;parts:Map<string,string>}>();
export function primeRecords(key:string,raw:string,parts:Map<string,string>){
  primed.set(key,{raw,parts});
}
const fields=['tournaments','events','composedEvents','groupStages'];
type PartChange={before:string|null;after:string; index:string;changed:Map<string,string|null>};
const transactions=new WeakMap<object,Map<string,PartChange>>();
export function staged(port:object,key:string){return transactions.get(port)?.get(key)}
const lengths=new Map<string,Packed>();
export function storedBytes(raw:string|null){
  if(!raw)return 0;
  for(const saved of lengths.values())if(raw===saved.raw)return saved.bytes;
  return enc.encode(raw).length;
}
export function checkLiveSize(bytes:number){
  if(bytes>128*1024*1024)throw new WorkspaceCapacityError('活动工作区已达 128 MiB，请先归档已结束赛事。');
}
export class LiveWorkspace<T extends object>{
  private last?:{raw:string|null;state:T};
  constructor(private key:string,private decode:(raw:string|null)=>T){}
  read(raw:string|null):T{
    if(this.last?.raw===raw)return this.last.state;
    const state=this.decode(raw);
    immutable(state);
    const cached=primed.get(this.key);
    if(cached?.raw===raw){
      primed.delete(this.key);
      const snapshot=state as Record<string,unknown>;
      for(const field of fields){
        const list=snapshot[field];
        if(!Array.isArray(list))continue;
        for(const event of list){
          const text=cached.parts.get(PART+this.key+'/'+field+'/'+event.id);
          if(text)records.set(event,{raw:text,bytes:enc.encode(text).length});
        }
      }
    }
    if(raw)lengths.set(this.key,{raw,bytes:enc.encode(raw).length});
    this.last={raw,state};
    return state;
  }
  // Metadata is always checked, including parent IDs and cross-record references.
  save(port:WriteStorage,before:string|null,candidate:T,
    validate:(state:T,unchanged:WeakSet<object>)=>void,protect:(old:T,next:T)=>void){
    if(port.getItem(this.key)!==before)throw Error('存档已变化，请刷新后重试。');
    const prev=this.read(before);
    const previous=prev as Record<string,unknown>;
    const source=candidate as Record<string,unknown>;
    const index:Record<string,unknown>=Object.create(null);
    const normalized:Record<string,unknown>=Object.create(null);
    const changed=new Map<string,string|null>(),unchanged=new WeakSet<object>();
    const fragments:string[]=[];
    let bytes=2;
    for(const field of fields){
      const old=previous[field];
      if(Array.isArray(old))for(const e of old)changed.set(PART+this.key+'/'+field+'/'+e.id,null);
    }
    for(const [field,value] of Object.entries(source)){
      if(value===undefined)continue;
      const property=JSON.stringify(field)+':';
      bytes+=enc.encode(property).length+(fragments.length?1:0);
      if(fields.includes(field)&&Array.isArray(value)){
        const old=new Set((previous[field]??[]) as object[]);
        const ids:string[]=[],chunks:string[]=[];
        bytes+=2+Math.max(0,value.length-1);
        normalized[field]=value.map(e=>{
          const part=pack(e);
          const same=old.has(e);
          const event=same?e:JSON.parse(part.raw);
          const id=PART+this.key+'/'+field+'/'+event.id;
          if(same){unchanged.add(e);changed.delete(id)}
          else {changed.set(id,part.raw);records.set(event,part)}
          ids.push(id);chunks.push(part.raw);bytes+=part.bytes;
          return event;
        });
        index[field]=ids;
        fragments.push(property+'['+chunks.join(',')+']');
      }else{
        const raw=JSON.stringify(value);
        bytes+=enc.encode(raw).length;
        index[field]=normalized[field]=JSON.parse(raw);
        fragments.push(property+raw);
      }
    }
    checkLiveSize(bytes);
    const state=normalized as T;
    validate(state,unchanged);
    protect(prev,state);
    const raw='{'+fragments.join(',')+'}';
    if(port.getItem(this.key)!==before)throw Error('存档已变化，请刷新后重试。');
    guardedSet(port,this.key,raw);
    const writes=transactions.get(port)??new Map<string,PartChange>();
    writes.set(this.key,{before,after:raw,index:'TS2:'+JSON.stringify(index),changed});
    transactions.set(port,writes);
    // The owner installs the returned snapshot only after the IDB commit.
    immutable(state);
    return {state,raw,bytes};
  }
  accept(saved:{state:T;raw:string;bytes:number}){
    this.last=saved;
    lengths.set(this.key,{raw:saved.raw,bytes:saved.bytes});
  }
}
