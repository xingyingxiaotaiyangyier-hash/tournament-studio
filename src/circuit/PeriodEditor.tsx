import {PeriodList} from './PeriodList';
import {useState} from 'react';
import {Modal} from '../components/Modal';
import {halfOptions,type Fact,type Season} from './league';
import {groupSelected,periodsOf,rearrange,withPeriods,type Period} from './periods';

export function PeriodEditor({season,facts,half,onClose,onPreview,stale}:{
  season:Season;facts:Map<string,Fact>;half:number;stale:boolean;
  onClose:()=>void;onPreview:(s:Season)=>void;
}){
  const [draft,setDraft]=useState(()=>periodsOf(season));
  const [chosen,choose]=useState(new Set<string>());
  const [target,setTarget]=useState(''),[name,setName]=useState('');
  const title=(p:Period,i:number)=>'第 '+(i+1)+' 期 · '+(p.name||facts.get(p.items[0]?.id??'')?.name||'未命名');
  function replace(i:number,change:Partial<Period>){
    setDraft(draft.map((p,index)=>index===i?{...p,...change}:p));
  }
  function apply(){
    setDraft(groupSelected(draft,chosen,target,half,name.trim()));
    choose(new Set());setName('');setTarget('');
  }
  return <Modal title={'划分时间段 · '+season.name} onCancel={onClose}>
    <div className="cs-page cs-editor">
      <p>勾选同期赛事，合到一个新时间段或移入已有时间段。可先填名称创建空时间段，之后再加赛事。{draft.length>24&&'翻页会保留勾选。'}</p>
      <div className="cs-scroll">
        <PeriodList periods={draft} editor>{(p,i)=><div key={p.id} className="cs-block">
          <div className="cs-tools"><b>第 {i+1} 期</b>
            <button aria-label={'第'+(i+1)+'期上移'} disabled={!i} onClick={()=>setDraft(rearrange(draft,i,i-1))}>↑</button>
            <button aria-label={'第'+(i+1)+'期下移'} disabled={i===draft.length-1} onClick={()=>setDraft(rearrange(draft,i,i+1))}>↓</button>
            {!p.items.length&&<button onClick={()=>{setDraft(draft.filter(v=>v!==p));if(target===p.id)setTarget('')}}>删除空期</button>}
          </div>
          <div className="cs-tools"><input maxLength={60} aria-label={'第'+(i+1)+'期名称'} value={p.name} placeholder="时间段名称（可选）" onChange={e=>replace(i,{name:e.target.value})}/>
            <label>半衰期 <select value={p.half} onChange={e=>replace(i,{half:+e.target.value})}>{halfOptions(season.stable).map(n=><option key={n} value={n}>{n} 期</option>)}</select></label>
          </div>
          {p.items.map(it=><label className="cs-choice" key={it.id}>
            <input type="checkbox" checked={chosen.has(it.id)} onChange={e=>{
              const next=new Set(chosen);if(e.target.checked)next.add(it.id);else next.delete(it.id);choose(next);
            }}/>
            <span>{facts.get(it.id)?.name??'缺少原档'} · {it.level}</span></label>)}
        </div>}</PeriodList>
      </div>
      <div className="cs-tools">
        <span>已选 {chosen.size} 届</span>
        <select aria-label="移动到时间段" value={target} onChange={e=>{setTarget(e.target.value);setName('')}}>
          <option value="">新时间段</option>
          {draft.map((p,i)=><option key={p.id} value={p.id}>{title(p,i)}</option>)}
        </select>
        {!target&&<input aria-label="新时间段名称" maxLength={60} placeholder="例如 春季各赛区" value={name} onChange={e=>setName(e.target.value)}/>}
        <button disabled={!chosen.size&&(!!target||!name.trim())} onClick={apply}>{target?'移入该期':chosen.size?'合为新一期':'新建空期'}</button>
        {!!chosen.size&&<button onClick={()=>choose(new Set())}>清空选择</button>}
      </div>
      <small>默认半衰期 {half} 期。上早下晚，空期不衰减。</small>
      {stale&&<p role="alert">存档已变化，请关闭后重新划分。</p>}
      <div className="cs-tools"><button onClick={onClose}>取消</button>
        <button className="cs-primary" disabled={stale||!!chosen.size||!!name.trim()||!draft.length} onClick={()=>onPreview(withPeriods(season,draft))}>预览划分</button>
      </div>
    </div>
  </Modal>
}
