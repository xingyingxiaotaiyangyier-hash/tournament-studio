import type { ReactNode } from 'react';
import './eventList.css';

export function EventSummaryCard({ name, format, stage, status, progress, completed, total, current, children }: {
  name: string; format: string; stage: string; status: '未开始' | '进行中' | '已完成';
  progress: string; completed: number; total: number; current?: boolean; children: ReactNode;
}) {
  return <article className="event-card event-summary" aria-label={name}>
    <div className="event-summary-content">
      <div className="event-summary-heading"><h3>{name}</h3><div className="event-badges">
        {current && <span className="event-current">当前赛事</span>}
        <span className={`event-status event-status-${status === '已完成' ? 'complete' : status === '进行中' ? 'active' : 'new'}`}>{status}</span>
      </div></div>
      <p className="event-format">{format}</p>
      <dl className="event-metadata"><div><dt>当前阶段</dt><dd>{stage}</dd></div><div><dt>比赛进度</dt><dd>{progress}</dd></div></dl>
      <progress className="event-progress" aria-label={`${name}比赛完成进度`} max={total} value={completed} />
    </div>
    <div className="event-actions">{children}</div>
  </article>;
}
