import { downloadJson } from '../infrastructure/download';
import {useEffect,useRef,useState} from 'react';
import {restoreFields} from './draftFields';
import {assertCoreWriter,NOTICE,saveDraft,listDrafts,discardDraft,type EditingDraft} from '../infrastructure/compatibility';
type Control=HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement;
function fieldText(c:Control){
  const label=c.getAttribute('aria-label')||c.labels?.[0]?.firstChild?.textContent?.trim()||c.name||c.id||c.getAttribute('placeholder')||'字段';
  const value=c instanceof HTMLSelectElement?Array.from(c.selectedOptions,o=>o.text+' ['+o.value+']').join(', '):
    c instanceof HTMLInputElement&&['checkbox','radio'].includes(c.type)?String(c.checked):c.value;
  return label+' = '+value;
}
export function CompatibilityPanel(){
  const [warning,warn]=useState(''),[failure,fail]=useState(''),[open,show]=useState(false),[rows,setRows]=useState<EditingDraft[]>([]);
  const [selected,select]=useState<EditingDraft|null>(null);
  const pending=useRef(Promise.resolve()), unsaved=useRef(new Map<string,EditingDraft>()),dialog=useRef<HTMLDialogElement>(null);
  const session=useRef(crypto.randomUUID());
  function write(d:EditingDraft){
    unsaved.current.set(d.id,d);
    pending.current=pending.current.then(async()=>{
      await saveDraft(d);
      if(unsaved.current.get(d.id)===d)unsaved.current.delete(d.id);
      if(!unsaved.current.size)fail('');
    }).catch(()=>fail('草稿保存失败。请重试或导出后再关闭页面。'));
  }
  async function review(){
    await pending.current;
    try{const map=new Map((await listDrafts()).map(d=>[d.id,d]));for(const d of unsaved.current.values())map.set(d.id,d);
      setRows([...map.values()].sort((a,b)=>b.at.localeCompare(a.at)));show(true)}
    catch{setRows([...unsaved.current.values()]);show(true);fail('无法读取草稿库，请导出当前输入。')}
  }
  useEffect(()=>{
    const app=document.getElementById('application')!;
    let serial=0;
    const editors=new WeakMap<Element,string>();
    async function check(){const n=++serial;let error='';
      try{await assertCoreWriter()}catch(e){error='当前页面只读。'+String(e)}
      if(n===serial){app.inert=!!error;warn(error)}
    }
    const channel=new BroadcastChannel(NOTICE);channel.onmessage=check;
    const capture=(e:Event)=>{
      if(!(e.target instanceof Element)||!app.contains(e.target))return;
      const target=e.target;
      const scope=target.closest('[data-draft-editor],[data-draft-values]')??target.closest('form,dialog,section')??target.parentElement;
      if(!scope)return;
      if(e.type==='click'&&!target.closest('button[aria-pressed],button.team-card,button[type="button"]'))return;
      const record=()=>{
        if(!scope.isConnected)return;
        const controls=Array.from(scope.querySelectorAll<Control>('input:not([type=password]):not([type=file]):not([type=hidden]),select,textarea'));
        if(!controls.length)return;
        const page=[document.querySelector('.wb-breadcrumb')?.textContent,scope.closest('[data-draft-context]')?.getAttribute('data-draft-context'),scope.querySelector('h2,h3,legend')?.textContent,
          scope.closest('section')?.querySelector('h2,h3')?.textContent].filter(Boolean).join(' · ');
        const fields=[...controls.map(fieldText),...Array.from(scope.querySelectorAll('[aria-pressed=true]'),b=>b.textContent?.trim()),scope.getAttribute('data-draft-values')].filter(Boolean).join('\n');
        if(!editors.has(scope))editors.set(scope,crypto.randomUUID());
        const key=session.current+'|'+page+'|'+editors.get(scope);
        const editor=scope.getAttribute('data-draft-editor');
        write({id:key+(editor??''),page,fields,at:new Date().toISOString(),...(editor?{editor,inputs:JSON.parse(scope.getAttribute('data-draft-inputs')!)}:{})});
      };
      if(e.type==='click'||scope.hasAttribute('data-draft-values')||scope.hasAttribute('data-draft-editor'))queueMicrotask(record);else record();
    };
    for(const type of ['input','change','click'])document.addEventListener(type,capture);
    for(const type of ['focus','pageshow','storage',NOTICE])window.addEventListener(type,check);
    document.addEventListener('visibilitychange',check);void check();
    return ()=>{serial++;channel.close();for(const type of ['input','change','click'])document.removeEventListener(type,capture);
      for(const type of ['focus','pageshow','storage',NOTICE])window.removeEventListener(type,check);document.removeEventListener('visibilitychange',check)};
  },[]);
  useEffect(()=>{if((warning||open||failure)&&!dialog.current?.open)dialog.current?.showModal();
    if(!warning&&!open&&!failure&&dialog.current?.open)dialog.current.close()},[warning,open,failure]);
  const exportCopy=async()=>{await pending.current;
    let available=rows;
    try{available=await listDrafts()}catch{fail('草稿库不可用，仅能导出当前仍可读取的输入。')}
    const all=new Map(available.map(d=>[d.id,d]));for(const d of unsaved.current.values())all.set(d.id,d);
    const data=selected?[selected]:[...all.values()];try { downloadJson('赛事编辑草稿.json', JSON.stringify(data,null,2)) } catch(e) { fail(String(e)) }};
  return <><button className="secondary-button" onClick={()=>void review()}>查看编辑草稿</button>
    <dialog ref={dialog} onCancel={e=>{e.preventDefault();if(!warning&&!failure)show(false)}}><h2>{warning?'页面已停写':'编辑草稿'}</h2>
    {warning&&<p role="alert">{warning}</p>}{failure&&<p role="alert">{failure}</p>}
    <button onClick={()=>void review()}>读取草稿</button>{failure&&<button onClick={()=>{for(const d of unsaved.current.values())write(d)}}>重试保存</button>}
    {open&&rows.map(d=><p key={d.id}><button onClick={()=>select({...d})}>{d.page} · {new Date(d.at).toLocaleString()}</button></p>)}
    {selected&&<><label>核对并编辑草稿<textarea value={selected.fields} onChange={e=>select({...selected,inputs:undefined,fields:e.target.value})}/></label>
    {selected.editor&&selected.inputs&&!warning&&<button onClick={()=>{try{restoreFields(selected.editor!,selected.inputs!);select(null);show(false)}catch(e){window.alert(String(e))}}}>将草稿填回当前表单</button>}
    <button onClick={()=>{write({...selected,id:crypto.randomUUID(),at:new Date().toISOString()});select(null);void review()}}>确认保留副本</button>
    <button onClick={async()=>{if(!window.confirm('放弃这份编辑草稿？'))return;try{await discardDraft(selected.id);unsaved.current.delete(selected.id);select(null);await review()}catch{fail('草稿未删除')}}}>放弃草稿</button></>}
    <button onClick={exportCopy}>导出草稿</button>
    {warning?<button onClick={async()=>{await pending.current;if(!unsaved.current.size)location.reload()}}>安全刷新</button>:<button onClick={()=>{select(null);show(false)}}>关闭</button>}
    </dialog></>;
}
