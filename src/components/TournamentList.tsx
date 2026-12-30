import {formatName} from '../app/formatName';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { Tournament } from '../domain/models';
import type { WorkspaceController } from './ParticipantsPanel';
import { deleteTournament, selectTournament } from '../application/tournamentManagement';
import { Modal } from './Modal';
import { EventSummaryCard } from './EventSummaryCard';
import { eventOverview } from './eventOverview';

export function TournamentList({ store, onCreate, onOpen, onDeleted, extraCount = 0, extraEvents, active = true, showHeading = true }: {
  store: WorkspaceController; onCreate: () => void; onOpen: () => void; onDeleted: () => void;
  extraCount?: number; extraEvents?: ReactNode; active?: boolean; showHeading?: boolean;
}) {
  const [reviewed, setReviewed] = useState<Tournament | null>(null);
  const [failure, setFailure] = useState('');
  return <section aria-label="我的赛事列表">
    {showHeading && <div className="section-title"><h2>我的赛事 <span>{store.state.tournaments.length + extraCount}</span></h2><button className="primary-button" onClick={onCreate}>新建赛事</button></div>}
    {showHeading && <p className="form-help">各赛事独立保存进度、历史和撤销记录。打开赛事即可切换查看；删除前请使用“存档管理”中的统一导出备份。</p>}
    {!store.state.tournaments.length && !extraCount ? <div className="empty-events"><h3>还没有赛事</h3><p>点击“新建赛事”进入赛制配置；尚无队伍时请先到队伍管理添加。</p><button type="button" className="wb-button" onClick={onCreate}>＋ 新建赛事</button></div> : <div className="event-list">{store.state.tournaments.map(t => {
      const summary = eventOverview(t);
      const locked = t.lockedAt !== undefined;
      return <EventSummaryCard key={t.id} name={t.name} format={formatName(t.template.name)} {...summary} total={t.matches.length} progress={`${summary.completed} / ${t.matches.length} 场已完成`} current={active && store.state.activeTournamentId === t.id}>
        <button className="primary-button" disabled={store.blocked} onClick={async () => { if (await store.update(s => selectTournament(s, t.id), '已打开赛事。')) onOpen(); }}>打开赛事</button>{locked ? <span className="locked-chip">已锁定</span> : <button className="secondary-button event-delete" disabled={store.blocked} onClick={() => { setReviewed(t); setFailure(''); }}>删除赛事</button>}
      </EventSummaryCard>;
    })}{extraEvents}</div>}
    {reviewed && <Modal title="确认删除赛事" onCancel={() => setReviewed(null)}>
      <p>即将删除：<strong>{reviewed.name}</strong></p><p>该赛事的全部比赛、历史和撤销记录将一并删除，无法直接撤销。其他赛事、队伍档案及报名设置保持不变。尚未备份时请取消并先导出存档。</p>
      {failure && <p role="alert">{failure}</p>}
      <div className="dialog-actions"><button className="secondary-button" onClick={() => setReviewed(null)}>取消</button><button className="primary-button" disabled={store.blocked} onClick={async () => {
        if (await store.update(s => deleteTournament(s, reviewed.id, JSON.stringify(reviewed)), `已删除赛事“${reviewed.name}”。`)) { setReviewed(null); onDeleted(); }
        else setFailure('删除未保存，赛事仍然保留。请取消后查看页面错误提示。');
      }}>确认删除赛事</button></div>
    </Modal>}
  </section>;
}
