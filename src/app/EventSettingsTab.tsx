import {formatName} from './formatName';
import { useState } from 'react';
import type { Tournament } from '../domain/models';
import { swissFormat } from '../application/swissStage';
import type { SwissEvent } from '../domain/swissEvent';
import type { WorkspaceController } from '../components/ParticipantsPanel';
import type { MultiStageController } from '../application/useMultiStageWorkspace';
import { SeriesSettings } from '../components/SeriesConsole';
import { StrengthSettings } from '../components/StrengthSettings';
import { MultiStageStrengthSettings } from '../components/MultiStageStrengthSettings';
import { StatusPill } from '../components/stage/StagePanel';
import { Modal } from '../components/Modal';
import { isSwissEventComplete, isTournamentComplete, lockSwissEvent, lockTournament } from '../application/eventLock';

export function EventSettingsTab({ family, tournament, event, store, swissStore, onArchive, onGoStage }: {
  family: 'legacy' | 'swiss'; tournament?: Tournament; event?: SwissEvent; store: WorkspaceController; swissStore: MultiStageController;
  onArchive: () => void; onGoStage: () => void;
}) {
  if (family === 'legacy' && tournament) return <LegacySettings tournament={tournament} store={store} onArchive={onArchive} onGoStage={onGoStage} />;
  if (event) return <SwissSettings event={event} swissStore={swissStore} onArchive={onArchive} onGoStage={onGoStage} />;
  return <div className="stage-empty"><strong>赛事不存在</strong><p>请返回“我的赛事”重新选择。</p></div>;
}

function LegacySettings({ tournament, store, onArchive, onGoStage }: { tournament: Tournament; store: WorkspaceController; onArchive: () => void; onGoStage: () => void }) {
  const locked = tournament.lockedAt !== undefined;
  const complete = isTournamentComplete(tournament);
  return <div className="settings-layout">
    <div className="settings-main">
      <section className="panel-card">
        <header><div><p className="panel-eyebrow">LOCK</p><h2>赛事锁定</h2></div><StatusPill tone={locked ? 'complete' : complete ? 'active' : 'idle'}>{locked ? '已锁定' : complete ? '可锁定' : '未完成'}</StatusPill></header>
        {locked ? <p className="panel-lead">赛事已于 {new Date(tournament.lockedAt!).toLocaleString('zh-CN')} 锁定。当前为只读模式：不能修改比分、模拟、撤销、赛制、参赛名单或历史记录，也不能删除赛事；本批不提供普通解锁。</p>
          : complete ? <><p className="panel-lead">全部比赛已完成。锁定后赛事进入只读模式，无法再修改比分、模拟、撤销、赛制、参赛名单或历史，也不能删除；锁定不可在普通操作中撤销。</p><LockButton onLock={() => store.update(state => lockTournament(state, tournament.id, new Date().toISOString()), '赛事已锁定，进入只读模式。')} blocked={store.blocked} /></>
            : <p className="panel-lead">只有全部比赛完成后才能锁定赛事。请先完成剩余比赛。</p>}
      </section>
      <section className="panel-card">
        <header><div><p className="panel-eyebrow">SETTINGS</p><h2>赛事设置</h2></div><StatusPill tone={tournament.status === 'completed' ? 'complete' : 'active'}>{tournament.status === 'completed' ? '已完成' : '进行中'}</StatusPill></header>
        <dl className="settings-grid">
          <div><dt>赛事名称</dt><dd>{tournament.name}</dd></div>
          <div><dt>赛制模板</dt><dd>{formatName(tournament.template.name)}</dd></div>
          <div><dt>参赛队伍</dt><dd>{tournament.entries.length} 支</dd></div>
          <div><dt>比赛场次</dt><dd>{tournament.matches.length} 场</dd></div>
          <div><dt>计分模式</dt><dd>{tournament.scoringMode === 'winner' ? 'BO赛制' : tournament.seriesConfig ? '逐局计分（创建后不可切换）' : '整场比分（V0.1 格式）'}</dd></div>
          <div><dt>创建时间</dt><dd>{new Date(tournament.createdAt).toLocaleString('zh-CN')}</dd></div>
        </dl>
        <p className="panel-footnote">赛事名称、赛制模板和计分模式在创建后固定。赛制结构由模板定义，调整 BO 或每局规则不会改变晋级关系。</p>
      </section>
      <section className="panel-card">
        <header><h2>BO 与每局计分规则</h2></header>
        {locked ? <p className="empty-line">赛事已锁定，计分配置只读。</p> : tournament.seriesConfig ? <SeriesSettings tournament={tournament} store={store} /> : <p className="empty-line">旧赛事的历史配置已保留，可在存档管理导出。</p>}
      </section>
      <section className="panel-card">
        <header><h2>模拟实力设置</h2></header>
        {locked ? <p className="empty-line">赛事已锁定，模拟实力设置只读。</p> : <StrengthSettings tournament={tournament} store={store} />}
      </section>
      <section className="panel-card">
        <header><h2>赛制结构（只读）</h2></header>
        <div className="structure-list">{tournament.template.stages.map(stage => <div key={stage.id}><strong>{stage.name}</strong><div>{stage.rounds.map(round => <span key={round.id}>{round.name} · {round.matchIds.length} 场</span>)}</div></div>)}</div>
      </section>
    </div>
    <aside className="settings-side">
      <section className="panel-card"><header><h2>比赛操作</h2></header><p className="panel-lead">比赛录入、模拟和历史修改集中在赛事阶段的右侧面板。</p><button type="button" className="wb-button primary full" onClick={onGoStage}>进入赛事阶段</button></section>
      <section className="panel-card"><header><h2>存档与恢复</h2></header><p className="panel-lead">赛事保存在本机浏览器。导出统一备份后可恢复全部赛事、历史与撤销记录。</p><button type="button" className="wb-button full" onClick={onArchive}>打开存档管理</button></section>
      <section className="panel-card"><header><h2>不可在此修改</h2></header><ul className="info-list"><li>赛制模板、队伍数量和比赛场次由创建时快照固定。</li><li>计分模式创建后不可切换。</li><li>已有小局的比赛不能改变生效 BO。</li><li>{locked ? '赛事已锁定，不能删除或解锁。' : '删除赛事仍在“我的赛事”中操作，删除前需确认。'}</li></ul></section>
    </aside>
  </div>;
}

function SwissSettings({ event, swissStore, onArchive, onGoStage }: { event: SwissEvent; swissStore: MultiStageController; onArchive: () => void; onGoStage: () => void }) {
  const config = event.seriesConfig;
  const locked = event.lockedAt !== undefined;
  const complete = isSwissEventComplete(event);
  return <div className="settings-layout">
    <div className="settings-main">
      <section className="panel-card">
        <header><div><p className="panel-eyebrow">LOCK</p><h2>赛事锁定</h2></div><StatusPill tone={locked ? 'complete' : complete ? 'active' : 'idle'}>{locked ? '已锁定' : complete ? '可锁定' : '未完成'}</StatusPill></header>
        {locked ? <p className="panel-lead">赛事已于 {new Date(event.lockedAt!).toLocaleString('zh-CN')} 锁定。当前为只读模式：不能修改比分、模拟、撤销、赛制、参赛名单或历史记录，也不能删除赛事；本批不提供普通解锁。</p>
          : complete ? <><p className="panel-lead">全部比赛已完成。锁定后赛事进入只读模式，无法再修改比分、模拟、撤销、赛制、参赛名单或历史，也不能删除；锁定不可在普通操作中撤销。</p><LockButton onLock={() => swissStore.update(state => lockSwissEvent(state, event.id, new Date().toISOString()), '赛事已锁定，进入只读模式。')} blocked={swissStore.blocked} /></>
            : <p className="panel-lead">只有全部比赛完成后才能锁定赛事。请先完成剩余比赛。</p>}
      </section>
      <section className="panel-card">
        <header><div><p className="panel-eyebrow">SETTINGS</p><h2>赛事设置</h2></div><StatusPill tone={locked ? 'complete' : 'active'}>{locked ? '已锁定' : event.standalone ? '独立瑞士轮' : '多阶段赛事'}</StatusPill></header>
        <dl className="settings-grid">
          <div><dt>赛事名称</dt><dd>{event.name}</dd></div>
          <div><dt>赛制</dt><dd>{swissFormat(event)}</dd></div>
          <div><dt>参赛队伍</dt><dd>{event.entries.length} 支</dd></div>
          <div><dt>计分模式</dt><dd>BO赛制</dd></div>
          <div><dt>普通轮 / 决定轮 BO</dt><dd>BO{event.swissBo?.normal ?? config.defaultBestOf} / BO{event.swissBo?.decisive ?? config.defaultBestOf}</dd></div>
          <div><dt>创建时间</dt><dd>{new Date(event.createdAt).toLocaleString('zh-CN')}</dd></div>
        </dl>
        <p className="panel-footnote">瑞士轮规模、晋级规则和创建时的 BO 由存档固定。修改已封存历史会经过影响预览；本页面不会直接改写比赛结果。</p>
      </section>
      <section className="panel-card">
        <header><h2>模拟实力设置</h2></header>
        {locked ? <p className="empty-line">赛事已锁定，模拟实力设置只读。</p> : <MultiStageStrengthSettings source={event} store={swissStore} />}
      </section>
      {!event.standalone && <section className="panel-card">
        <header><h2>淘汰赛设置</h2></header>
        <p className="panel-lead">淘汰赛赛制、抽签方式和 BO 在<strong>赛事阶段 → 四强/八强淘汰赛</strong>中配置。瑞士轮结束后开放；确认后锁定。该入口同时承担阶段晋级图，因此保留在赛事阶段内。</p>
        <button type="button" className="wb-button full" onClick={onGoStage}>前往赛事阶段</button>
      </section>}
      <section className="panel-card">
        <header><h2>计分规则（只读）</h2></header>
        <dl className="summary-list"><div><dt>默认 BO</dt><dd>BO{config.defaultBestOf}</dd></div><div><dt>每局规则</dt><dd>{config.gameRule.id === 'mean-variance' ? '每方两项评分，比较均分与方差' : '每方一项评分，同分待裁定'}</dd></div><div><dt>评分范围</dt><dd>{config.gameRule.min} – {config.gameRule.max} · {config.gameRule.decimalPlaces} 位小数 · {config.gameRule.higherWins ? '高分胜' : '低分胜'}</dd></div><div><dt>模拟模式</dt><dd>在“模拟实力设置”中调整，只影响后续小局</dd></div></dl>
      </section>
    </div>
    <aside className="settings-side">
      <section className="panel-card"><header><h2>比赛操作</h2></header><p className="panel-lead">比分录入、逐局模拟、批量模拟和历史重算都在赛事阶段的右侧面板。</p><button type="button" className="wb-button primary full" onClick={onGoStage}>进入赛事阶段</button></section>
      <section className="panel-card"><header><h2>存档与恢复</h2></header><p className="panel-lead">{event.standalone?'统一备份包含瑞士轮的对阵、战绩与晋级名单。':'瑞士轮与关联淘汰赛共用同一份存档，统一备份会同时包含两者。'}</p><button type="button" className="wb-button full" onClick={onArchive}>打开存档管理</button></section>
      <section className="panel-card"><header><h2>不可在此修改</h2></header><ul className="info-list"><li>瑞士轮规模、晋级/淘汰阈值和轮次上限由创建时固定。</li><li>计分模式创建后不可切换。</li>{!event.standalone && <li>淘汰赛类型和抽签方式确认后锁定。</li>}<li>已有小局的比赛不能改变生效 BO。</li><li>{locked ? '赛事已锁定，不能删除或解锁。' : '删除赛事仍在“我的赛事”中操作，删除前需确认。'}</li></ul></section>
    </aside>
  </div>;
}

function LockButton({ onLock, blocked }: { onLock: () => Promise<boolean>; blocked: boolean }) {
  const [confirm, setConfirm] = useState(false);
  return <>
    <button type="button" className="wb-button primary" disabled={blocked} onClick={() => setConfirm(true)}>锁定赛事</button>
    {confirm && <Modal title="锁定赛事？" onCancel={() => setConfirm(false)}>
      <p>锁定后赛事进入只读模式：不能修改比分、模拟、撤销、赛制、参赛名单、历史记录，也不能删除赛事。</p>
      <p className="warning-notice">锁定不可在普通操作中解除。请确认全部结果已经核对并已导出备份。</p>
      <div className="dialog-actions"><button type="button" className="secondary-button" onClick={() => setConfirm(false)}>取消</button><button type="button" className="primary-button" disabled={blocked} onClick={async () => { if (await onLock()) setConfirm(false); }}>确认锁定</button></div>
    </Modal>}
  </>;
}
