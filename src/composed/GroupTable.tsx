import {groupTotals} from '../groupStage/engine';
import {metric,qualification} from './qualification';
import type {ComposedView} from './model';

export function GroupTable({group,view,groupId,choose,isTie,done,standalone}:{
  group:ComposedView['group'];view:ComposedView;groupId:string;choose:(id:string)=>void;isTie:boolean;done:boolean;standalone:boolean;
}){
  const shownGroup=group.groups.find(g=>g.id===groupId)??group.groups[0];
  const q=qualification(view);
  return <><nav className="dialog-actions">{group.groups.map(g => <button key={g.id} className={g.id===shownGroup?.id?'sg-current':''} onClick={() => {choose(g.id);}}>{g.id}组</button>)}</nav><section className="panel-card"><h2>{group.groups.find(g => g.id === groupId)?.id ?? group.groups[0]!.id}组排名</h2><div className="combo-table"><table><thead><tr><th>排名</th><th>战队</th><th>{group.scoring.mode === 'score' ? '胜/平/负' : '胜/负'}</th><th>{group.scoring.mode === 'score' ? '积分' : '净胜分'}</th><th>状态</th></tr></thead><tbody>{(() => { const g = group.groups.find(g => g.id === groupId) ?? group.groups[0]!; const totals = groupTotals(group); const order = isTie || q.error ? g.entryIds : q.rows.filter(r => r.groupId === g.id).map(r => r.entryId); return order.map(id => { const row = totals.find(r => r.entryId === id)!, rank = !isTie ? q.rows.find(r => r.entryId === id) : undefined; return <tr key={id}><td>{rank?.rank ?? '—'}{rank?.tied ? '（同分）' : ''}</td><td>{group.entries.find(e => e.id === id)!.displayName}</td><td>{row.wins}/{group.scoring.mode === 'score' ? row.draws + '/' : ''}{row.losses}</td><td>{group.scoring.mode === 'bo' ? row.difference : view.rules.points ? metric(group, view.rules, row) : '待配置'}</td><td>{done && rank ? q.pending.some(p => p.entryIds.includes(id)) ? '待加赛' : rank.qualifies ? standalone ? '出线' : '晋级' : '淘汰' : '进行中'}</td></tr>; }); })()}</tbody></table></div></section></>;
}
