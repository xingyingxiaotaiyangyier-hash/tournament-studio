import { useState, type ReactNode } from 'react';
import type { Tournament } from '../domain/models';
import { matchStateLabel } from './matchStatus';

export function PhoneRounds({ tournament, onSelect, children }: {
  tournament: Tournament; onSelect: (id:string) => void; children: ReactNode;
}) {
  const [list, setList] = useState(false);
  return <>
    <div className="round-browser">
      <button type="button" className="secondary-button" onClick={() => setList(!list)}>{list ? '查看晋级图' : '按轮次查看比赛'}</button>
      {list && tournament.template.stages.map(stage => stage.rounds.map(round =>
        <details key={stage.id + '/' + round.id} open>
          <summary>{stage.name} · {round.name}</summary>
          {round.matchIds.map(id => {
            const match = tournament.matches.find(m => m.id === id)!;
            const names = match.entryIds.map(key => tournament.entries.find(e => e.id === key)?.displayName ?? '待定');
            return <button key={id} type="button" onClick={() => onSelect(id)}>
              <small>{id}</small><span>{names[0]}<br/>{names[1]}</span><small>{matchStateLabel(match)}</small>
            </button>;
          })}
        </details>
      ))}
    </div>
    <div className={list ? 'round-chart hidden-on-phone' : 'round-chart'}>{children}</div>
  </>;
}
