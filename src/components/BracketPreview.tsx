import { PhoneRounds } from './PhoneRounds';
import { SymmetricBracket } from './SymmetricBracket';
import { HybridBracket } from './HybridBracket';
import { BracketViewport } from './BracketViewport';
import type { SlotSource, Tournament } from '../domain/models';
import { singleElimination8 } from '../templates/single-elimination-8';
import { champion } from '../core/engine';
import { matchStateLabel } from './matchStatus';
import { DoubleBracket } from './DoubleBracket';

function sourceLabel(source: SlotSource) {
  return source.kind === 'seed' ? `${source.seed} 号种子` : `${source.matchId} ${source.outcome === 'winner' ? '胜者' : '败者'}`;
}

export function BracketPreview({ tournament, onSelect, selectedId }: { tournament?: Tournament; onSelect?: (id: string) => void; selectedId?: string }) {
  const chart = <Chart tournament={tournament} onSelect={onSelect} selectedId={selectedId} />;
  return tournament && onSelect ? <PhoneRounds key={tournament.id} tournament={tournament} onSelect={onSelect}>{chart}</PhoneRounds> : chart;
}

function Chart({ tournament, onSelect, selectedId }: Parameters<typeof BracketPreview>[0]) {
  if (tournament?.template.stages.some(s => s.id === 'qualifier')) return <HybridBracket key={tournament.id} tournament={tournament} onSelect={onSelect} selectedId={selectedId} />;
  if (tournament?.template.stages.some(stage => stage.id === 'finals') && tournament.template.stages.some(stage => stage.id === 'losers')) return <DoubleBracket tournament={tournament} onSelect={onSelect} selectedId={selectedId} />;
  if (tournament && [16, 32].includes(tournament.template.entrantCount) && tournament.template.stages.length === 1) return <SymmetricBracket template={tournament.template} tournament={tournament} onSelect={onSelect} selectedId={selectedId} />;
  const template = tournament?.template ?? singleElimination8;
  const winner = tournament ? champion(tournament) : undefined;
  const double = template.stages.some(stage => stage.format.id === 'modified-double-elimination');
  const destination = (id: string, outcome: 'winner' | 'loser') => template.matches.find(match => match.sources.some(source => source.kind === 'match-result' && source.matchId === id && source.outcome === outcome))?.id ?? (outcome === 'winner' ? '冠军' : id === 'M18' ? '亚军（决赛例外）' : '两败淘汰');
  return (
    <BracketViewport key={tournament?.id ?? 'preview'} label={double ? '十人双败对阵' : template.entrantCount === 4 ? '四人单败对阵' : '八人单败模板对阵预览'}>
      {template.stages.map((stage, stageIndex) => <section key={stage.id}>
      {double && <h3 className="bracket-stage-title">{stage.name}</h3>}
      <div className="bracket">
        {stage.rounds.map((round, index) => (
          <section className={`bracket-round round-${index}`} key={round.id}>
            <div className="round-heading"><span>0{index + 1}</span>{round.name}</div>
            <div className="round-matches">
              {round.matchIds.map(id => {
                const match = template.matches.find(item => item.id === id)!;
                const live = tournament?.matches.find(item => item.id === id);
                const state = live ? matchStateLabel(live) : '未开始';
                return (
                  <article className={`match-card status-${live?.status ?? 'ready'} ${live && selectedId === id ? 'is-selected' : ''}`} data-match-id={id} key={id}>
                    <div className="match-heading"><span>{id}</span><span className={`state-pill state-${state === '已完成' ? 'complete' : state === '进行中' ? 'active' : state === '待裁定' ? 'pending' : 'idle'}`}>{state}</span></div>
                    {match.sources.map((source, side) => {
                      const entry = tournament?.entries.find(item => item.id === live?.entryIds[side]);
                      const isWinner = live?.result?.decision.status === 'decided' && live.result.decision.winnerEntryId === entry?.id;
                      return <div className={`match-player ${isWinner ? 'match-winner' : ''}`} key={side}>
                        <span className={`seed-avatar ${source.kind === 'seed' ? 'seed-known' : ''}`}>{source.kind === 'seed' ? source.seed : '–'}</span>
                        <span className="match-name" title={entry?.displayName}>{entry?.displayName ?? sourceLabel(source)}</span><span className="score-placeholder">{live?.result ? String(live.result.payload[side === 0 ? 'left' : 'right']) : '–'}</span>
                      </div>;
                    })}
                    {double && <p className="match-route">来源：{match.sources.map(sourceLabel).join(' / ')}<br />胜者 → {destination(id, 'winner')}<br />败者 → {destination(id, 'loser')}</p>}
                    {live && <button className="match-open" aria-label={`打开 ${id}`} onClick={() => onSelect?.(id)}>{live.status === 'blocked' ? '查看依赖' : live.result ? '查看 / 修改比分' : '录入比分'} →</button>}
                  </article>
                );
              })}
            </div>
          </section>
        ))}
        {stageIndex === template.stages.length - 1 && <div className={`champion ${winner ? 'champion-filled' : ''}`}><span aria-hidden="true">♜</span><strong>{winner ? `冠军：${winner.displayName}` : '冠军席位'}</strong><small>{winner ? '本届赛事已完成' : '等待决赛结果'}</small></div>}
      </div>
      </section>)}
    </BracketViewport>
  );
}
