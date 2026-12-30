import { downloadJson } from '../infrastructure/download';
import { coreReader } from '../infrastructure/coreDatabase';
import { withBrowserWrite } from '../infrastructure/browserWrite';
import './quickTeams.css';
import { useMemo, useRef, useState } from 'react';
import type { WorkspaceController } from './ParticipantsPanel';
import { saveParticipant } from '../core/participants';
import { parseTeamPresets, TEAM_PRESET_KEY, BUILTIN_TEAM_NAMES, randomTeamNames, removePreset, savePreset, toggleFavorite, type TeamPresetConfig } from '../application/teamPresets';
import { persistTeamPresets } from '../infrastructure/teamPresetStorage';
import { Modal } from './Modal';

export function QuickTeams({ store, onCreate, onClose }: { store: WorkspaceController; onCreate: () => void; onClose: () => void }) {
  const [initial] = useState(() => { let raw: string | null = null; try { raw = coreReader.getItem(TEAM_PRESET_KEY); return { raw, config: parseTeamPresets(raw), error: '' }; } catch (e) { return { raw, config: { version: 1 as const, favoriteTeams: [], presets: [] }, error: (e as Error).message }; } });
  const baseline = useRef(initial.raw);
  const [config, setConfig] = useState<TeamPresetConfig>(initial.config);
  const [pendingImport, setPendingImport] = useState<TeamPresetConfig | null>(null);
  const [presetName, setPresetName] = useState('');
  const [prefix, setPrefix] = useState('队伍');
  const [count, setCount] = useState(8);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(initial.error);
  const file = useRef<HTMLInputElement>(null);
  const names = useMemo(() => store.state.participants.map(person => person.name), [store.state.participants]);
  const commit = async (next: TeamPresetConfig) => { try { if (initial.error) throw new Error('现有配置损坏，已保留原文件；请先导出原始配置。'); const expected = baseline.current; await withBrowserWrite(port => persistTeamPresets(next, port, expected)); baseline.current = JSON.stringify(next); setConfig(next); setError(''); return true; } catch (e) { setError((e as Error).message); return false; } };
  const addNames = async (teamNames: string[], label: string) => {
    setError(''); setMessage('');
    try {
      const fresh = [...new Set(teamNames.map(name => name.trim()).filter(Boolean))].filter(name => !store.state.participants.some(person => person.name === name));
      if (!fresh.length) { setMessage('这些队伍已经在队伍库中。'); return true; }
      if (await store.update(state => fresh.reduce((next, name) => saveParticipant(next, crypto.randomUUID(), name), state), `已快速加入 ${fresh.length} 支队伍。`)) {
        setMessage(`${label}：加入 ${fresh.length} 支，跳过 ${teamNames.length - fresh.length} 支已存在队伍。`); return true;
      }
    } catch (failure) { setError(failure instanceof Error ? failure.message : '快速加入失败。'); } return false;
  };
  const saveCurrent = async () => {
    setError(''); setMessage('');
    try { if (!await commit(savePreset(config, presetName, names, new Date().toISOString()))) return; setMessage(`已保存预设「${presetName.trim()}」。`); setPresetName(''); }
    catch (failure) { setError(failure instanceof Error ? failure.message : '保存预设失败。'); }
  };
  const importConfig = async (selected: File) => {
    setError(''); setMessage('');
    try {
      setPendingImport(parseTeamPresets(await selected.text()));
    } catch (failure) { setError(failure instanceof Error ? failure.message : '配置导入失败。'); }
  };
  return <Modal title="快速选队" onCancel={onClose}>
    <p className="panel-lead">收藏和预设单独保存，可单独导出；点击加入会新增正式队伍档案，保留已有队伍和赛事。</p>
    {error && <p role="alert" className="warning-notice">{error}</p>}
    {message && <p role="status">{message}</p>}
    <fieldset disabled={store.blocked} style={{ border: 0, padding: 0, minWidth: 0 }}><div className="quick-team-grid">
      <section>
        <h3>当前队伍库 · {names.length} 支</h3>
        <div className="quick-actions">
          <button type="button" className="secondary-button" disabled={store.blocked || !config.favoriteTeams.length} onClick={() => addNames([...new Set(config.favoriteTeams)], '收藏队伍')}>填充收藏队伍</button>
        </div>
        <label className="field">保存为预设<input aria-label="预设名称" value={presetName} maxLength={60} placeholder="例如：周末八队" onChange={event => setPresetName(event.target.value)} /></label>
        <button type="button" className="primary-button" disabled={!presetName.trim() || !names.length} onClick={saveCurrent}>保存当前配置</button>
        <div className="quick-actions"><button type="button" className="secondary-button" onClick={() => file.current?.click()}>导入配置</button><button type="button" className="secondary-button" onClick={() => { try { downloadJson('tournament-studio-team-presets.json', initial.error ? initial.raw ?? '' : JSON.stringify(config, null, 2)); } catch(e) { setError(String(e)); } }}>导出配置</button><input ref={file} type="file" accept="application/json" hidden onChange={event => { const selected = event.target.files?.[0]; if (selected) void importConfig(selected); event.target.value = ''; }} /></div>
      </section>
      <section>
        <h3>批量生成队伍</h3>
        <label className="field">名称前缀<input aria-label="队伍名称前缀" value={prefix} maxLength={20} onChange={event => setPrefix(event.target.value)} /></label>
        <label className="field">生成数量<input aria-label="批量生成数量" type="number" min="1" max="64" value={count} onChange={event => setCount(Number(event.target.value))} /></label>
        <button type="button" className="secondary-button" onClick={() => { try { addNames(randomTeamNames(prefix, count, names), '批量生成'); } catch (failure) { setError(failure instanceof Error ? failure.message : '生成失败。'); } }}>生成并加入队伍库</button>
        <p className="form-help">也可直接使用内置名单：{BUILTIN_TEAM_NAMES.slice(0, 8).join('、')}。</p>
        <button type="button" className="secondary-button" onClick={() => addNames(BUILTIN_TEAM_NAMES, '内置名单')}>加入内置名单</button>
      </section>
    </div>
    <section>
      <h3>收藏队伍</h3>
      <div className="quick-favorites">{names.map(name => <button type="button" key={name} className={config.favoriteTeams.includes(name) ? 'is-favorite' : ''} aria-pressed={config.favoriteTeams.includes(name)} onClick={() => commit(toggleFavorite(config, name))}>{config.favoriteTeams.includes(name) ? '★' : '☆'} {name}</button>)}</div>
    </section>
    <section>
      <h3>预设列表</h3>
      {!config.presets.length ? <p className="empty-line">还没有保存的预设。</p> : <div className="quick-preset-list">{config.presets.map(preset => <div key={preset.id}><strong>{preset.name}</strong><span>{preset.teams.length} 支：{preset.teams.slice(0, 6).join('、')}{preset.teams.length > 6 ? '…' : ''}</span><div><button type="button" className="secondary-button" onClick={() => addNames(preset.teams, `预设「${preset.name}」`)}>填充</button><button type="button" className="text-button danger-text" onClick={() => commit(removePreset(config, preset.id))}>删除</button></div></div>)}</div>}
    </section>
    {pendingImport && <section role="alert"><p>导入 {pendingImport.presets.length} 个预设和 {pendingImport.favoriteTeams.length} 支收藏，将覆盖本机快速选队配置；不会改动队伍或赛事。</p><button onClick={() => setPendingImport(null)}>取消导入配置</button><button onClick={async () => { if (await commit(pendingImport)) { setPendingImport(null); setMessage("快速选队配置已导入。"); } }}>确认覆盖快速选队配置</button></section>}
    </fieldset><div className="dialog-actions"><button type="button" className="secondary-button" onClick={onClose}>关闭</button><button type="button" className="primary-button" onClick={async () => { if (await addNames(config.favoriteTeams.length ? config.favoriteTeams : BUILTIN_TEAM_NAMES.slice(0, 8), '快速开始')) { onClose(); onCreate(); } }}>填充并前往新建赛事</button></div>
  </Modal>;
}
