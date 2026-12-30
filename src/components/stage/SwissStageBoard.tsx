import { useState } from 'react';
import type { Pair } from '../../domain/models';
import type { SwissEvent, SwissEventAction, SwissEventView } from '../../domain/swissEvent';
import type { MultiStageController } from '../../application/useMultiStageWorkspace';
import { appendSwissAction } from '../../application/swissActions';
import { prepareSwissDraw } from '../../core/swiss/pairing';
import { calculateSwissStandings } from '../../core/swiss/standings';
import { SwissQualifiers } from '../SwissQualifiers';
import { SwissPairingEditor } from '../SwissPairingEditor';
import { Modal } from '../Modal';
import { swissMatchBo } from '../../application/swissBo';
import { manualDrawWarnings } from '../../application/swissRecalculation';
import { StatusPill } from './StagePanel';
import type { SwissSelection } from './types';

const roundStatusLabel = { paired: '待开始', 'in-progress': '进行中', completed: '已完成', sealed: '已封存' } as const;

export function SwissStageBoard({ connected=false, source, view, store, selected, onSelect }: {
  connected?:boolean; source: SwissEvent; view: SwissEventView; store: MultiStageController; selected: SwissSelection | null; onSelect: (value: SwissSelection | null) => void;
}) {
  const stage = view.event.swiss, current = stage.rounds.at(-1);
  const [preview, setPreview] = useState<{ action: Extract<SwissEventAction, { type: 'draw' }>; revision: number; repeats: Pair<string>[]; manual?: boolean } | null>(null);
  const [reason, setReason] = useState('');
  const [actor, setActor] = useState('本机操作人');
  const [consent, setConsent] = useState(false);
  const rows = calculateSwissStandings(stage.entries, stage.rounds, stage.rules);
  const name = (id: string) => source.entries.find(entry => entry.id === id)?.displayName ?? id;
  const qualified = rows.filter(row => row.status === 'qualified');
  const eliminated = rows.filter(row => row.status === 'eliminated');
  const playing = rows.filter(row => row.status === 'active');
  const canDraw = !connected && !!current && stage.status !== 'completed' && ((current.status === 'paired' && current.number > 1) || current.status === 'completed');
  const canSeedNext = !connected && stage.status !== 'completed' && current?.status === 'completed' && current.number < stage.rules.maxRounds;
  const apply = (action: SwissEventAction, revision = source.actions.length) => store.update(state => {
    if (!state.events.some(event => event.id === source.id)) throw new Error('赛事已不存在');
    return { ...state, events: state.events.map(event => event.id === source.id ? appendSwissAction(event, revision, action) : event) };
  }, action.type === 'draft' ? '首轮草稿已保存，尚未替换已确认对阵。' : '对阵已确认保存。');
  const showPreview = (action: SwissEventAction) => {
    try {
      if (action.type !== 'draw') return;
      appendSwissAction(source, source.actions.length, action);
      setPreview({ action, revision: source.actions.length, repeats: [] }); setConsent(false); store.reportError('');
    } catch (error) { store.reportError(error instanceof Error ? error.message : '对阵无效'); }
  };
  const draw = () => {
    try {
      const round = current?.status === 'paired' ? current.number : (current?.number ?? 0) + 1;
      const seed = crypto.getRandomValues(new Uint32Array(1))[0]!;
      const candidate = prepareSwissDraw(stage, round, crypto.randomUUID(), new Date().toISOString(), seed);
      if (!candidate.minimumRematches) appendSwissAction(source, source.actions.length, { type: 'draw', proposal: candidate.proposal });
      setReason(''); setConsent(false); store.reportError('');
      setPreview({ action: { type: 'draw', proposal: candidate.proposal }, revision: source.actions.length, repeats: candidate.repeatedPairs });
    } catch (error) { store.reportError(error instanceof Error ? error.message : '抽签失败'); }
  };
  const recordsBefore = (roundNumber: number) => new Map(calculateSwissStandings(stage.entries, stage.rounds.filter(round => round.number < roundNumber), stage.rules).map(row => [row.entryId, row]));
  const rule = source.swissBo ?? { normal: source.seriesConfig.defaultBestOf, decisive: source.seriesConfig.defaultBestOf };
  const showQualifiers=!connected && source.standalone && stage.status==='completed';
  return <>
    {showQualifiers && <SwissQualifiers stage={stage}/>}
    <header className="stage-header">
      <div className="stage-heading">
        <p className="stage-eyebrow">SWISS STAGE</p>
        <h2>瑞士轮 <span className="stage-heading-sub">{stage.rules.entrantCount} 支队伍 · 最多 {stage.rules.maxRounds} 轮</span></h2>
        <p className="stage-summary">{stage.status === 'completed' ? `瑞士轮已结束 · ${qualified.length} 支队伍晋级` : current ? `当前第 ${current.number} / ${stage.rules.maxRounds} 轮 · ${roundStatusLabel[current.status]}` : '尚未确认第一轮对阵'} · 普通轮 BO{rule.normal} / 决定轮 BO{rule.decisive} · BO赛制</p>
      </div>
      <div className="stage-toolbar">
        <StatusPill tone={stage.status === 'completed' ? 'complete' : stage.status === 'active' ? 'active' : 'idle'}>{stage.status === 'completed' ? '已完成' : stage.status === 'active' ? '进行中' : '待开始'}</StatusPill>
        {canDraw && <button type="button" className="wb-button primary" disabled={store.blocked} onClick={draw}>{current?.status === 'paired' ? `重新抽签第 ${current.number} 轮` : `抽签第 ${(current?.number ?? 0) + 1} 轮`}</button>}
        <details className="toolbar-help"><summary>规则说明</summary><div><p>同战绩配对，正常禁止重赛；首轮开始后不能重抽，下一轮确认后上一轮自动封存。</p><p>晋级 {stage.rules.winsToQualify} 胜 / 淘汰 {stage.rules.lossesToEliminate} 负，{stage.rules.qualifiersCount} 支队伍{connected?'晋级':source.standalone?'晋级后赛事结束':'进入淘汰赛'}。修改已封存轮次会先显示后续影响预览。</p></div></details>
      </div>
    </header>

    {!connected && stage.rounds.length <= 1 && !stage.rounds[0]?.startedAt && <div className="stage-card stage-setup"><SwissPairingEditor key={source.actions.length} source={source} view={view} disabled={store.blocked} saveDraft={apply} preview={showPreview} /></div>}

    <div className="swiss-board" role="region" aria-label="瑞士轮逐轮对阵，可横向滚动" tabIndex={0}>
      {stage.rounds.map(round => {
        const isCurrent = round === current && stage.status !== 'completed' && round.status !== 'completed';
        const records = recordsBefore(round.number);
        return <section className={`swiss-round-col ${isCurrent ? 'is-current' : ''} ${round.status === 'sealed' ? 'is-sealed' : ''}`} key={round.number} aria-label={`第 ${round.number} 轮`}>
          <header className="swiss-round-head">
            <div><h3>第 {round.number} 轮</h3><p>{round.matches.length} 场比赛</p></div>
            <span className="swiss-round-badges">{isCurrent && <StatusPill tone="active">当前</StatusPill>}<span className={`swiss-round-status rs-${round.status}`}>{roundStatusLabel[round.status]}</span></span>
          </header>
          <div className="swiss-round-cards">
            {round.matches.map((match, index) => {
              const decided = match.result?.decision.status === 'decided';
              const winnerId = match.result?.decision.status === 'decided' ? match.result.decision.winnerEntryId : undefined;
              const bo = swissMatchBo(source, view, round.number, match.matchId);
              const state = decided ? '已完成' : match.result ? '进行中' : '未开始';
              return <button type="button" key={match.matchId} className={`swiss-card ${selected?.matchId === match.matchId ? 'is-selected' : ''} ${decided ? 'is-complete' : ''}`} onClick={() => onSelect({ round: round.number, matchId: match.matchId })} aria-label={`第${round.number}轮第${index + 1}场 ${match.entryIds.map(name).join(' 对 ')}`}>
                <div className="swiss-card-top"><span>第 {index + 1} 场</span><span className={`bo-badge ${bo.decisive ? 'bo-decisive' : ''}`}>{bo.decisive ? '决定轮' : '普通轮'} · BO{bo.bestOf}</span></div>
                {match.entryIds.map((id, side) => {
                  const record = records.get(id);
                  const score = match.result ? String(match.result.payload[side ? 'right' : 'left']) : '–';
                  return <div className={`swiss-card-row ${winnerId === id ? 'is-win' : ''}`} key={id}><span className="swiss-card-name" title={name(id)}>{name(id)}</span><small>{record ? `${record.wins}-${record.losses}` : ''}</small><b>{score}</b></div>;
                })}
                <div className="swiss-card-foot"><span className={`state-dot state-${decided ? 'complete' : match.result ? 'active' : 'idle'}`} />{state}</div>
              </button>;
            })}
          </div>
        </section>;
      })}
      {canSeedNext && <section className="swiss-round-col is-next is-current" aria-label={`第 ${(current?.number ?? 0) + 1} 轮待抽签`}>
        <header className="swiss-round-head"><div><h3>第 {(current?.number ?? 0) + 1} 轮</h3><p>待确认对阵</p></div><StatusPill tone="active">当前</StatusPill></header>
        <div className="swiss-next-body"><span aria-hidden="true">＋</span><p>本轮已封存，抽签下一轮后按同战绩生成对阵。</p><button type="button" className="wb-button" disabled={store.blocked} onClick={draw}>抽签第 {(current?.number ?? 0) + 1} 轮</button></div>
      </section>}
      {!stage.rounds.length && <div className="swiss-board-empty"><strong>尚未生成对阵</strong><p>在“第一轮手动对阵”中安排席位，或使用随机抽签预览后确认。</p></div>}
    </div>

    {!showQualifiers && <div className="swiss-summary-grid">
      <section className="swiss-summary qualified">
        <header><h3>晋级队伍 <span>{qualified.length} / {stage.rules.qualifiersCount}</span></h3><p>达到 {stage.rules.winsToQualify} 胜</p></header>
        <div className="chip-list">{qualified.length ? qualified.map(row => <span className="team-chip win" key={row.entryId}>{name(row.entryId)}<small>{row.wins}-{row.losses}</small></span>) : <p className="empty-line">尚未产生晋级队伍。</p>}</div>
      </section>
      <section className="swiss-summary eliminated">
        <header><h3>淘汰队伍 <span>{eliminated.length}</span></h3><p>达到 {stage.rules.lossesToEliminate} 负</p></header>
        <div className="chip-list">{eliminated.length ? eliminated.map(row => <span className="team-chip loss" key={row.entryId}>{name(row.entryId)}<small>{row.wins}-{row.losses}</small></span>) : <p className="empty-line">尚未产生淘汰队伍。</p>}</div>
      </section>
      <section className="swiss-summary neutral">
        <header><h3>比赛中 <span>{playing.length}</span></h3><p>仍在争夺席位</p></header>
        <div className="chip-list">{playing.length ? playing.map(row => <span className="team-chip" key={row.entryId}>{name(row.entryId)}<small>{row.wins}-{row.losses}</small></span>) : <p className="empty-line">所有席位已确定。</p>}</div>
      </section>
    </div>}

    <details className="stage-card stage-details"><summary>抽签记录（{stage.drawHistory.length}）</summary>
      {!stage.drawHistory.length ? <p>尚无已确认抽签；保存草稿不会产生比赛。</p> : stage.drawHistory.slice().reverse().map(record => <details key={record.id}><summary>第 {record.roundNumber} 轮 · {record.method === 'manual' ? '人工配置' : '完整匹配抽签'}{record.replacesDrawId ? ' · 重抽' : ''} · {new Date(record.createdAt).toLocaleString('zh-CN')}</summary>
        <ul>{record.pairings.map(pair => <li key={pair.matchId}>{pair.entryIds.map(name).join(' vs ')}</li>)}</ul>{record.rematchConfirmation && <p>异常重赛确认：{record.rematchConfirmation.confirmedBy} · {record.rematchConfirmation.reason} · {record.rematchConfirmation.unavoidableReason}</p>}
      </details>)}
    </details>

    {preview && <Modal title="确认瑞士轮对阵" onCancel={() => setPreview(null)}>
      <p>第 {preview.action.proposal.roundNumber} 轮。确认后保存对阵；若这是下一轮，上一轮结果将封存。</p>
      <div className="swiss-pair-grid">{preview.action.proposal.pairings.map((pair, i) => <fieldset key={pair.matchId}><legend>第 {i + 1} 场</legend>{pair.entryIds.map((id, side) => <label className="field" key={side}>{side ? '右侧' : '左侧'}<select aria-label={`对阵预览第${i + 1}场${side ? '右侧' : '左侧'}`} value={id} onChange={event => {
        const proposal = structuredClone(preview.action.proposal);
        proposal.pairings[i]!.entryIds = side ? [pair.entryIds[0], event.target.value] : [event.target.value, pair.entryIds[1]];
        setPreview({ ...preview, manual: true, action: { type: 'draw', proposal } }); setConsent(false);
      }}>{calculateSwissStandings(stage.entries, stage.rounds.filter(round => round.number < preview.action.proposal.roundNumber), stage.rules).filter(row => row.status === 'active').map(row => <option key={row.entryId} value={row.entryId}>{name(row.entryId)}</option>)}</select></label>)}</fieldset>)}</div>
      {preview.manual && <><p className="warning-notice">已人工调整对手。重复占位、无效队伍仍会被拒绝。跨战绩可能导致后续无法两两配对或晋级分布异常，届时停止自动推进。</p>{manualDrawWarnings(stage, preview.action.proposal).map(warning => <p key={warning}>{warning}</p>)}<label className="field">人工配对理由<input aria-label="人工配对理由" value={reason} onChange={event => setReason(event.target.value)} /></label><label><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} />我确认以上人工对阵及例外</label></>}
      {!preview.manual && preview.repeats.length > 0 && <><p className="warning-notice">完整搜索确认：同战绩约束下不存在无重赛方案，最少需 {preview.repeats.length} 场重赛。</p><ul>{preview.repeats.map(pair => <li key={pair.join(':')}>{pair.map(name).join(' vs ')}（重赛）</li>)}</ul>
        <label className="field">确认人<input aria-label="重赛确认人" value={actor} onChange={event => setActor(event.target.value)} /></label><label className="field">异常重赛理由<input aria-label="异常重赛理由" value={reason} onChange={event => setReason(event.target.value)} /></label>
        <label><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} />我确认允许以上异常重赛</label></>}
      {store.error && <p role="alert">{store.error}</p>}
      <div className="dialog-actions"><button className="secondary-button" onClick={() => setPreview(null)}>取消</button><button className="primary-button" disabled={store.blocked || ((preview.manual || preview.repeats.length > 0) && (!consent || !reason.trim() || !actor.trim()))} onClick={async () => {
        const action = structuredClone(preview.action);
        if (!preview.manual && preview.repeats.length) action.proposal.rematchConfirmation = { entryPairs: preview.repeats, reason: reason.trim(), confirmedBy: actor.trim(), confirmedAt: new Date().toISOString(), unavoidableReason: `完整匹配搜索v1：同战绩条件下最少${preview.repeats.length}场重赛` };
        if (await apply(preview.manual ? { type: 'manual-draw', proposal: { ...action.proposal, method: 'manual', algorithm: undefined, rematchConfirmation: undefined }, actor, reason } : action, preview.revision)) { setPreview(null); onSelect(null); }
      }}>确认保存对阵</button></div>
    </Modal>}
  </>;
}
