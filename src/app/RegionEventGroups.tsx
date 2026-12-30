import type { WorkspaceController } from '../components/ParticipantsPanel';
import type { MultiStageController } from '../application/useMultiStageWorkspace';
import { eventCatalog, groupedEvents, type EventRecord } from '../application/eventCatalog';
import { StatusPill } from '../components/stage/StagePanel';

export function RegionEventGroups({ store, swissStore, onOpen }: {
  store: WorkspaceController; swissStore: MultiStageController;
  onOpen: (family: 'legacy' | 'swiss' | 'composed', id: string) => void;
}) {
  const records = eventCatalog(store.state, swissStore.state);
  const { groups, independent } = groupedEvents(records, store.state.regions ?? []);
  const duplicateNames = new Set(groups.map(group => group.name).filter((name, index, names) => names.indexOf(name) !== index));
  const section = (key: string, title: string, subtitle: string, items: EventRecord[], archived = false) => <section className="region-event-group" key={key}>
    <header><div><h2>{title}</h2><p>{subtitle}</p></div><span className="panel-note">{items.length} 届{archived ? ' · 赛区已归档' : ''}</span></header>
    {items.length ? <div className="region-event-rows">{items.map(record => <button type="button" className="region-event-row" key={record.key} onClick={() => onOpen(record.family, record.id)}>
      <span className="region-event-main"><strong>{record.name}{record.champion ? `（冠军：${record.champion}）` : ''}</strong><small>{record.format} · 开始于 {new Date(record.startAt).toLocaleDateString('zh-CN')} · {record.completed} / {record.total} 场</small></span>
      <StatusPill tone={record.status === '已完成' ? 'complete' : record.status === '进行中' ? 'active' : 'idle'}>{record.status}</StatusPill>
      <b aria-hidden="true">→</b>
    </button>)}</div> : <p className="empty-line">该分组暂无赛事。</p>}
  </section>;
  return <div className="region-events-page">
    <div className="region-events-intro"><div><strong>按赛区查看同一份赛事数据</strong><p>主界面的“全部赛事”不会隐藏任何赛事；这里只做分组展示。同一赛区按现有开始时间倒序；没有开始时间时使用创建时间。</p></div><span className="small-chip">{records.length} 届赛事 · {groups.length} 个赛区</span></div>
    {groups.map(group => section(`region:${group.id}`, duplicateNames.has(group.name) ? `${group.name} · ${group.id.slice(0, 6)}` : group.name, group.archived ? '已归档赛区，历史赛事仍可查看' : '赛区赛事', group.events, group.archived))}
    {section('independent', '独立赛事', '未归属任何赛区的赛事', independent)}
    {!records.length && <div className="empty-block"><strong>还没有赛事</strong><p>在“新建赛事”中创建独立赛事或赛区赛事。</p></div>}
  </div>;
}
