import {formatName} from '../app/formatName';
import { useState } from 'react';
import type { SwissEvent } from '../domain/swissEvent';
import type { MultiStageController } from '../application/useMultiStageWorkspace';
import { swissFinished, swissFormat } from '../application/swissStage';
import { replaySwissEvent } from '../application/swissActions';
import { Modal } from './Modal';
import { EventSummaryCard } from './EventSummaryCard';
import { swissExpectedMatches } from '../core/swiss/state';

export function MultiStageEventCards({ store, onOpen, onDeleted, active = true }: { store: MultiStageController; onOpen: () => void; onDeleted: () => void; active?: boolean }) {
  const [reviewed, setReviewed] = useState<SwissEvent | null>(null);
  return <>{store.state.events.map(event => {
    const view = replaySwissEvent(event).event, playoffs = view.playoffs;
    const completed = view.swiss.rounds.flatMap(r => r.matches).filter(m => m.result?.decision.status === 'decided').length;
    const child = 'tournament' in playoffs ? playoffs.tournament : null;
    const childDone = child?.matches.filter(m => m.status === 'completed').length ?? 0;
    const started = view.swiss.rounds.some(r => r.startedAt !== null);
    const total = swissExpectedMatches(event.entries.length), four = event.entries.length === 8, title = four ? '四强' : '八强';
    const finished = swissFinished(event,view);
    const stage = child ? `${title} · ${formatName(child.template.name)}` : view.swiss.status === 'completed' ? `待配置${title}` : view.swiss.rounds.length ? `瑞士轮 · 第 ${view.swiss.rounds.length} 轮` : '瑞士轮 · 待配置首轮';
    const locked = event.lockedAt !== undefined;
    return <EventSummaryCard key={event.id} name={event.name} format={event.standalone ? swissFormat(event) : four ? '8人瑞士轮 + 四强单败' : '16人瑞士轮 + 八强淘汰赛'} stage={finished ? '赛事结束' : stage} status={finished ? '已完成' : started || child ? '进行中' : '未开始'} completed={completed + childDone} total={total + (child?.matches.length ?? 0)} progress={`瑞士轮 ${completed} / ${total} 场 · ${event.standalone ? (finished?'已晋级 ':'晋级名额 ')+view.swiss.rules.qualifiersCount+' 队' : child ? `${title} ${childDone} / ${child.matches.length} 场` : `${title}待配置`}`} current={active && store.state.activeEventId === event.id}>
      <button className="primary-button" disabled={store.blocked} onClick={async () => { if (await store.update(s => ({ ...s, activeEventId: event.id }), '已打开赛事。')) onOpen(); }}>打开赛事</button>{locked ? <span className="locked-chip">已锁定</span> : <button className="secondary-button event-delete" disabled={store.blocked} onClick={() => setReviewed(event)}>删除赛事</button>}</EventSummaryCard>;
  })}{reviewed && <Modal title="确认删除赛事" onCancel={() => setReviewed(null)}><p>即将删除：<strong>{reviewed.name}</strong></p><p>瑞士轮、{!reviewed.standalone&&'淘汰赛、'}历史与撤销记录一并删除。请先导出多阶段存档备份；其他赛事保持不变。</p>{store.error && <p role="alert">{store.error}</p>}<div className="dialog-actions"><button className="secondary-button" onClick={() => setReviewed(null)}>取消</button><button className="primary-button" disabled={store.blocked} onClick={async () => {
    if (await store.update(s => {
      if (reviewed.lockedAt) throw new Error('已锁定赛事不能删除。');
      if (JSON.stringify(s.events.find(e => e.id === reviewed.id)) !== JSON.stringify(reviewed)) throw new Error('赛事已经变化，请重新确认');
      return { ...s, events: s.events.filter(e => e.id !== reviewed.id), activeEventId: s.activeEventId === reviewed.id ? null : s.activeEventId };
    }, '赛事已删除。', undefined, reviewed)) { setReviewed(null); onDeleted(); }
  }}>确认删除赛事</button></div></Modal>}</>;
}
