import { withBrowserWrite } from '../infrastructure/browserWrite';
import { useState } from 'react';
import {useDraftFields} from './draftFields';
import type { useWorkspace } from '../application/useWorkspace';
import type { MultiStageController } from '../application/useMultiStageWorkspace';
import { assignSeed, saveParticipant, resizeRegistration } from '../core/participants';
import { regionLabel, setParticipantRegion } from '../application/regions';
import { assertParticipantRegionChangeAllowed } from '../application/teamLifecycle';
import { planTeamDeletion } from '../application/teamDeletion';
import { deleteTeamWithLock } from '../infrastructure/teamDeletionTransaction';
import { QuickTeams } from './QuickTeams';
import { Modal } from './Modal';

export type WorkspaceController = ReturnType<typeof useWorkspace>;

export function SeedEditor({ store }: { store: WorkspaceController }) {
  return <div className="seed-grid">{store.state.registration.map((id, index) => <label className="field" key={index}>种子 {index + 1}
    <select aria-label={`种子 ${index + 1}`} value={id} disabled={store.blocked} onChange={event => store.update(state => assignSeed(state, index + 1, event.target.value), '报名草稿已保存。')}>
      <option value="">请选择队伍</option>
      {store.state.participants.map(person => <option key={person.id} value={person.id} disabled={person.id !== id && store.state.registration.includes(person.id)}>{person.name}</option>)}
    </select>
  </label>)}</div>;
}

export function ParticipantsPanel({ store, swissStore, onCreate }: { store: WorkspaceController; swissStore: MultiStageController; onCreate: () => void }) {
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [deletingError, setDeletingError] = useState('');
  const [quickOpen, setQuickOpen] = useState(false);
  const [filter, setFilter] = useState('all');
  const draft=useDraftFields(JSON.stringify(['team',editing,store.state.participants.find(p=>p.id===editing)?.name]),{name},v=>setName(v.name!));
  const regions = store.state.regions ?? [];
  const unassigned = store.state.participants.filter(person => !person.regionId).length;
  const visible = store.state.participants.filter(person => filter === 'all' || (filter === '__unassigned__' ? !person.regionId : person.regionId === filter));
  const regionName = (id?: string) => id ? regions.find(region => region.id === id)?.name ?? '未知赛区' : '未分配';
  const deletionPlan = deleting ? planTeamDeletion(store.state, swissStore.state, deleting) : null;
  const deleteTeam = async () => {
    if (!deletionPlan) return;
    setDeletingError('');
    try {
      const expected = { workspaceRaw: store.rawSnapshot(), multiRaw: swissStore.rawSnapshot() };
      await withBrowserWrite(port => deleteTeamWithLock(port, deletionPlan.participant.id, new Date().toISOString(), expected));
      setDeleting(null);
      store.reload();
      swissStore.reload();
      store.reportError('');
    } catch (error) {
      setDeletingError(error instanceof Error ? error.message : '删除战队失败，未产生部分修改。');
    }
  };
  const changeRegion = (personId: string, targetId: string | null) => {
    try {
      if (targetId) {
        const target = regions.find(region => region.id === targetId);
        if (!target) throw new Error('赛区不存在。');
        if (target.archivedAt) throw new Error('赛区已归档，不能加入新战队。');
      }
      assertParticipantRegionChangeAllowed(store.state, swissStore.state, personId);
      const person = store.state.participants.find(item => item.id === personId);
      if (!person) throw new Error('战队不存在。');
      store.update(state => setParticipantRegion(state, personId, targetId, new Date().toISOString()), targetId ? `已将“${person.name}”加入 ${regionName(targetId)}。` : `已将“${person.name}”设为未分配赛区。`);
    } catch (error) { store.reportError(error instanceof Error ? error.message : '赛区变更未保存。'); }
  };
  return <>
    <section className="info-panel panel-first">
      <header className="panel-inline-head"><div><h2>队伍档案 <span className="small-label">{store.state.participants.length} 支</span></h2><p>一支战队最多属于一个赛区；转区不会改写历史赛事中的报名快照。</p></div><label className="field compact-field">筛选<select aria-label="筛选队伍赛区" value={filter} onChange={event => setFilter(event.target.value)}><option value="all">全部队伍</option><option value="__unassigned__">未分配赛区（{unassigned}）</option>{regions.map(region => <option key={region.id} value={region.id}>{regionLabel(region, regions)}</option>)}</select></label></header>
      <button className="secondary-button" disabled={store.blocked} onClick={() => setQuickOpen(true)}>快速选队</button>
      <form {...draft} className="inline-form" data-draft-context={editing?'编辑队伍 '+editing:'新增队伍'} onSubmit={async event => {
        event.preventDefault();
        if (await store.update(state => saveParticipant(state, editing ?? crypto.randomUUID(), name), editing ? '队伍档案已更新。' : '队伍已新增。')) { setName(''); setEditing(null); }
      }}>
        <label className="field">队伍名称<input aria-label="队伍名称" value={name} maxLength={60} required onChange={event => setName(event.target.value)} placeholder="例如：北辰队" /></label>
        <button className="primary-button" disabled={store.blocked}>{editing ? '保存修改' : '新增队伍'}</button>
        {editing && <button type="button" className="text-button" onClick={() => { setEditing(null); setName(''); }}>取消编辑</button>}
      </form>
      <div className="participant-list">{visible.map(person => {
        const currentRegion = person.regionId ? regions.find(region => region.id === person.regionId) : undefined;
        return <div className="participant-row team-manage-row" key={person.id}>
          <span className="seed-avatar seed-known">{person.name.slice(0, 1)}</span>
          <div className="team-manage-name"><strong>{person.name}</strong><small>{regionName(person.regionId)}{currentRegion?.archivedAt ? ' · 已归档' : ''}</small></div>
          <label className="field team-region-field">所属赛区<select aria-label={`${person.name} 所属赛区`} value={person.regionId ?? ''} disabled={store.blocked} onChange={event => changeRegion(person.id, event.target.value || null)}>
            <option value="">未分配赛区</option>
            {regions.map(region => <option key={region.id} value={region.id}>{regionLabel(region, regions)}</option>)}
          </select></label>
          <span className="row-actions"><button className="text-button" aria-label={`编辑 ${person.name}`} onClick={() => { setEditing(person.id); setName(person.name); }}>编辑</button><button className="text-button danger-text" aria-label={`删除 ${person.name}`} disabled={store.blocked} onClick={() => { setDeleting(person.id); setDeletingError(''); }}>删除</button></span>
        </div>;
      })}</div>
      {!visible.length && <p className="empty-hint">当前筛选下没有队伍。</p>}
      {!store.state.participants.length && <p className="empty-hint">还没有队伍，请先添加参赛所需数量。</p>}
      <p className="side-note">删除战队前会检查全部关联赛事：存在未完成赛事时禁止删除；全部完成后会先锁定尚未锁定的关联赛事，再删除全局档案。历史赛事中的名称、队标、赛区和身份快照会保留。</p>
    </section>
    <section className="info-panel"><h2>下一届赛事 · 种子设置</h2><p>每个席位选择一支不同队伍。调整这里不会改变已创建赛事的对阵。</p><label className="field">报名人数<select aria-label="报名人数" disabled={store.blocked} value={store.state.registration.length} onChange={event => store.update(state => resizeRegistration(state, Number(event.target.value) as 8 | 10), '报名席位已调整，既有赛事不变。')}><option value="8">8 人单败</option><option value="10">10 人双败</option></select></label><SeedEditor store={store} /><button className="primary-button" onClick={onCreate}>前往创建赛事 →</button></section>
    {quickOpen && <QuickTeams store={store} onCreate={onCreate} onClose={() => setQuickOpen(false)} />}
    {deletionPlan && <Modal title={deletionPlan.blocked.length ? '无法删除战队' : '锁定关联赛事并删除战队？'} onCancel={() => { setDeleting(null); setDeletingError(''); }}>
      {deletionPlan.blocked.length ? <>
        <p>「{deletionPlan.participant.name}」仍有未完成赛事，删除已阻止。请先完成或删除以下赛事：</p>
        <ul className="delete-event-list">{deletionPlan.blocked.map(ref => <li key={ref.key}><strong>{ref.name}</strong><span>{ref.started ? '进行中' : '尚未开始'}</span></li>)}</ul>
        <p>本次没有锁定任何赛事，也没有删除任何档案。</p>
      </> : <>
        <p>即将删除「{deletionPlan.participant.name}」的全局档案和报名草稿席位。历史赛事中的名称、队标、赛区和参赛身份快照会保留。</p>
        {deletionPlan.toLock.length ? <>
          <p>删除前将锁定以下尚未锁定的关联赛事。锁定后无法再修改比分、模拟、撤销、赛制或历史：</p>
          <ul className="delete-event-list">{deletionPlan.toLock.map(ref => <li key={ref.key}><strong>{ref.name}</strong><span>已完成 · 将锁定</span></li>)}</ul>
        </> : <p>关联赛事均已锁定或没有关联赛事，无需额外锁定。</p>}
        <p className="warning-notice">锁定和删除会在同一个事务中完成；任一写入失败都会恢复到操作前，不会出现部分锁定或只删除一半的状态。</p>
        {deletingError && <p role="alert">{deletingError}</p>}
      </>}
      <div className="dialog-actions">
        <button type="button" className="secondary-button" onClick={() => { setDeleting(null); setDeletingError(''); }}>{deletionPlan.blocked.length ? '知道了' : '取消'}</button>
        {!deletionPlan.blocked.length && <button type="button" className="danger-button" onClick={deleteTeam} disabled={store.blocked}>锁定并删除战队</button>}
      </div>
    </Modal>}
  </>;
}
