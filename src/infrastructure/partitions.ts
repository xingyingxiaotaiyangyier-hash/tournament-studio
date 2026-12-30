// Keep the domain codec unchanged at its boundary. Only changed event records
// are written to IndexedDB; the revision, metadata and parts commit together.
export const CIRCUITS='tournament-studio.circuits.v1';
export const PART='v2/event/';
const prefix='TS2:';
const fields=['tournaments','events','composedEvents','groupStages'];
export function splitRecords(key:string,raw:string){
  const parts=new Map<string,string>();
  const obj=JSON.parse(raw);
  if(obj.storageFormat)return new Map([[key,raw]]);
  for(const field of fields){
    if(!Array.isArray(obj[field]))continue;
    obj[field]=obj[field].map((event:{id:string})=>{
      const id=PART+key+'/'+field+'/'+event.id;
      if(parts.has(id))throw Error('赛事编号重复，无法分拆。');
      parts.set(id,JSON.stringify(event));
      return id;
    });
  }
  parts.set(key,prefix+JSON.stringify(obj));
  return parts;
}
export function expandRecords(key:string,raw:string,records:Map<string,string>,parts?:Map<string,string>){
  if(!raw.startsWith(prefix))return raw;
  const obj=JSON.parse(raw.slice(prefix.length));
  // Validate individual parts before joining them, retaining the canonical event
  // text so selecting an event does not serialize an entire season again.
  const fieldsJson=Object.keys(obj).map(field=>{
    const prefix=JSON.stringify(field)+':';
    if(!fields.includes(field)||!Array.isArray(obj[field]))return prefix+JSON.stringify(obj[field]);
    const values=obj[field].map((id:string)=>{
      const value=records.get(id);
      if(!value)throw Error('缺少赛事分卷，已停止读取。');
      const event=JSON.parse(value);
      if(id!==PART+key+'/'+field+'/'+event.id)throw Error('分卷索引不一致。');
      const encoded=value;
      parts?.set(id,encoded);
      return encoded;
    });
    return prefix+'['+values.join(',')+']';
  });
  return '{'+fieldsJson.join(',')+'}';
}
