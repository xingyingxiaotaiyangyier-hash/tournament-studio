import {useState,useMemo,useEffect} from 'react';
import {type Stores} from './CircuitPage';
import {type Fact} from './league';
import {useBook,bundle} from './data';
import {factsFor} from './facts';
import {Modal} from '../components/Modal';
import {downloadJson} from '../infrastructure/download';
import {coreReader} from '../infrastructure/coreDatabase';
import {vault,type Inventory} from '../infrastructure/vault';
import {volumes,subset,recover,type Collection} from '../infrastructure/volumes';
import {levels,archiveBatch,readPolicy,setPolicy,guard,automatic,type Level} from './retention';
import {formatBytes} from '../app/usage';
import './vault.css';

export function AutomaticArchive(props:Stores){
 const {store,multi}=props,{book,raw}=useBook(),[status,tell]=useState('');
 useEffect(()=>{
  if(!window.StudioVault||!readPolicy().enabled)return;
  let active=true;
  const id=setTimeout(async()=>{
   try{
    const p=readPolicy();
    if(!p.enabled)return;
    const batch=automatic(props,p,book);
    if(!batch.size)return;
    tell('正在备份并归档…');
    await archiveBatch(props,batch,raw);
    tell('已归档 '+batch.size+' 届');
   }catch(e){if(active)tell('自动归档未完成 · '+String(e))}
  },2600);
  return ()=>{active=false;clearTimeout(id)};
 },[store.state,multi.state,raw,book]);
 return status?<div role="status">{status}</div>:null;
}
function SizeList({input,select,chosen,level}:{input:Collection;select:(v:string[])=>void;chosen:string[];level:Level}){
 const {w,m,book}=input;
 const [sort,by]=useState('time'),[q,find]=useState(''),[limit,more]=useState(35);
 const rows=useMemo(()=>{
   const star=new Set(book.leagues.flatMap(l=>l.seasons.flatMap(s=>s.items.filter(i=>i.star).map(i=>i.id))));
   const meta=factsFor(w,m);
   return [...w.tournaments,...m.events,...m.composedEvents??[]].map(t=>{
    const f=meta.get(t.id),reason=!f?.done?'未完赛':t.lockedAt?'已锁定':star.has(t.id)?'已收藏':m.groupStages?.some(g=>g.parentEventId===t.id)?'子阶段':'';
    return {id:t.id,name:t.name,date:t.createdAt,reason,bytes:new Blob([JSON.stringify(t)]).size};
   });
 },[w,m,book]);
 const hits=rows.filter(x=>x.name.toLowerCase().includes(q.toLowerCase())).sort((a,b)=>sort==='big'?b.bytes-a.bytes:sort==='small'?a.bytes-b.bytes:sort==='old'?a.date.localeCompare(b.date):b.date.localeCompare(a.date));
 const ids=new Set(chosen);
 function exportSelected(){
  const v=subset(input,ids,false);
  downloadJson('TS-selected-'+Date.now()+'.json',bundle(v.w,v.m,v.book));
 }
 return <>
  <div className="cs-tools"><input value={q} type="search" placeholder="按赛事名称查找" onChange={e=>find(e.target.value)}/>
    <select value={sort} aria-label="存档排序" onChange={e=>by(e.target.value)}><option value="time">最新在前</option><option value="old">最早在前</option><option value="big">占用从大到小</option><option value="small">占用从小到大</option></select>
    <button onClick={()=>select(hits.filter(x=>!x.reason).map(x=>x.id))}>选中可归档项</button><button onClick={()=>select([])}>取消选择</button>
  </div>
  <div className="cs-scroll">{hits.slice(0,limit).map(x=><label className="vault-line" key={x.id}>
    <input type="checkbox" checked={ids.has(x.id)} onChange={e=>select(e.target.checked?[...chosen,x.id]:chosen.filter(v=>v!==x.id))}/>
    <span>{x.name}　<small>{x.reason}</small></span><small>{x.date.slice(0,10)}</small><b>{formatBytes(x.bytes)}</b></label>)}
    {hits.length>limit&&<button onClick={()=>more(limit+50)}>继续显示</button>}
  </div>
  <div className="cs-tools"><small>已选 {chosen.length} 届 · {formatBytes(rows.filter(x=>ids.has(x.id)).reduce((n,x)=>n+x.bytes,0))} · {levels[level]}</small>
    <button disabled={!chosen.length} onClick={exportSelected}>导出所选完整赛事</button></div>
 </>;
}
function History({items}:{items:Fact[]}){
 const [q,find]=useState(''),[id,open]=useState(''),[limit,more]=useState(40);
 const f=items.find(x=>x.id===id),team=(id:string)=>f?.teams.find(t=>t.id===id)?.name??id;
 const hits=items.filter(x=>x.name.toLowerCase().includes(q.toLowerCase()));
 return <details><summary>已归档赛事 · {items.length} 届</summary><input placeholder="查找归档" value={q} onChange={e=>find(e.target.value)}/>
  <div className="cs-scroll">{hits.slice(0,limit).map(x=><button className="vault-line" key={x.id} onClick={()=>open(x.id)}><span>{x.name}</span><small>{x.date.slice(0,10)}</small><b>{x.retention?levels[x.retention]:'历史摘要'}</b></button>)}
    {hits.length>limit&&<button onClick={()=>more(limit+50)}>继续显示</button>}</div>
  {f&&<Modal title={f.name} onCancel={()=>open('')}>
   {f.champ?<h3>冠军 · {team(f.champ)}</h3>:f.qualifiers?.map(g=><p key={g.group}>{g.group}　{g.teams.map(team).join('、')}</p>)}
   <div className="cs-scroll">{f.retention!=='result'&&f.results.map((r,j)=><p key={j}>{r.match}　{team(r.a)}　{r.score?.join(' : ')??(r.y===1?'胜':'负')}　{team(r.b)} {r.games?.length?<small>　逐局 · {r.games.map(team).join(' / ')}</small>:null}</p>)}</div>
   <button onClick={()=>open('')}>关闭详情</button>
  </Modal>}</details>;
}

export function VaultPanel(props:Stores){
 const {store,multi}=props,{raw,book}=useBook();
 const [inventory,set]=useState<Inventory>(),[opened,show]=useState(false),[busy,lock]=useState(false),[message,tell]=useState('');
 const [policy,config]=useState(readPolicy),[level,choose]=useState<Level>('compact'),[chosen,select]=useState<string[]>([]),[review,confirm]=useState(false);
 const [parts,setParts]=useState<string[]>([]);
 const input={w:store.state,m:multi.state,book};
 const refresh=()=>vault().list().then(set);
 useEffect(()=>{void refresh().catch(e=>tell(String(e)))},[raw,store.state,multi.state]);
 async function run(job:()=>Promise<string>){
   lock(true);tell('处理中…');setParts([]);
   try{const text=await job();await refresh();tell(text)}
   catch(e){tell('未完成 · '+String(e))}
   finally{lock(false)}
 }
 function split(c:Collection){
   const files=volumes(c);setParts(files);
   return '已校验 '+files.length+' 卷。请逐卷保存，在统一导入中按顺序追加；重复队伍选保留本机。';
 }
 async function exportSnap(id:number){
  const c=await recover(id);
  return split(c);
 }
 const allowed=guard(props,book);
 return <section className="vault-panel cs-page">
   <div className="cs-tools"><h3>本机数据库</h3><small>SQLite · 压缩数据 {formatBytes(inventory?.bytes??0)} · 含恢复点</small></div>
   <div className="cs-tools">
    <button disabled={busy} onClick={()=>run(async()=>{await vault().backup(Number(coreReader.getItem('revision')),'手动增量备份');return '增量备份已验证，未变化的赛事复用已有数据。'})}>增量备份</button>
    <button disabled={busy} onClick={()=>run(async()=>split(input))}>分卷导出</button>
    <button disabled={busy} onClick={()=>run(async()=>{const n=await vault().verify();await recoverLive();return '校验通过 · '+n+' 条记录，当前赛事已验证'})}>完整性检查</button>
   </div>
   {message&&<p role="status">{message}</p>}
   {parts.length>0&&<div className="cs-tools">{parts.map((part,j)=><button key={j} onClick={()=>downloadJson('TS-part-'+(j+1)+'-of-'+parts.length+'.json',part)}>保存第 {j+1} 卷 · {formatBytes(new Blob([part]).size)}</button>)}<button onClick={()=>setParts([])}>收起分卷</button></div>}
   <details><summary>增量备份与异常恢复 · {inventory?.snapshots.length??0} 个恢复点</summary>
     <p>每次保存前保留最近两个自动恢复点。归档前的快照独立保留。导出恢复点后，通过上方统一导入追加或续赛，不会静默覆盖当前进度。</p>
     <div className="cs-scroll">{inventory?.snapshots.map(x=><div className="vault-line" key={x.id}><span>{x.label}</span><small>{new Date(x.at).toLocaleString()} · #{x.rev}</small>
      <button disabled={busy} onClick={()=>run(()=>exportSnap(x.id))}>导出恢复点</button></div>)}</div>
   </details>
   <details onToggle={e=>show(e.currentTarget.open)}><summary>按届查看占用与批量归档</summary>
    {opened&&<SizeList input={input} chosen={chosen} select={select} level={level}/>}
    <div className="cs-tools"><select aria-label="保存级别" value={level} onChange={e=>choose(e.target.value as Level)}>{(Object.keys(levels) as Level[]).map(l=><option key={l} value={l}>{levels[l]}</option>)}</select>
     <button disabled={busy||!chosen.length} onClick={()=>{const f=factsFor(input.w,input.m);if(chosen.some(x=>!f.has(x)||!allowed(f.get(x)!)))tell('请取消未完赛、锁定、收藏或关联子阶段的赛事。');else confirm(true)}}>归档所选</button></div>
   </details>
   {review&&<Modal title="确认批量归档" onCancel={()=>confirm(false)}><p>将 {chosen.length} 届赛事转为「{levels[level]}」，保留系列赛计算依据，移出活动列表及撤销记录。程序会先创建完整的本机恢复点。建议另存外部备份。</p>
    <div className="dialog-actions"><button onClick={()=>confirm(false)}>取消</button><button className="primary-button" onClick={()=>{confirm(false);void run(async()=>{await archiveBatch(props,new Map(chosen.map(id=>[id,level])),raw);select([]);return '归档成功，原始记录已备份。'})}}>备份并归档</button></div></Modal>}
   <History items={book.archive}/>
   <details><summary>自动归档 · {readPolicy().enabled?'已开启':'默认关闭'}</summary>
    <div className="cs-tools"><label><input type="checkbox" checked={policy.enabled} onChange={e=>config({...policy,enabled:e.target.checked})}/> 返回我的赛事后自动归档</label></div>
    <div className="cs-tools">{(['full','standard'] as const).map(k=><label key={k}>{k==='full'?'完整保留最近':'标准保留至最近'} <input type="number" min={0} value={policy[k]} onChange={e=>config({...policy,[k]:+e.target.value})}/> 届</label>)}
    <select value={policy.after} onChange={e=>config({...policy,after:e.target.value as 'compact'|'result'})}><option value="compact">更早的精简保存</option><option value="result">更早的仅保留结果</option></select></div>
    <p>按完赛赛事的创建时间倒序。始终先备份并保护收藏、锁定、进行中、当前选中与关联子阶段的赛事。已归档明细不会自动补回。</p>
    <button disabled={busy} onClick={()=>run(async()=>{await setPolicy(policy);return '归档设置已保存'})}>保存归档设置</button>
   </details>
 </section>;
}
async function recoverLive(){await recover(undefined)}
