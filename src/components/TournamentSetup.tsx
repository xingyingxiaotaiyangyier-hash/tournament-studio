import { useEffect, useState } from 'react';
import { createRegisteredTournament } from '../application/actions';
import type { WorkspaceController } from './ParticipantsPanel';
import { TeamPicker } from './TeamPicker';
import { championshipSeriesConfig } from '../core/scorekeeping/config';
import { SeriesConfigEditor } from './SeriesConfigEditor';
import { largeKnockoutTemplate, shuffleWithSeed, type LargeKnockoutChoice } from '../templates/large-knockout';
import { singleElimination8 } from '../templates/single-elimination-8';
import { modifiedDoubleElimination10A } from '../templates/modified-double-elimination-10-a';
import { modifiedDoubleElimination8A } from '../templates/modified-double-elimination-8-a';
import { StrengthFields } from './StrengthSettings';
import { configureSimulation } from '../application/strengthSettings';
import type { Grade } from '../core/grade';
import { parseRating } from '../core/strength';
import { assertSelectionFitsCapacity } from '../core/participants';
import { regionLabel } from '../application/regions';
import type { MultiStageController } from '../application/useMultiStageWorkspace';
import { GroupCreation } from '../composed/GroupCreation';
import { ComposedCreation } from '../composed/Configuration';
import { SwissSetup, type SwissSelectionDraft } from './SwissSetup';

export function TournamentSetup({ store, onCreated, swissStore, onSwissCreated, onComposedCreated, initialRegionId }: { store: WorkspaceController; onCreated: () => void; swissStore?: MultiStageController; onSwissCreated?: () => void; onComposedCreated?: () => void; initialRegionId?: string }) {
  const [standalone, setStandalone] = useState(false);
  const [composed, setComposed] = useState(false);
  const [swiss, setSwiss] = useState<false | 'swiss' | 'swiss-only'>(false);
  const [swissSelection, setSwissSelection] = useState<SwissSelectionDraft>({ size: 16, selected: [] });
  const [templateChoice, setTemplateChoice] = useState<'8' | '8-double' | '10' | LargeKnockoutChoice>(() => store.state.registration.length === 10 ? '10' : '8');
  const ten = templateChoice === '10';
  const eightDouble = templateChoice === '8-double';
  const [drawSeed, setDrawSeed] = useState(() => crypto.getRandomValues(new Uint32Array(1))[0]!);
  const hybrid = templateChoice === '16-hybrid' || templateChoice === '32-hybrid';
  const large = hybrid || templateChoice === '16' || templateChoice === '32';
  const template = large ? largeKnockoutTemplate(templateChoice, drawSeed) : ten ? modifiedDoubleElimination10A : eightDouble ? modifiedDoubleElimination8A : singleElimination8;
  const limit = template.entrantCount;
  const regions = (store.state.regions ?? []).filter(region => !region.archivedAt);
  const [regionId, setRegionId] = useState<string | null>(() => regions.some(region => region.id === initialRegionId) ? initialRegionId! : null);
  const [selected, setSelected] = useState<string[]>(() => store.state.registration.filter(Boolean));
  const [simulationMode, setSimulationMode] = useState<'random' | 'strength' | 'grade'>('strength');
  const [grades, setGrades] = useState<Record<string, Grade>>({});
  const [ratings, setRatings] = useState<Record<string, string>>({});
  const [name, setName] = useState('');
  const [config, setConfig] = useState(() => championshipSeriesConfig(template));
  useEffect(() => { setConfig(championshipSeriesConfig(template)); }, [template.id]);
  useEffect(() => {
    setSelected(previous => previous
      .filter(id => {
        const person = store.state.participants.find(item => item.id === id);
        return !!person && (!regionId || person.regionId === regionId);
      }));
  }, [regionId, store.state.participants]);
  return <section className="info-panel" data-draft-values={JSON.stringify({templateChoice,swissSelection,drawSeed,regionId,selected,simulationMode,grades,ratings,name,config})}><h2>创建一届赛事</h2><p>{standalone ? '组内单循环，决出各组前几名后结束。' : composed ? '四组各前二晋级八强。' : swiss === 'swiss-only' ? '只决出晋级队伍，瑞士轮结束即完赛。' : swiss ? '选择8队或16队瑞士轮；结束后分别进入四强随机单败或八强淘汰赛。' : hybrid ? `${limit} 支队伍单败决出八强，再进入双败。` : large ? `${limit} 支队伍，按选中顺序安排种子，单败晋级直到冠军。` : ten ? '10 支队伍，两场入围赛后形成八人胜者组；共18场，总决赛不重置。M3、M6的败者固定进入败者组第二轮。' : eightDouble ? '8 支队伍，14场固定比赛；总决赛无重置。首轮 A–D 沿用种子配对 1–8、4–5、3–6、2–7。' : '请选择 8 支不同队伍，并安排种子席位。首轮对阵为 1–8、4–5、3–6、2–7。'}</p>
    <label className="field">赛制模板<select aria-label="赛制模板" value={standalone ? 'standalone' : composed ? 'composed' : swiss || templateChoice} onChange={event => {
      const choice = event.target.value;
      setStandalone(choice === 'standalone'); if (choice === 'standalone') return;
      setComposed(choice === 'composed'); if (choice === 'composed') return;
      if (choice === 'swiss' || choice === 'swiss-only') { setSwiss(choice); return; }
      if (choice !== '8' && choice !== '8-double' && choice !== '10' && choice !== '16' && choice !== '32' && choice !== '16-hybrid' && choice !== '32-hybrid') return;
      const nextTemplate = choice === '16' || choice === '32' || choice === '16-hybrid' || choice === '32-hybrid' ? largeKnockoutTemplate(choice, drawSeed) : choice === '10' ? modifiedDoubleElimination10A : choice === '8-double' ? modifiedDoubleElimination8A : singleElimination8;
      try {
        assertSelectionFitsCapacity(selected, nextTemplate.entrantCount);
        setTemplateChoice(choice); setSwiss(false); store.reportError('');
      } catch (error) { store.reportError(error instanceof Error ? error.message : '无法切换赛制'); }
    }}><option value="8">8 人单败淘汰赛</option><option value="8-double">8 人双败淘汰赛</option><option value="10">10 人双败淘汰赛</option><option value="16">16 人单败淘汰赛</option><option value="32">32 人单败淘汰赛</option><option value="16-hybrid">16 人单败至八强双败</option><option value="32-hybrid">32 人单败至八强双败</option>{swissStore && <option value="standalone">独立小组赛 · 单循环</option>}{swissStore && <option value="swiss-only">独立瑞士轮 · 8 进 4 / 16 进 8</option>}{swissStore && <option value="composed">组合赛事 · 小组赛 + 八强淘汰赛</option>}{swissStore && <option value="swiss">8 / 16 人瑞士轮 + 淘汰赛</option>}</select></label>
    {!standalone && swiss !== 'swiss-only' && <p className="form-help">切换模板不会修改已保存的报名种子草稿。当前选择超出目标容量时，请先手动取消超额队伍；瑞士轮和淘汰赛分别保留本页的队伍选择。</p>}
    {standalone && swissStore ? <GroupCreation store={store} multi={swissStore} initialRegionId={initialRegionId} onCreated={onComposedCreated ?? onCreated} /> : composed && swissStore ? <ComposedCreation store={store} multi={swissStore} onCreated={onComposedCreated ?? onCreated} /> : swiss && swissStore ? <SwissSetup standalone={swiss === 'swiss-only'} participants={store.state.participants} regions={regions} initialRegionId={regionId ?? undefined} selectionDraft={swissSelection} onSelectionDraftChange={setSwissSelection} store={swissStore} onCreated={onSwissCreated ?? onCreated} /> : <form onSubmit={async event => {
      event.preventDefault();
      const region = regionId ? regions.find(item => item.id === regionId) ?? null : null;
      if (regionId && !region) { store.reportError('所选赛区已归档或不存在，请重新选择。'); return; }
      if (await store.update(state => {
        const created = createRegisteredTournament(state, crypto.randomUUID(), name, new Date().toISOString(), config, template, 'winner', { participantIds: selected, region, ...(large ? { drawSeed } : {}) });
        const event = created.tournaments.at(-1)!;
        created.tournaments[created.tournaments.length - 1] = configureSimulation(event, { version: 2, mode: simulationMode, grades: Object.fromEntries(event.entries.map(e => [e.id, grades[e.participantId] ?? 'B'])),
          ratings: Object.fromEntries(event.entries.map(e => [e.id, parseRating(ratings[e.participantId] ?? '1500')])) });
        return created;
      }, '赛事已创建，对阵已生成并保存。')) { setName(''); onCreated(); }
    }}>
      <nav className="phone-only setup-jump" aria-label="创建步骤">
        {['信息','队伍','规则','核对'].map((title,i) => <button key={title} type="button"
          onClick={() => document.getElementById('setup-' + i)?.scrollIntoView({block:'start'})}>{i+1} {title}</button>)}
      </nav>
      <h3 className="phone-only setup-step" id="setup-0">01 · 基本信息</h3>
      <label className="field event-name">赛事名称<input aria-label="赛事名称" required maxLength={80} placeholder="例如：周末邀请赛" value={name} onChange={event => setName(event.target.value)} /></label>
      <label className="field">赛事赛区<select aria-label="赛事赛区" value={regionId ?? ''} onChange={event => setRegionId(event.target.value || null)}><option value="">独立赛事（不归属赛区）</option>{regions.map(region => <option key={region.id} value={region.id}>{regionLabel(region, regions)}</option>)}</select></label>
      <p className="form-help">{regionId ? '赛区赛事只能选择当前所属该赛区的战队；搜索不会绕过资格校验。' : '独立赛事可以选择全部战队，并按赛区分组。'} 已选择 {selected.length} / {limit} 支。</p>
      {ten && <div className="notice">采用固定路线 A：接受四条反向半区下放例外，最早败者组第三轮可能重赛。总决赛例外：胜者组冠军在决赛失利也直接成为亚军。各场 BO 以当前生效值为准，可在下方调整；每局规则与 BO 独立。</div>}
      {!ten && eightDouble && <div className="notice">执行顺序：W1 → W2 → W3 → W4 → W5 → W6 → L1 → L2 → L3 → L4 → W7 → L5 → L6 → GF。允许重赛；总决赛例外：胜者组冠军可能仅失利一次即获亚军。各场 BO 以当前生效值为准，可调整。</div>}
      <h3 className="phone-only setup-step" id="setup-1">02 · 参赛队伍</h3>
      <TeamPicker participants={store.state.participants} regions={store.state.regions ?? []} selected={selected} limit={limit} regionId={regionId} disabled={store.blocked} onChange={setSelected} />
      {large && <button type="button" className="secondary-button" disabled={selected.length !== limit} onClick={() => {
        const seed = crypto.getRandomValues(new Uint32Array(1))[0]!;
        setSelected(shuffleWithSeed(selected, seed));
        setDrawSeed(seed);
      }}>随机排列报名席位（创建前可调整）</button>}
      <h3 className="phone-only setup-step" id="setup-2">03 · 实力与比赛规则</h3>
      <StrengthFields entries={selected.map(id => ({ id, displayName: store.state.participants.find(p => p.id === id)?.name ?? id }))} mode={simulationMode} ratings={ratings} grades={grades} onGrade={(id, value) => setGrades({ ...grades, [id]: value })} onMode={setSimulationMode} onRating={(id, value) => setRatings({ ...ratings, [id]: value })} />
      <p>BO赛制</p>
      <SeriesConfigEditor config={config} onChange={setConfig} template={template} />
      <div className="phone-only setup-review">
        <h3 className="setup-step" id="setup-3">04 · 创建前核对</h3>
        <strong>{name.trim() || '请填写赛事名称'}</strong>
        <p>{template.name} · 默认 BO{config.defaultBestOf}</p>
        <p>已选 {selected.length} / {limit} 支 · {simulationMode === 'grade' ? '等级' : '数值'}实力</p>
        <p>{selected.map(id => store.state.participants.find(p => p.id === id)?.name).join('、')}</p>
      </div>
      <button className="primary-button" disabled={store.blocked || selected.length !== limit}>{hybrid ? `创建 ${limit} 人混合淘汰赛事` : large ? `创建 ${limit} 人单败赛事` : ten ? '创建 10 人双败赛事' : eightDouble ? '创建 8 人双败赛事' : '创建 8 人单败赛事'}（{selected.length}/{limit}）</button>
    </form>}
  </section>;
}
