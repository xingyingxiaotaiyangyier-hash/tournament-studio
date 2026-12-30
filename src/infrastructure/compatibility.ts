// Separate from the future tournament database. A missing record means legacy writes are allowed.
export const WRITE_LOCK = 'tournament-studio-storage-write';
export const CONTROL_DB = 'tournament-studio-compatibility-v1';
export const NOTICE = 'tournament-studio-compatibility';
let opening: Promise<IDBDatabase> | undefined;
function database() {
  if (!opening) opening = new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open(CONTROL_DB,1);
    req.onupgradeneeded=()=>{req.result.createObjectStore('authority');req.result.createObjectStore('drafts',{keyPath:'id'})};
    req.onsuccess=()=>{const db=req.result;db.onversionchange=()=>{db.close();opening=undefined};resolve(db)};
    req.onerror=()=>reject(req.error);
  }).catch((e)=>{opening=undefined;throw e});
  return opening;
}
async function request<T>(store:string,mode:IDBTransactionMode,fn:(s:IDBObjectStore)=>IDBRequest<T>):Promise<T>{
  const db=await database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(store,mode),req=fn(tx.objectStore(store));
    tx.oncomplete=()=>resolve(req.result);tx.onabort=()=>reject(tx.error??new Error('存储事务中断'));
  });
}
export async function assertCompatibleWriter(){
  if(await request('authority','readonly',s=>s.get('migration'))!==undefined)
    throw Error('此版本已停写。请保留草稿并刷新，重新核对赛事状态。');
}
// Coordinator interface only. No production UI calls this function.
export async function freezeCompatibleWriters(){
  await navigator.locks.request(WRITE_LOCK,async()=>{
    await request('authority','readwrite',s=>s.put('frozen','migration'));
  });
  const channel=new BroadcastChannel(NOTICE);channel.postMessage('recheck');channel.close();
  window.dispatchEvent(new Event(NOTICE));
}
export interface EditingDraft {id:string;page:string;fields:string;at:string;editor?:string;inputs?:Record<string,string>}
export const saveDraft=(d:EditingDraft)=>request('drafts','readwrite',s=>s.put(d));
export const listDrafts=():Promise<EditingDraft[]>=>request('drafts','readonly',s=>s.getAll());
export const discardDraft=(id:string)=>request('drafts','readwrite',s=>s.delete(id));
// The compatible localStorage release rejects every defined authority value.
// All changes here are made under WRITE_LOCK, shared with that release.
export const readAuthority = () => request<unknown>('authority','readonly',s=>s.get('migration'));
export async function setCoreAuthority(value: `core-quarantine:${string}` | 'core-preparing' | 'core-active') {
  await request('authority','readwrite',s=>s.put(value,'migration'));
  const channel = new BroadcastChannel(NOTICE);
  channel.postMessage('recheck');
  channel.close();
}
export async function assertCoreWriter() {
  if (await readAuthority() !== 'core-active') throw Error('核心存储未就绪，请刷新并核对。');
}
