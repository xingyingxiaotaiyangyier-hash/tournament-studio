import { useEffect, useState } from 'react';
import type { Participant, Region } from '../domain/models';
import type { MultiStageController } from '../application/useMultiStageWorkspace';
import { appendSwissAction, createSwissEvent } from '../application/swissActions';
import { defaultSeriesConfig, newEventBo } from '../core/scorekeeping/config';
import { StrengthFields } from './StrengthSettings';
import { parseRating, type SimulationConfig } from '../core/strength';
import type { Grade } from '../core/grade';
import { TeamPicker } from './TeamPicker';
import { regionLabel } from '../application/regions';
import { assertSelectionFitsCapacity } from '../core/participants';

export interface SwissSelectionDraft { size: 8 | 16; selected: string[]; regionId?: string | null }

export function SwissSetup({ standalone=false, participants, regions = [], initialRegionId, selectionDraft, onSelectionDraftChange, store, onCreated }: {
  standalone?: boolean; participants: Participant[]; regions?: Region[]; initialRegionId?: string; store: MultiStageController; onCreated: () => void;
  selectionDraft?: SwissSelectionDraft; onSelectionDraftChange?: (draft: SwissSelectionDraft) => void;
}) {
  const activeRegions = regions.filter(region => !region.archivedAt);
  const [regionId, setRegionId] = useState<string | null>(() => {
    const initial = selectionDraft?.regionId !== undefined ? selectionDraft.regionId : initialRegionId;
    return activeRegions.some(region => region.id === initial) ? initial! : null;
  });
  const [size, setSize] = useState<8 | 16>(selectionDraft?.size ?? 16);
  const [name, setName] = useState(`${selectionDraft?.size ?? 16}人瑞士轮`);
  const [selected, setSelected] = useState<string[]>(selectionDraft?.selected ?? []);
  const [bestOf, setBestOf] = useState<number>(newEventBo.swissNormal);
  const [decisive, setDecisive] = useState<number>(newEventBo.swissDecisive);
  const [simulationMode, setSimulationMode] = useState<SimulationConfig['mode']>('strength');
  const [ratings, setRatings] = useState<Record<string, string>>({});
  const [grades, setGrades] = useState<Record<string, Grade>>({});
  const chosen = selected.flatMap(id => {
    const person = participants.find(p => p.id === id);
    return person ? [person] : [];
  });
  useEffect(() => { onSelectionDraftChange?.({ size, selected, regionId }); }, [size, selected, regionId, onSelectionDraftChange]);
  useEffect(() => {
    setSelected(previous => previous.filter(id => {
      const person = participants.find(item => item.id === id);
      return !!person && (!regionId || person.regionId === regionId);
    }));
  }, [regionId, participants]);
  return <section className="info-panel swiss-setup" data-draft-values={JSON.stringify({name,size,regionId,selected,bestOf,decisive,simulationMode,ratings,grades})}><h2>{standalone ? '独立瑞士轮' : '创建'+size+'人瑞士轮'}</h2><p>{standalone ? (size===8 ? '8 队进 4 队，2 胜晋级、2 负淘汰，最多 3 轮。' : '16 队进 8 队，3 胜晋级、3 负淘汰，最多 5 轮。') : size === 8 ? '2胜晋级，2败淘汰，最多3轮、10场，产生4名晋级者，再进行四强单败随机抽签。' : '3胜晋级，3负淘汰，最多5轮、33场。结束后选择八强单败或双败。'}</p>
    <label className="field">瑞士轮规模<select aria-label="瑞士轮规模" value={size} onChange={event => {
      const nextSize = Number(event.target.value) as 8 | 16;
      try {
        assertSelectionFitsCapacity(selected, nextSize);
        if (name === `${size}人瑞士轮`) setName(`${nextSize}人瑞士轮`);
        setSize(nextSize); store.reportError('');
      } catch (error) { store.reportError(error instanceof Error ? error.message : '无法修改人数'); }
    }}><option value="16">16队</option><option value="8">8队</option></select></label>
    <form onSubmit={async event => {
      event.preventDefault();
      const region = regionId ? activeRegions.find(item => item.id === regionId) ?? null : null;
      if (regionId && !region) { store.reportError('所选赛区已归档或不存在，请重新选择。'); return; }
      if (await store.update(state => {
        let next = createSwissEvent(crypto.randomUUID(), name, chosen, 'winner', { ...structuredClone(defaultSeriesConfig), defaultBestOf: bestOf }, new Date().toISOString(), { normal: bestOf, decisive }, size, region, regions, standalone);
        next = appendSwissAction(next, 0, { type: 'simulation-configure', at: next.createdAt, config: { version: 2, mode: simulationMode,
          ratings: Object.fromEntries(next.entries.map(entry => [entry.id, parseRating(ratings[entry.participantId] ?? '1500')])),
          grades: Object.fromEntries(next.entries.map(entry => [entry.id, grades[entry.participantId] ?? 'B'])) } });
        return { ...state, events: [...state.events, next], activeEventId: next.id };
      }, '瑞士轮赛事已创建，请配置第一轮对阵。')) onCreated();
    }}>
      <div className="swiss-config-grid"><label className="field">瑞士轮赛事名称<input aria-label="瑞士轮赛事名称" value={name} onChange={event => setName(event.target.value)} required maxLength={80} /></label>
      <label className="field">赛事赛区<select aria-label="瑞士轮赛事赛区" value={regionId ?? ''} onChange={event => setRegionId(event.target.value || null)}><option value="">独立赛事（不归属赛区）</option>{activeRegions.map(region => <option key={region.id} value={region.id}>{regionLabel(region, activeRegions)}</option>)}</select></label>
      <p>BO赛制</p>
      <label className="field">普通轮 BO<input aria-label="普通轮 BO" type="number" min="1" step="2" required value={bestOf} onChange={event => setBestOf(Number(event.target.value))} /></label>
      <label className="field">决定轮 BO<input aria-label="决定轮 BO" type="number" min="1" step="2" required value={decisive} onChange={event => setDecisive(Number(event.target.value))} /></label></div>
      <p>已选择 {chosen.length} / {size} 支队伍。赛区赛事只显示当前赛区战队；独立赛事可按赛区分组选择全部战队。</p>
      <TeamPicker participants={participants} regions={regions} selected={selected} limit={size} regionId={regionId} disabled={store.blocked} onChange={setSelected} />
      <p className="form-help">任一方赛前已有{size === 8 ? 1 : 2}胜或{size === 8 ? 1 : 2}负时使用决定轮 BO，其余使用普通轮 BO。BO 为正奇数，创建后固定。</p>
      <StrengthFields entries={chosen.map(person => ({ id: person.id, displayName: person.name }))} mode={simulationMode} ratings={ratings} grades={grades} onMode={setSimulationMode} onRating={(id, value) => setRatings({ ...ratings, [id]: value })} onGrade={(id, value) => setGrades({ ...grades, [id]: value })} />
      <p className="form-help">{!standalone && '瑞士轮与淘汰赛共享本届实力快照。'}比赛中可修改，已完成小局不变。</p>
      <button className="primary-button" disabled={store.blocked || chosen.length !== size}>{standalone?'创建独立瑞士轮':'创建瑞士轮赛事'}（{chosen.length}/{size}）</button>
    </form>
  </section>;
}
