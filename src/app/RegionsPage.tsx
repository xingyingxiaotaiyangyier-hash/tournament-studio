import { useMemo, useState } from 'react';
import type { WorkspaceController } from '../components/ParticipantsPanel';
import type { MultiStageController } from '../application/useMultiStageWorkspace';
import { archiveRegion, createRegion, regionById, regionLabel, regionMembers, renameRegion, setParticipantRegion, unarchiveRegion } from '../application/regions';
import { assertParticipantRegionChangeAllowed } from '../application/teamLifecycle';
import { eventCatalog, recordsForRegion } from '../application/eventCatalog';
import { Modal } from '../components/Modal';
import { StatusPill } from '../components/stage/StagePanel';

export function RegionsPage({ store, swissStore, onOpenEvent, onCreateEvent, onGoTeams }: {
  store: WorkspaceController; swissStore: MultiStageController;
  onOpenEvent: (key: string) => void; onCreateEvent: (regionId?: string) => void; onGoTeams: () => void;
}) {
  const regions = store.state.regions ?? [];
  const records = useMemo(() => eventCatalog(store.state, swissStore.state), [store.state, swissStore.state]);
  const [selectedId, setSelectedId] = useState<string | null>(() => regions.find(region => !region.archivedAt)?.id ?? regions[0]?.id ?? null);
  const selected = selectedId ? regionById(store.state, selectedId) : undefined;
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [duplicateAck, setDuplicateAck] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [archiving, setArchiving] = useState(false);
  const [addingId, setAddingId] = useState('');
  const now = () => new Date().toISOString();
  const duplicate = regions.some(region => region.name === name.trim());
  const create = async () => {
    if (!name.trim()) { store.reportError('请输入赛区名称。'); return; }
    if (await store.update(state => createRegion(state, name, now()), '赛区已创建。')) {
      setCreating(false); setName(''); setDuplicateAck(false);
    }
  };
  const targetPerson = addingId ? store.state.participants.find(person => person.id === addingId) : undefined;
  const available = store.state.participants.filter(person => person.regionId !== selected?.id);
  const changeTeamRegion = (participantId: string, targetId: string | null) => {
    try {
      if (!selected) throw new Error('赛区不存在。');
      if (selected.archivedAt) throw new Error('赛区已归档，不能调整成员。');
      assertParticipantRegionChangeAllowed(store.state, swissStore.state, participantId);
      store.update(state => setParticipantRegion(state, participantId, targetId, now()),
        targetId ? '战队赛区已更新。' : '战队已移出赛区并设为未分配。');
    } catch (error) { store.reportError(error instanceof Error ? error.message : '赛区成员未保存。'); }
  };
  return <div className="page-stack">
    <header className="page-header">
      <div><p className="page-eyebrow">REGIONS</p><h1>赛区</h1><p className="page-subtitle">赛区是长期存在的独立实体，可拥有多项赛事；成员关系由战队档案的当前赛区决定。转区不会改写历史赛事快照。</p></div>
      <div className="header-actions"><button type="button" className="wb-button primary" onClick={() => setCreating(true)}>＋ 新建赛区</button><button type="button" className="wb-button" onClick={onGoTeams}>队伍管理</button></div>
    </header>
    <div className="stat-strip">
      <div className="stat-tile"><span>赛区</span><strong>{regions.length}</strong><small>{regions.filter(region => !region.archivedAt).length} 个活跃 / {regions.filter(region => region.archivedAt).length} 个归档</small></div>
      <div className="stat-tile"><span>已分配战队</span><strong>{store.state.participants.filter(person => person.regionId).length}</strong><small>每支最多一个赛区</small></div>
      <div className="stat-tile"><span>未分配战队</span><strong>{store.state.participants.filter(person => !person.regionId).length}</strong><small>可参加独立赛事</small></div>
      <div className="stat-tile"><span>赛区赛事</span><strong>{records.filter(record => record.regionId).length}</strong><small>独立赛事另计 {records.filter(record => !record.regionId).length} 项</small></div>
    </div>
    <div className="regions-layout">
      <section className="panel-card regions-main">
        <header><div><p className="panel-eyebrow">REGION LIBRARY</p><h2>全部赛区</h2></div><span className="panel-note">{regions.length} 个</span></header>
        {!regions.length ? <div className="empty-block"><span aria-hidden="true">◇</span><strong>还没有赛区</strong><p>创建赛区后可以加入战队，并从赛区入口创建赛事。</p><button type="button" className="wb-button primary" onClick={() => setCreating(true)}>创建赛区</button></div>
          : <div className="region-grid">{regions.map(region => {
            const members = regionMembers(store.state, region.id).length;
            const events = records.filter(record => record.regionId === region.id).length;
            return <article className={`region-card ${selected?.id === region.id ? 'is-selected' : ''} ${region.archivedAt ? 'is-archived' : ''}`} key={region.id}>
              <header><div className="region-title"><h3>{regionLabel(region, regions)}</h3><StatusPill tone={region.archivedAt ? 'idle' : members ? 'active' : 'idle'}>{region.archivedAt ? '已归档' : `${members} 支战队`}</StatusPill></div></header>
              <dl className="summary-list"><div><dt>所属赛事</dt><dd>{events} 届</dd></div><div><dt>成员</dt><dd>{members} 支</dd></div></dl>
              <div className="region-actions"><button type="button" className="wb-button" onClick={() => setSelectedId(region.id)}>查看详情</button>{!region.archivedAt && <button type="button" className="link-button" onClick={() => { setSelectedId(region.id); onCreateEvent(region.id); }}>从此赛区创建赛事</button>}</div>
            </article>;
          })}</div>}
      </section>
      <aside className="panel-card regions-side region-detail">
        {!selected ? <div className="empty-block"><strong>选择一个赛区</strong><p>查看所属战队与赛事。</p></div> : <>
          <header className="region-detail-head"><div><p className="panel-eyebrow">REGION DETAIL</p><h2>{selected.name}</h2><p className="panel-lead">{selected.archivedAt ? '赛区已归档，现有历史赛事保留，不能再创建新赛事或调整成员。' : '赛区独立存在；转区只改变战队当前归属，不改变历史赛事快照。'}</p></div><StatusPill tone={selected.archivedAt ? 'idle' : 'active'}>{selected.archivedAt ? '已归档' : '活跃'}</StatusPill></header>
          <div className="region-detail-actions">
            <button type="button" className="wb-button" disabled={!!selected.archivedAt} onClick={() => { setRenaming(true); setRenameValue(selected.name); }}>重命名</button>
            {!selected.archivedAt ? <button type="button" className="wb-button" onClick={() => setArchiving(true)}>归档赛区</button> : <button type="button" className="wb-button" onClick={() => store.update(state => unarchiveRegion(state, selected.id, now()), '赛区已取消归档。')}>取消归档</button>}
            {!selected.archivedAt && <button type="button" className="wb-button primary" onClick={() => onCreateEvent(selected.id)}>从此赛区创建赛事</button>}
          </div>
          <section className="region-detail-section"><header><h3>所属战队 <span>{regionMembers(store.state, selected.id).length}</span></h3></header>
            {regionMembers(store.state, selected.id).length ? <div className="region-member-list">{regionMembers(store.state, selected.id).map(person => <div key={person.id}><span className="seed-avatar seed-known">{person.name.slice(0, 1)}</span><strong>{person.name}</strong><button type="button" className="link-button muted" disabled={!!selected.archivedAt || store.blocked} onClick={() => changeTeamRegion(person.id, null)}>移出赛区</button></div>)}</div> : <p className="empty-line">尚未加入战队。</p>}
            <div className="region-add-row"><select aria-label={`添加到 ${selected.name} 的战队`} value={addingId} disabled={!!selected.archivedAt || !available.length} onChange={event => setAddingId(event.target.value)}><option value="">选择战队加入…</option>{available.map(person => <option key={person.id} value={person.id}>{person.name} · {person.regionId ? (regions.find(region => region.id === person.regionId)?.name ?? '其他赛区') : '未分配'}</option>)}</select><button type="button" className="wb-button" disabled={!targetPerson || !!selected.archivedAt || store.blocked} onClick={() => { if (!targetPerson) return; changeTeamRegion(targetPerson.id, selected.id); setAddingId(''); }}>加入赛区</button></div>
          </section>
          <section className="region-detail-section"><header><h3>所属赛事 <span>{recordsForRegion(records, selected.id).length}</span></h3></header>
            {recordsForRegion(records, selected.id).length ? <div className="region-event-list">{recordsForRegion(records, selected.id).map(record => <button type="button" key={record.key} onClick={() => onOpenEvent(record.key)}><span><strong>{record.name}</strong><small>{record.status}{record.champion ? ` · 冠军：${record.champion}` : ''}</small></span><b>→</b></button>)}</div> : <p className="empty-line">该赛区还没有赛事。可以从这里创建赛区赛事。</p>}
          </section>
        </>}
      </aside>
    </div>
    {creating && <Modal title="新建赛区" onCancel={() => { setCreating(false); setName(''); setDuplicateAck(false); }}>
      <p>赛区独立于赛事长期存在，创建后可以加入战队、查看所属赛事并归档。</p>
      <label className="field">赛区名称<input aria-label="新赛区名称" value={name} maxLength={40} autoFocus onChange={event => { setName(event.target.value); setDuplicateAck(false); }} placeholder="例如：中国赛区" /></label>
      {duplicate && <div className="warning-notice"><p>已存在同名赛区。系统不会自动合并，两个同名赛区会分别保留。</p><label><input type="checkbox" checked={duplicateAck} onChange={event => setDuplicateAck(event.target.checked)} />我确认继续创建同名赛区</label></div>}
      <div className="dialog-actions"><button type="button" className="secondary-button" onClick={() => { setCreating(false); setName(''); setDuplicateAck(false); }}>取消</button><button type="button" className="primary-button" disabled={store.blocked || !name.trim() || (duplicate && !duplicateAck)} onClick={create}>创建赛区</button></div>
    </Modal>}
    {renaming && selected && <Modal title="重命名赛区" onCancel={() => setRenaming(false)}>
      <label className="field">赛区名称<input aria-label="赛区名称" value={renameValue} maxLength={40} autoFocus onChange={event => setRenameValue(event.target.value)} /></label>
      <div className="dialog-actions"><button type="button" className="secondary-button" onClick={() => setRenaming(false)}>取消</button><button type="button" className="primary-button" disabled={store.blocked || !renameValue.trim()} onClick={async () => { if (await store.update(state => renameRegion(state, selected.id, renameValue, now()), '赛区名称已更新。')) setRenaming(false); }}>保存</button></div>
    </Modal>}
    {archiving && selected && <Modal title="归档赛区？" onCancel={() => setArchiving(false)}>
      <p>归档后「{selected.name}」仍保留全部战队归属和所属赛事，但不能再创建新赛事或调整成员。不会删除战队或历史赛事。</p>
      <div className="dialog-actions"><button type="button" className="secondary-button" onClick={() => setArchiving(false)}>取消</button><button type="button" className="primary-button" disabled={store.blocked} onClick={async () => { if (await store.update(state => archiveRegion(state, selected.id, now()), '赛区已归档。')) setArchiving(false); }}>确认归档</button></div>
    </Modal>}
  </div>;
}
