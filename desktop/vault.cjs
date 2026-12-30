const {DatabaseSync}=require('node:sqlite');
const {createHash}=require('node:crypto');
const {gzipSync,gunzipSync}=require('node:zlib');
const hash=raw=>createHash('sha256').update(raw).digest('hex');
function createVault(path){
 const db=new DatabaseSync(path);
 db.exec(`PRAGMA journal_mode=WAL;
 PRAGMA synchronous=FULL;
 PRAGMA foreign_keys=ON;
 PRAGMA busy_timeout=4000;
 CREATE TABLE IF NOT EXISTS objects(hash TEXT PRIMARY KEY, payload BLOB NOT NULL, bytes INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS live(key TEXT PRIMARY KEY, hash TEXT NOT NULL REFERENCES objects);
 CREATE TABLE IF NOT EXISTS cards147(hash TEXT PRIMARY KEY REFERENCES objects ON DELETE CASCADE, summary TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS meta(source INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS snapshots(id INTEGER PRIMARY KEY, label TEXT NOT NULL, at TEXT NOT NULL, rev INTEGER NOT NULL, auto INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS refs(id INTEGER REFERENCES snapshots ON DELETE CASCADE,key TEXT,hash TEXT NOT NULL REFERENCES objects,PRIMARY KEY(id,key));
 CREATE INDEX IF NOT EXISTS archive_hash ON refs(hash);`);
 const stmt=sql=>db.prepare(sql),one=(sql,...args)=>stmt(sql).get(...args);
 const idx=stmt('INSERT OR REPLACE INTO live VALUES(?,?)'),del=stmt('DELETE FROM live WHERE key=?');
 const exists=stmt('SELECT 1 FROM objects WHERE hash=?'),add=stmt('INSERT INTO objects VALUES(?,?,?)');
 function decode(row){
  const raw=gunzipSync(row.payload).toString('utf8');
  if(hash(raw)!==row.hash)throw Error('存档校验失败，已停止读取。');
  return raw;
 }
 function revision(){
  const row=one("SELECT o.* FROM live l JOIN objects o USING(hash) WHERE key='revision'");
  return row?Number(decode(row)):-1;
 }
 function atomic(fn){
  db.exec('BEGIN IMMEDIATE');
  try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}
 }
 function snapshot(label,auto=false){
  const rev=revision(),id=stmt('INSERT INTO snapshots(label,at,rev,auto) VALUES(?,?,?,?)').run(label,new Date().toISOString(),rev,+auto).lastInsertRowid;
  stmt('INSERT INTO refs SELECT ?,key,hash FROM live').run(id);
  return id;
 }
 function apply(rows,cards=[]){
  if(!Array.isArray(rows))throw Error('存储请求无效');
  const dirty=[];
  for(const [k,v] of rows){
   if(typeof k!=='string'||!k)throw Error('无效的数据键');
   if(v===null){del.run(k);continue}
   if(typeof v!=='string')throw Error('存档类型无效');
   const h=hash(v);
   if(!exists.get(h)){add.run(h,gzipSync(v,{level:3}),Buffer.byteLength(v));dirty.push(h)}
   idx.run(k,h);
  }
  const attach=stmt('INSERT OR IGNORE INTO cards147 SELECT hash,? FROM live WHERE key=?');
  for(const [key,info] of cards)attach.run(JSON.stringify(info),key);
  for(const h of dirty)decode(one('SELECT * FROM objects WHERE hash=?',h));
  return dirty.length;
 }
 function read(id,keys,checkOnly=false){
  const table=id==null?'live':'refs';
  if(id!=null&&!one('SELECT id FROM snapshots WHERE id=?',id))throw Error('快照不存在');
  const filter=id==null?'':' WHERE id=?';
  const q=stmt('SELECT key, o.* FROM '+table+' JOIN objects o USING(hash)'+filter);
  const keep=keys?new Set(keys):null,rows=[];
  let count=0;
  const summary=stmt('SELECT summary FROM cards147 WHERE hash=?');
  for(const x of q.iterate(...(id==null?[]:[id]))){
    if(keep&&!keep.has(x.key))continue;
    const raw=decode(x);
    if(!checkOnly){
      const info=id==null&&x.key.includes('/composedEvents/')?summary.get(x.hash):null;
      rows.push(info?[x.key,raw,JSON.parse(info.summary)]:[x.key,raw]);
    }
    count++;
  }
  return checkOnly?count:rows;
 }
 function check(rev){if(rev!==revision())throw Error('其他窗口已保存，请刷新后再操作。')}
 return {
  status(){return {source:one('SELECT source FROM meta')?.source,revision:revision()}},
  migrate(rows,cards){
   return atomic(()=>{
    check(-1);
    if(one('SELECT source FROM meta'))throw Error('迁移已完成，请刷新。');
    apply(rows,cards);
    const rev=revision();if(!Number.isSafeInteger(rev)||rev<0)throw Error('无效迁移源');
    const copied=new Map(read());
    if(rows.length!==copied.size||rows.some(([k,v])=>copied.get(k)!==v))throw Error('原始存档与迁移结果不一致');
    stmt('INSERT INTO meta VALUES(?)').run(rev);
    snapshot('首次迁移 · G2+');
   });
  },
  save(rev,rows,cards){
   return atomic(()=>{
    check(rev);
    snapshot('保存前自动恢复点',true);
    db.exec('DELETE FROM snapshots WHERE auto=1 AND id NOT IN (SELECT id FROM snapshots WHERE auto=1 ORDER BY id DESC LIMIT 2)');
    const count=apply(rows,cards);
    check(rev+1);
    if(rev%16===0)db.exec('DELETE FROM objects WHERE hash NOT IN (SELECT hash FROM live UNION SELECT hash FROM refs)');
    return count;
   });
  },
  backup(rev,label){
   return atomic(()=>{check(rev);read(null,null,true);return snapshot(String(label).slice(0,64))});
  },
  verify(id){
   if(one('PRAGMA quick_check').quick_check!=='ok'||one('PRAGMA foreign_key_check'))throw Error('数据库完整性检查失败');
   return read(id,null,true);
  },
  list(){
   return {snapshots:stmt('SELECT id,label,at,rev,auto FROM snapshots ORDER BY id DESC').all(),
    bytes:one('SELECT sum(length(payload)) AS size FROM objects').size,
    active:one('SELECT sum(bytes) AS size FROM live JOIN objects USING(hash)').size};
  },
  load(id,keys){return read(id,keys)},
  close(){db.close()}
 };
}
module.exports={createVault};
