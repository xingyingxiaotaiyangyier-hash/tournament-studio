import {useRef,useState,type ReactNode} from 'react';
import type {Period} from './periods';

// Keep selection and unsaved fields in the caller so page changes are lossless.
export function PeriodList({periods,editor=false,children}:{
  periods:Period[];editor?:boolean;children:(p:Period,i:number)=>ReactNode
}){
  const [index,setIndex]=useState(0);
  const [all,showAll]=useState(false);
  const top=useRef<HTMLDivElement>(null);
  const size=editor?12:20;
  const total=Math.ceil(periods.length/size);
  const page=Math.min(index,Math.max(total-1,0));
  const compact=periods.length>24;
  const start=compact&&!all?page*size:0;
  const end=compact&&!all?Math.min(periods.length,start+size):periods.length;
  function jump(n:number){
    setIndex(n);
    requestAnimationFrame(()=>{
      if(editor&&top.current?.parentElement)top.current.parentElement.scrollTop=0;
      else top.current?.scrollIntoView({block:'nearest'});
    });
  }
  const controls=compact&&<div className="cs-tools cs-pager">
    {!all&&<>
      <button disabled={!page} onClick={()=>jump(page-1)}>上一页</button>
      <select aria-label="跳转时间段" value={page} onChange={e=>jump(Number(e.target.value))}>
        {Array.from({length:total},(_,i)=><option key={i} value={i}>第 {i*size+1}–{Math.min((i+1)*size,periods.length)} 期</option>)}
      </select>
      <button disabled={page===total-1} onClick={()=>jump(page+1)}>下一页</button>
    </>}
    <button onClick={()=>{showAll(!all);jump(page)}}>{all?'恢复分页':'显示全部'}</button>
  </div>;
  return <>
    {compact&&<div ref={top}>{controls}</div>}
    {periods.slice(start,end).map((p,i)=>children(p,start+i))}
    {compact&&!all&&controls}
  </>;
}
