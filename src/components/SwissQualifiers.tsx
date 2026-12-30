import type { SwissStage } from '../domain/swiss';
import { swissProjection } from '../application/swissStage';

export function SwissQualifiers({stage}:{stage:SwissStage}) {
  const {qualifiers}=swissProjection(stage);
  if (!qualifiers.length) return null;
  return <section className="panel-card swiss-qualifiers" aria-label="晋级名单">
    <header><h2>晋级名单 · {qualifiers.length} 队</h2><span className="panel-note">按战绩分列，同战绩并列</span></header>
    {Array.from(new Set(qualifiers.map(q=>q.losses))).map(losses=>
      <div className="chip-list" key={losses}>
        <strong>{stage.rules.winsToQualify} 胜 {losses} 负</strong>
        {qualifiers.filter(q=>q.losses===losses).map(q=>
          <span className="team-chip win" key={q.entryId}>{q.name}</span>)}
      </div>)}
  </section>;
}
