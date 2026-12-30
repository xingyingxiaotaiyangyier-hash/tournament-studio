import { useState } from 'react';
import { newEventBo } from '../core/scorekeeping/config';
import type { WorkspaceController } from '../components/ParticipantsPanel';
import type { MultiStageController } from '../application/useMultiStageWorkspace';
import { TeamPicker } from '../components/TeamPicker';
import type { SimulationConfig } from '../core/strength';
import { SimulationFields } from './Configuration';
import { createComposed } from './registration';
import { insertComposed } from './storage';
import { groupDraw } from './groupDraw';
import './standalone.css';

const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0]!;
export function GroupCreation({store, multi, onCreated, initialRegionId}: {
  store: WorkspaceController; multi: MultiStageController; onCreated: () => void; initialRegionId?: string
}) {
  const [name, setName] = useState('');
  const [count, setCount] = useState(2), [top, setTop] = useState(2), [bo, setBo] = useState<number>(newEventBo.group);
  const [ids, setIds] = useState<string[]>([]);
  const [seed, setSeed] = useState(newSeed);
  const [manual, setManual] = useState<Record<string, number>>();
  const [config, setConfig] = useState<SimulationConfig>({version: 2, mode: 'strength', ratings: {}, grades: {}});
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const groups = groupDraw(ids, count, seed, manual);
  const names = new Map(store.state.participants.map(p => [p.id,p.name]));
  const entrants = ids.map(id => ({id, displayName: names.get(id) ?? id}));
  const sizes = groups.map(g => g.participantIds.length);
  const matches = sizes.reduce((sum,n) => sum + n * (n-1) / 2, 0);
  const issue = Math.min(...sizes) < 2 ? '每组至少需要 2 支队伍' :
    Math.max(...sizes) > 32 ? '每组最多 32 支队伍' :
    Math.min(...sizes) < top ? '出线名额超过了最小组的队伍数，请调整分组或名额' : '';
  const options = (n:number) => Array.from({length:n},(_,i)=><option key={i} value={i+1}>{i+1}</option>);
  async function submit() {
    if (busy || issue) return;
    setBusy(true); setError('');
    try {
      const id = crypto.randomUUID();
      const order = groups.flatMap(g => g.participantIds);
      const key = (i:number) => id + ':entry:' + (i+1);
      const event = createComposed(store.state, {
        id, name: name.trim(), at: new Date().toISOString(), groups, standalone:true, playoffs:null, regionSeeds:{},
        scoring:{mode:'bo',bestOf:bo},
        rules:{points:null,boRanking:'wins',perGroup:Object.fromEntries(groups.map(g=>[g.id,top]))},
        simulation:{version:2,mode:config.mode,
          ratings:Object.fromEntries(order.map((p,i)=>[key(i),config.ratings[p] ?? 1500])),
          grades:Object.fromEntries(order.map((p,i)=>[key(i),config.grades?.[p] ?? 'B']))}
      });
      if (await multi.update(s=>insertComposed(s,event),'独立小组赛已创建，分组已保存。')) onCreated();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <form className="page-stack sg-setup" data-draft-values={JSON.stringify({name,count,top,bo,ids,seed,manual,config})}
    onSubmit={e=>{e.preventDefault();void submit()}}>
    <label className="field">赛事名称<input required aria-label="赛事名称" placeholder="例如 春季赛预选赛" value={name} onChange={e=>setName(e.target.value)}/></label>
    <div className="sg-fields">
      <label className="field">小组数量<select aria-label="小组数量" value={count} onChange={e=>{
        const n=Number(e.target.value);
        setCount(n);
        if(manual)setManual(Object.fromEntries(ids.map((id,i)=>[id,(manual[id] ?? i)%n])));
      }}>{options(26)}</select></label>
      <label className="field">每组取前几名<select aria-label="每组取前几名" value={top} onChange={e=>setTop(Number(e.target.value))}>{options(32)}</select></label>
      <label className="field">小组 BO<input type="number" required min={1} max={999} step={2} value={bo || ''} onChange={e=>setBo(Number(e.target.value))}/></label>
    </div>
    <TeamPicker participants={store.state.participants} regions={store.state.regions ?? []} selected={ids}
      regionId={initialRegionId} limit={32*count} grouped onChange={next=>{
        if(manual){
          const assignment = {...manual};
          for(const id of next)if(!ids.includes(id))assignment[id]=sizes.indexOf(Math.min(...sizes));
          setManual(assignment);
        }
        setIds(next);setError('');
      }}/>
    <section className="sg-preview">
      <div className="sg-head"><strong>分组预览</strong>
        <div role="group" aria-label="分组方式" className="sg-switch">
          <button type="button" aria-pressed={!manual} onClick={()=>setManual(undefined)}>随机抽签</button>
          <button type="button" aria-pressed={!!manual} onClick={()=>setManual(Object.fromEntries(groups.flatMap((g,i)=>g.participantIds.map(id=>[id,i]))))}>手动分组</button>
        </div>
        {!manual && <button className="sg-redraw" type="button" disabled={count===1||ids.length<2} onClick={()=>setSeed(newSeed())}>重新抽签</button>}
      </div>
      <p className="form-help">{manual?'点队名旁的组别即可换组。':'随机均分，创建时按当前预览保存。'}按胜场排名，两队同分看交手，三队及以上同分且影响出线名次时加赛。</p>
      <div className="sg-grid">{groups.map((g,i)=><div className="sg-card" key={g.id}>
        <strong>{g.id} 组 · {sizes[i]} 队</strong>
        {g.participantIds.map(id=><div className="sg-team" key={id}><span>{names.get(id)}</span>
          {manual&&<select aria-label={names.get(id)+' 的分组'} value={i} onChange={e=>setManual({...manual,[id]:Number(e.target.value)})}>
            {groups.map((dest,index)=><option key={dest.id} value={index}>{dest.id} 组</option>)}
          </select>}</div>)}
      </div>)}</div>
    </section>
    <details><summary>模拟模式与队伍实力</summary><SimulationFields entries={entrants} config={config} onChange={setConfig}/></details>
    <div className="sg-head"><button className="primary-button" disabled={busy||store.blocked||multi.blocked||!!issue}>创建独立小组赛</button>
      <span role="status">{issue || matches+' 场单循环 · 共 '+count*top+' 个出线名额'}</span></div>
    {error&&<p className="warning-notice" role="alert">{error}</p>}
  </form>;
}
