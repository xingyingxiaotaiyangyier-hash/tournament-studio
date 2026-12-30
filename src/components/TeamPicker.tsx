import { useMemo, useState } from 'react';
import type { Participant, Region } from '../domain/models';
import './teamPicker.css';

/** Horizontal, region-grouped team selection. The business layer still re-checks eligibility. */
export function TeamPicker({ participants, regions, selected, limit, regionId, grouped, disabled = false, onChange }: {
  participants: Participant[]; regions: Region[]; selected: string[]; limit: number; regionId?: string | null;
  grouped?: boolean; disabled?: boolean; onChange: (ids: string[]) => void;
}) {
  const [query, setQuery] = useState('');
  const eligible = useMemo(() => regionId
    ? participants.filter(person => person.regionId === regionId)
    : participants, [participants, regionId]);
  const term = query.trim().toLowerCase();
  const matches = (person: Participant) => !term || person.name.toLowerCase().includes(term);
  const groups = useMemo(() => {
    const buckets = new Map<string | undefined, Participant[]>();
    for (const person of eligible) {
      if (!matches(person)) continue;
      const bucket = buckets.get(person.regionId);
      if (bucket) bucket.push(person);
      else buckets.set(person.regionId, [person]);
    }
    const ordered = [...regions].sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'));
    const result = ordered
      .filter(region => !regionId || region.id === regionId)
      .map(region => ({ id: region.id, name: region.name, people: buckets.get(region.id) ?? [] }))
      .filter(group => group.people.length > 0);
    if (!regionId) {
      const unassigned = buckets.get(undefined) ?? [];
      if (unassigned.length) result.push({ id: '__unassigned__', name: '未分配赛区', people: unassigned });
    }
    return result;
  }, [eligible, regions, regionId, term]);
  const toggle = (id: string) => {
    if (disabled) return;
    if (selected.includes(id)) onChange(selected.filter(item => item !== id));
    else if (selected.length < limit) onChange([...selected, id]);
  };
  const count = selected.length;
  return <div className="team-select-picker">
    <div className="team-select-toolbar">
      <label className="field team-search"><span>搜索队伍</span><input aria-label="搜索队伍" value={query} onChange={event => setQuery(event.target.value)} placeholder="按战队名筛选，不改变赛区资格" /></label>
      <div className="team-select-count"><strong>{count}</strong> / {limit} 已选 {!grouped && <span>· 点击顺序即种子顺序</span>}</div>
    </div>
    {!groups.length ? <p className="empty-line">{regionId ? '当前赛区没有可选择的战队。' : '没有可选择的战队。'}</p> : groups.map(group => <section className="team-group" key={group.id} aria-label={group.name}>
      <header><h3>{group.name}</h3><span>{group.people.length} 支可加入</span></header>
      <div className="team-card-grid">{group.people.map(person => {
        const index = selected.indexOf(person.id);
        const isSelected = index >= 0;
        const full = !isSelected && selected.length >= limit;
        return <button type="button" key={person.id} className={`team-card ${isSelected ? 'is-selected' : ''}`} aria-pressed={isSelected} aria-label={`${isSelected ? '取消选择' : '选择'} ${person.name}`} disabled={disabled || full} onClick={() => toggle(person.id)}>
          <span className="team-card-avatar" aria-hidden="true">{person.name.slice(0, 1)}</span>
          <span className="team-card-name" title={person.name}>{person.name}</span>
          {isSelected ? <span className="team-card-seed">{grouped ? '已选' : '种子 ' + (index + 1)}</span> : <span className="team-card-region">{group.name}</span>}
        </button>;
      })}</div>
    </section>)}
  </div>;
}
