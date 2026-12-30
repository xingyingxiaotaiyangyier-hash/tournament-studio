import type { ComposedView } from './model';
import type { qualification } from './qualification';

export function GroupResults({view, rows}: {view:ComposedView; rows:ReturnType<typeof qualification>['rows']}) {
  const names = new Map(view.group.entries.map(e=>[e.id,e.displayName]));
  const qualifiers = rows.filter(r=>r.qualifies);
  return <section className="panel-card sg-results">
    <h2>出线名单 · {qualifiers.length} 队</h2>
    <div className="sg-grid">{view.group.groups.map(g=><div key={g.id} className="sg-card">
      <strong>{g.id} 组</strong>
      {qualifiers.filter(row=>row.groupId===g.id).map(row=><div className="sg-team" key={row.entryId}>
        <span><span className="sg-place">第 {row.rank} 名</span>{names.get(row.entryId)}</span>
      </div>)}
    </div>)}</div>
  </section>;
}
