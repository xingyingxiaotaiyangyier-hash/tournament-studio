import {useMemo,useRef,useState} from 'react';
import {Modal} from '../components/Modal';
import {deletionSnapshot,quickDelete,removalList} from '../application/quickDelete';
import {decodeBook} from '../circuit/data';
import type {Stores} from '../circuit/CircuitPage';
import './quick-delete.css';

const pageSize=40;
export function QuickDelete({stores,initialQuery,close}:{stores:Stores;initialQuery:string;close:(n:number)=>void}){
 const [baseline]=useState(()=>deletionSnapshot(stores));
 const rows=useMemo(()=>removalList(baseline.w,baseline.m,decodeBook(baseline.raw)),[baseline]);
 const [query,search]=useState(initialQuery),[type,filter]=useState(''),[page,go]=useState(0);
 const [selected,pick]=useState(new Set<string>()),[linked,allow]=useState(false),[review,confirm]=useState(false);
 const [busy,setBusy]=useState(false),[failure,report]=useState('');
 const saving=useRef(false);
 const chosen=rows.filter(r=>selected.has(r.id)),associated=chosen.filter(r=>r.links.length);
 const matches=review?chosen:rows.filter(r=>(!type||r.type===type)&&r.name.toLowerCase().includes(query.trim().toLowerCase()));
 const count=Math.max(1,Math.ceil(matches.length/pageSize)),now=Math.min(page,count-1);
 const shown=matches.slice(now*pageSize,(now+1)*pageSize);
 const reason=(r:typeof rows[number])=>r.reason||(r.links.length&&!linked?'系列赛保护':'');
 const available=shown.filter(r=>!reason(r)),all=available.length>0&&available.every(r=>selected.has(r.id));
 function toggle(list:typeof rows,add:boolean){
   const next=new Set(selected);
   for(const r of list)if(add)next.add(r.id);else next.delete(r.id);
   pick(next);
 }
 async function remove(){
   if(saving.current||!review||!chosen.length)return;
   saving.current=true;setBusy(true);report('');
   try{await quickDelete(stores,baseline,selected,linked);close(chosen.length)}
   catch(e){report((e as Error).message);setBusy(false);saving.current=false}
 }
 return <Modal title={review?'确认删除 '+chosen.length+' 届赛事':'快速删除赛事'} className="quick-delete" onCancel={()=>{if(!saving.current)close(0)}}>
   {!review?<><div className="qd-row">
    <input type="search" aria-label="搜索待删赛事" placeholder="搜索赛事名称" value={query} onChange={e=>{search(e.target.value);go(0)}}/>
    <select aria-label="筛选赛制" value={type} onChange={e=>{filter(e.target.value);go(0)}}><option value="">全部赛制</option>
     {[...new Set(rows.map(r=>r.type))].map(t=><option key={t}>{t}</option>)}</select>
   </div>
   <div className="qd-row qd-tools">
    <label><input type="checkbox" checked={all} disabled={!available.length} onChange={()=>toggle(available,!all)}/> 全选本页可删项</label>
    {rows.some(r=>r.links.length>0)&&<label><input type="checkbox" checked={linked} onChange={e=>{
     allow(e.target.checked);if(!e.target.checked)toggle(associated,false)
    }}/> 允许删除系列赛中的赛事</label>}
    <button type="button" disabled={!chosen.length} onClick={()=>pick(new Set())}>清空选择</button>
   </div></>:<>
    <p>将删除下列赛事的全部阶段、比分、历史和撤销记录。队伍档案和报名设置保留。</p>
    {!!associated.length&&<p className="qd-alert">其中 {associated.length} 届会从「{[...new Set(associated.flatMap(r=>r.links))].join('、')}」移出，系列排名和相关荣誉将重新计算，已载入的赛事保留赛前分。</p>}
    {window.StudioVault&&<small>删除前自动创建恢复点，可在存档管理中导出。</small>}
   </>}
   <div className="qd-list" key={Number(review)+'/'+now}>
   {shown.map(r=><label key={r.type+r.id} className="qd-entry" aria-disabled={!!reason(r)}>
    {!review&&<input type="checkbox" disabled={!!reason(r)||busy} checked={selected.has(r.id)} aria-label={'选择删除 '+r.name} onChange={e=>toggle([r],e.target.checked)}/>}
    <span><strong>{r.name}</strong><small>{r.type}　{new Date(r.date).toLocaleString('zh-CN')}{r.links.length?'　'+r.links.join('、'):''}</small></span>
    <small>{reason(r)}</small>
   </label>)}
   {!shown.length&&<p>没有符合条件的赛事。</p>}</div>
   <div className="qd-row qd-tools"><span>共 {matches.length} 届　已选 {chosen.length} 届</span>
    {count>1&&<><button disabled={!now} onClick={()=>go(now-1)}>上一页</button><span>{now+1} / {count}</span><button disabled={now+1===count} onClick={()=>go(now+1)}>下一页</button></>}
   </div>
   {failure&&<p role="alert" className="qd-alert">{failure}</p>}
   <div className="dialog-actions"><button className="secondary-button" disabled={busy} onClick={()=>{if(review){confirm(false);go(0);report('')}else close(0)}}>{review?'返回选择':'取消'}</button>
   {review?<button className="qd-danger" disabled={busy||!chosen.length} onClick={remove}>{busy?'正在保存…':'确认删除 '+chosen.length+' 届'}</button>:
     <button className="qd-danger" disabled={!chosen.length} onClick={()=>{confirm(true);go(0)}}>核对删除（{chosen.length}）</button>}</div>
 </Modal>;
}
