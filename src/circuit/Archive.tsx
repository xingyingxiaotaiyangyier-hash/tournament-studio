import {storedBytes} from '../infrastructure/liveWorkspace';
import {useMemo,useState} from 'react';
import type {Stores} from './CircuitPage';
import {bundle,parseBundle,useBook,writeBook} from './data';
import {factsFor} from './facts';
import {weights} from './league';
import {withBrowserWrite} from '../infrastructure/browserWrite';
import {persistWorkspace} from '../infrastructure/storage';
import {persistMultiStage} from '../infrastructure/multiStageStorage';
import {MAX_UNIFIED_BYTES} from '../infrastructure/unifiedBackup';
import {downloadJson} from '../infrastructure/download';
import {Modal} from '../components/Modal';
import {formatBytes} from '../app/usage';

export function Archive({store,multi}:Stores){
  const {raw,book}=useBook(),w=store.state,m=multi.state;
  const [count,setCount]=useState(5),[omit,choose]=useState<string[]>([]),[msg,tell]=useState(''),[busy,setBusy]=useState(false);
  const [verified,verify]=useState<{left:string|null;right:string|null;raw:string|null;ids:string[]}|null>(null);
  const [opened,setOpened]=useState(false);
  const facts=useMemo(()=>opened?[...factsFor(w,m).values()].sort((a,b)=>Date.parse(b.date)-Date.parse(a.date)):[],[w,m,opened]);
  const seasons=book.leagues.flatMap(l=>l.seasons.map(s=>({...s,name:l.name+' · '+s.name})));
  const items=seasons.flatMap(s=>s.items);
  const eligible=facts.filter(f=>!book.systems?.some(s=>s.nodes.some(n=>n.event===f.id))&&f.done&&!f.locked&&!m.groupStages?.some(g=>g.parentEventId===f.id));
  const selected=new Set(omit),drop=eligible.filter(f=>selected.has(f.id)),ids=new Set(drop.map(f=>f.id));
  const protectedIds=new Set(items.filter(i=>i.star).map(i=>i.id));
  const left=store.rawSnapshot(),right=multi.rawSnapshot();
  const size=useMemo(()=>storedBytes(raw),[raw]);
  const large=useMemo(()=>Math.max(size,storedBytes(left),storedBytes(right))>90*1024*1024,[size,left,right]);
  function retain(keep:string[]){const set=new Set(keep);choose(eligible.filter(f=>!set.has(f.id)&&!protectedIds.has(f.id)).map(f=>f.id))}
  const nextBook={...book,archive:[...book.archive.filter(f=>!ids.has(f.id)),...drop]};
  const nextW={...w,tournaments:w.tournaments.filter(t=>!ids.has(t.id)),activeTournamentId:ids.has(w.activeTournamentId??'')?null:w.activeTournamentId};
  function filterMulti(skip:Set<string>){
    return {...m,events:m.events.filter(t=>!skip.has(t.id)),activeEventId:skip.has(m.activeEventId??'')?null:m.activeEventId,
      ...(m.composedEvents?{composedEvents:m.composedEvents.filter(t=>!skip.has(t.id)),activeComposedId:skip.has(m.activeComposedId??'')?null:m.activeComposedId}:{})};
  }
  function light(){
    try{downloadJson('TS-light-'+Date.now()+'.json',bundle(nextW,filterMulti(ids),nextBook));tell('已发起轻量导出，本机未变动。')}
    catch(e){tell(String(e))}
  }
  async function check(file:File){
    setBusy(true);
    try{
      if(file.size>MAX_UNIFIED_BYTES)throw Error('文件过大');
      const text=await file.text(),parsed=parseBundle(text),obj=JSON.parse(text),at=obj.workspace?.exportedAt??obj.exportedAt;
      if(!parsed.data.legacy||!parsed.data.multiStage||!at||text!==bundle(w,m,book,at))throw Error('文件与当前完整存档不一致，请重新统一导出。');
      verify({left,right,raw,ids:omit});
    }catch(e){tell('未移出任何明细。'+String(e))}finally{setBusy(false)}
  }
  async function archive(){
    setBusy(true);
    try{
      await withBrowserWrite(port=>{
        if(nextW.tournaments.length!==w.tournaments.length)persistWorkspace(port,left,{...nextW,revision:w.revision+1});
        let expected=right;
        const skip=new Set<string>();
        for(const e of [...m.events,...m.composedEvents??[]]){
          if(!ids.has(e.id))continue;
          skip.add(e.id);
          expected=persistMultiStage(port,expected,{...filterMulti(skip),revision:m.revision+skip.size},{reviewedDeletion:e});
        }
        writeBook(port,raw,nextBook);
      });
      store.reload();multi.reload();choose([]);tell('归档成功。要恢复明细，请导入归档前的完整备份。');
    }catch(e){tell(String(e))}finally{setBusy(false);verify(null)}
  }
  const locked=busy||!!store.unsaved||!!multi.unsaved||store.blocked||multi.blocked||store.needsMigration||multi.needsMigration;
  return <div className="cs-page">
    {large&&<p role="alert">活动存档已超过 90 MiB，建议立即备份并归档。</p>}
    <details onToggle={e=>{if(e.currentTarget.open)setOpened(true)}}><summary>选择性保留与轻量导出 · 已归档 {book.archive.length} 届</summary>
      <p>独立淘汰赛、多阶段工作区各限 128 MiB。系列与摘要占 {formatBytes(size)}。未完成、已锁定或关联独立子阶段的赛事保留完整内容。</p>
      <p>勾选要保留明细的赛事。快捷选择会同时保留收藏。其余只保留评分依据、交手记录、冠军或晋级名单。</p>
      <div className="cs-tools"><input type="number" aria-label="保留届数" min="0" value={count} onChange={e=>setCount(Math.max(0,Math.floor(+e.target.value)))}/>
        <button onClick={()=>retain(eligible.slice(0,count).map(f=>f.id))}>保留最近 {count} 届</button>
        <button onClick={()=>retain([])}>仅保留收藏</button>
        <button onClick={()=>choose([])}>全部保留</button>
        <select value="" aria-label="按赛季保留" onChange={e=>retain(seasons.find(s=>s.id===e.target.value)!.items.map(i=>i.id))}><option value="" disabled>按赛季保留</option>{seasons.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select>
        <select value="" aria-label="按级别保留" onChange={e=>retain(items.filter(i=>i.level===e.target.value).map(i=>i.id))}><option value="" disabled>按级别保留</option>{Object.keys(weights).map(k=><option key={k}>{k}</option>)}</select>
      </div>
      <div className="cs-scroll">{eligible.map(f=><label className="cs-tools" key={f.id}><input type="checkbox" checked={!ids.has(f.id)} onChange={e=>choose(e.target.checked?omit.filter(id=>id!==f.id):[...omit,f.id])}/>{f.date.slice(0,10)}　{f.name} {protectedIds.has(f.id)?'★':''}</label>)}</div>
      <p>保留 {facts.length-drop.length} 届完整数据，精简 {drop.length} 届。轻量档用于跨设备续赛。</p>
      <button disabled={!!locked} onClick={light}>导出轻量档</button>
      <p>要同时释放本机空间，请先在上方统一导出，再选回刚保存的完整文件进行校验。</p>
      <input type="file" accept=".json,application/json" aria-label="校验完整备份" disabled={!drop.length||!!locked} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void check(f)}}/>
      {msg&&<p role="status">{msg}</p>}
    </details>
    {verified&&<Modal title="已验证完整备份" onCancel={()=>verify(null)}>
      <p>将从本机移出以下 {drop.length} 届的赛程、编辑历史和撤销记录。仅可用归档前的文件恢复，请妥善保存。</p>
      <div className="cs-scroll">{drop.map(f=><p key={f.id}>{f.name}</p>)}</div>
      <div className="dialog-actions"><button className="secondary-button" onClick={()=>verify(null)}>取消</button>
        <button className="primary-button" disabled={!!locked||verified.left!==left||verified.right!==right||verified.raw!==raw||verified.ids!==omit} onClick={archive}>确认归档</button></div>
    </Modal>}
  </div>
}
