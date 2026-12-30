import type { ReactNode } from 'react';

/** Two-column stage frame: format-specific main area plus one shared operation panel.
 *  `sidePosition="below"` keeps a wide double-elimination canvases readable until a
 *  match is selected; the same summary panel then moves to the right. */
export function StageShell({ main, side, sidePosition = 'right' }: { main: ReactNode; side?: ReactNode; sidePosition?: 'right' | 'below' }) {
  return <div className={`stage-shell ${sidePosition === 'below' ? 'side-below' : ''}`}>
    <div className="stage-main">{main}</div>
    {side && <aside className={`stage-side ${sidePosition === 'below' ? 'is-below' : ''}`} aria-label="比赛详情与操作">{side}</aside>}
  </div>;
}

export function SidePanel({ eyebrow, title, onClose, children }: { eyebrow: string; title: string; onClose?: () => void; children: ReactNode }) {
  return <div className="side-panel">
    <header className="side-head">
      <div><p className="side-eyebrow">{eyebrow}</p><h2>{title}</h2></div>
      {onClose && <button type="button" className="side-close" aria-label="返回阶段概况" onClick={onClose}>×</button>}
    </header>
    {children}
  </div>;
}

export function SideSection({ title, badge, children, collapsible = false, defaultOpen = false }: {
  title: string; badge?: ReactNode; children: ReactNode; collapsible?: boolean; defaultOpen?: boolean;
}) {
  if (collapsible) return <details className="side-section" open={defaultOpen}>
    <summary><span>{title}</span>{badge}</summary>
    <div className="side-section-body">{children}</div>
  </details>;
  return <section className="side-section"><h3><span>{title}</span>{badge}</h3>{children}</section>;
}

export function StatusPill({ tone, children }: { tone: 'idle' | 'active' | 'complete' | 'pending' | 'danger'; children: ReactNode }) {
  return <span className={`status-chip status-${tone}`}><i aria-hidden="true" />{children}</span>;
}

export function ProgressBar({ value, total, label }: { value: number; total: number; label: string }) {
  return <div className="progress-wrap"><div className="progress-meta"><span>{label}</span><strong>{value} / {total}</strong></div><progress max={Math.max(1, total)} value={value} aria-label={label} /></div>;
}

/**
 * Read-only result summary. The current templates have no third-place match,
 * so no unique third place is inferred here (documented V0.8 boundary).
 */
export function EventPodium({ winner, runnerUp, score }: { winner?: string; runnerUp?: string; score?: string | null }) {
  if (!winner) return null;
  return <div className="event-podium" aria-label="赛事名次">
    <div className="podium-card podium-first"><span>冠军</span><strong>{winner}</strong>{score && <small>{score}</small>}</div>
    {runnerUp && <div className="podium-card"><span>亚军</span><strong>{runnerUp}</strong></div>}
    <p className="podium-note">季军：当前赛制模板未设置季军赛，程序不会推测名次。</p>
  </div>;
}
