import { useState } from 'react';
import type { SwissEvent, SwissEventAction, SwissEventView } from '../../domain/swissEvent';
import type { PlayoffConfiguration } from '../../domain/multiStage';
import type { MultiStageController } from '../../application/useMultiStageWorkspace';
import { appendSwissAction } from '../../application/swissActions';
import { playoffTemplate, preparePlayoffs } from '../../application/playoffDraw';
import { championshipSeriesConfig, type SeriesConfig } from '../../core/scorekeeping/config';
import { champion } from '../../core/engine';
import { championshipResult, finalMatch } from '../championshipResult';
import { SeriesConfigEditor } from '../SeriesConfigEditor';
import { BracketPreview } from '../BracketPreview';
import { EventPodium, StatusPill } from './StagePanel';

export function PlayoffStage({ source, view, store, onSelect, selectedId, locked = false }: {
  source: SwissEvent; view: SwissEventView; store: MultiStageController; onSelect: (matchId: string) => void; selectedId?: string; locked?: boolean;
}) {
  const four = view.event.swiss.rules.qualifiersCount === 4;
  const title = four ? '四强' : '八强';
  const [configuration, setConfiguration] = useState<PlayoffConfiguration>({ format: four ? 'single-elimination-4' : 'single-elimination-8', drawMethod: 'random' });
  const [config, setConfig] = useState(() => championshipSeriesConfig(playoffTemplate(configuration.format)));
  const [preview, setPreview] = useState<{ action: Extract<SwissEventAction, { type: 'playoff-confirm' }>; revision: number } | null>(null);
  const [settings, setSettings] = useState<SeriesConfig | null>(null);
  const [settingsRevision, setSettingsRevision] = useState(0);
  const apply = (action: SwissEventAction, revision = source.actions.length) => store.update(state => {
    if (!state.events.some(event => event.id === source.id)) throw new Error('赛事已不存在');
    return { ...state, events: state.events.map(event => event.id === source.id ? appendSwissAction(event, revision, action) : event) };
  }, `${title}阶段已保存。`);
  const playoffs = view.event.playoffs;
  if ('tournament' in playoffs) {
    const tournament = playoffs.tournament, winner = champion(tournament), final = finalMatch(tournament);
    const loserId = final?.result?.decision.status === 'decided' ? final.result.decision.loserEntryId : undefined;
    const second = loserId ? tournament.entries.find(entry => entry.id === loserId) : undefined;
    const completed = tournament.matches.filter(match => match.status === 'completed').length;
    return <>
      <header className="stage-header">
        <div className="stage-heading">
          <p className="stage-eyebrow">KNOCKOUT STAGE</p>
          <h2>{title}淘汰赛 <span className="stage-heading-sub">{tournament.entries.length} 支队伍 · {tournament.template.stages.some(stage => stage.id === 'losers') ? '双败' : '单败'}</span></h2>
          <p className="stage-summary">{tournament.matches.length} 场比赛 · {completed} 场已完成 · {playoffs.configuration.drawMethod === 'random' ? '完全随机抽签' : '瑞士轮种子抽签'} · 类型与抽签方式已锁定</p>
        </div>
        <div className="stage-toolbar">
          <StatusPill tone={winner ? 'complete' : completed ? 'active' : 'idle'}>{winner ? '已完成' : completed ? '进行中' : '待开始'}</StatusPill>
          {!locked && <button type="button" className="wb-button" disabled={store.blocked} onClick={() => { setSettings(structuredClone(tournament.seriesConfig!)); setSettingsRevision(source.actions.length); }}>调整{title} BO 配置</button>}
        </div>
      </header>
      {!locked && settings && <div className="stage-card settings-card"><h3>{title} BO 配置</h3><p>单场覆盖 ＞ 阶段 ＞ 赛事。已有小局或历史的比赛不能改变生效 BO；可为尚未开始的比赛设置覆盖。</p><SeriesConfigEditor config={settings} onChange={setSettings} template={tournament.template} /><div className="dialog-actions"><button className="secondary-button" onClick={() => setSettings(null)}>取消 BO 修改</button><button className="primary-button" disabled={store.blocked} onClick={async () => { if (await apply({ type: 'playoff-configure', seriesConfig: settings, at: new Date().toISOString() }, settingsRevision)) setSettings(null); }}>保存{title} BO 配置</button></div></div>}
      {winner && <EventPodium winner={winner.displayName} runnerUp={second?.displayName} score={championshipResult(tournament)} />}
      <div className="stage-card bracket-stage"><BracketPreview tournament={tournament} onSelect={onSelect} selectedId={selectedId} /></div>
      <p className="stage-footnote">{locked ? '赛事已锁定，只读查看对阵与历史。' : '点击对阵图中的比赛，在右侧面板录入或修改比分、模拟与查看历史。修改历史结果会先显示后续影响预览。'}</p>
    </>;
  }
  if (view.event.swiss.status !== 'completed') return null;
  let candidate: ReturnType<typeof preparePlayoffs> | null = null;
  if (preview && preview.revision === source.actions.length) candidate = preparePlayoffs(source, view, preview.action.configuration, preview.action.seed, preview.action.seriesConfig, preview.action.at);
  return <>
    <header className="stage-header">
      <div className="stage-heading"><p className="stage-eyebrow">KNOCKOUT CONFIG</p><h2>{title}淘汰赛配置</h2><p className="stage-summary">瑞士轮已完成 · 确认前可重抽；确认后赛制及抽签方式锁定。</p></div>
    </header>
    <section className="stage-card playoff-config" aria-label={`${title}配置`}>
      <h3>赛制与抽签</h3>
      <div className="form-grid">
        <label className="field">{title}赛制<select aria-label={`${title}赛制`} value={configuration.format} onChange={event => { const format = event.target.value as PlayoffConfiguration['format']; setConfiguration({ ...configuration, format }); setConfig(championshipSeriesConfig(playoffTemplate(format))); setPreview(null); }}>{four ? <option value="single-elimination-4">4人单败 · 3场</option> : <><option value="single-elimination-8">8人单败 · 7场</option><option value="modified-double-elimination-8-a">8人双败 · 14场，无重置</option></>}</select></label>
        <label className="field">{title}抽签方式<select aria-label={`${title}抽签方式`} value={configuration.drawMethod} onChange={event => { setConfiguration({ ...configuration, drawMethod: event.target.value as PlayoffConfiguration['drawMethod'] }); setPreview(null); }}><option value="random">完全随机抽签</option>{!four && <option value="swiss-seeded">瑞士轮种子抽签</option>}</select></label>
      </div>
      <details className="config-advanced"><summary>BO 与每局计分规则</summary><SeriesConfigEditor config={config} template={playoffTemplate(configuration.format)} onChange={value => { setConfig(value); setPreview(null); }} /></details>
      <button type="button" className="wb-button" disabled={store.blocked} onClick={() => {
        try {
          const action = { type: 'playoff-confirm' as const, configuration, seriesConfig: config, seed: crypto.getRandomValues(new Uint32Array(1))[0]!, at: new Date().toISOString() };
          preparePlayoffs(source, view, configuration, action.seed, config, action.at);
          setPreview({ action, revision: source.actions.length }); store.reportError('');
        } catch (error) { store.reportError(error instanceof Error ? error.message : `${title}抽签失败`); }
      }}>{preview ? `重新抽签${title}` : `生成${title}预览`}</button>
      {preview && !candidate && <p className="warning-notice">赛事设置或结果已变化，旧预览失效，请重新抽签{title}。</p>}
      {candidate && <div className="playoff-preview"><h4>首轮对阵预览</h4><p>确认后，淘汰赛类型、抽签方式与以下对阵永久锁定。瑞士轮历史交手不限制{title}对阵。</p><ul>{candidate.tournament.matches.filter(match => match.sources.every(source => source.kind === 'seed')).map(match => <li key={match.id}>{match.id}：{match.entryIds.map(id => source.entries.find(entry => entry.id === id)?.displayName).join(' vs ')}</li>)}</ul>
        <button type="button" className="primary-button" disabled={store.blocked} onClick={async () => { if (preview && await apply(preview.action, preview.revision)) setPreview(null); }}>确认{title}对阵</button></div>}
    </section>
  </>;
}
