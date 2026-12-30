import type { TournamentTemplate } from '../domain/models';
import { resolveBestOf, type SeriesConfig } from '../core/scorekeeping/config';

export function SeriesConfigEditor({ config, onChange, template }: {
  config: SeriesConfig; onChange: (value: SeriesConfig) => void; template: TournamentTemplate;
}) {
  const override = (key: 'stageBestOf' | 'matchBestOf', id: string, value: string) => {
    const map = { ...config[key] };
    if (value === '') delete map[id]; else map[id] = Number(value);
    onChange({ ...config, [key]: map });
  };
  const effective = (id: string) => {
    try { return `BO${resolveBestOf(config, template, id)}`; }
    catch { return '配置无效，请填写正奇数 BO 并检查每局规则'; }
  };
  return <div>
    <p className="form-help">BO 为正奇数，赢得超过一半局数即可获胜，例如 BO7 先赢 4 局。优先级：单场 → 阶段 → 赛事；覆盖留空表示继承。</p>
    <label className="field">赛事默认 BO<input aria-label="赛事默认 BO" type="number" min="1" step="2" required value={config.defaultBestOf} onChange={event => onChange({ ...config, defaultBestOf: Number(event.target.value) })} /></label>
    {Object.keys(config.matchBestOf).length > 0 && <p className="notice">当前单场覆盖：{Object.entries(config.matchBestOf).map(([id, bo]) => `${id} = BO${bo}`).join('、')}。这些比赛优先使用单场设置，不继承赛事或阶段 BO。</p>}
    <div className="score-inputs">{template.stages.map(stage => <label className="field" key={stage.id}>{stage.name}阶段 BO<input aria-label={`${stage.name}阶段 BO`} type="number" min="1" step="2" placeholder="继承赛事" value={config.stageBestOf[stage.id] ?? ''} onChange={event => override('stageBestOf', stage.id, event.target.value)} /></label>)}</div>
    <details open={Object.keys(config.matchBestOf).length > 0}><summary>单场 BO 覆盖</summary><p className="form-help">已有单场覆盖不会随赛事或阶段 BO 改变。要恢复继承，请清空对应单场输入框。</p><div className="score-inputs">{template.matches.map(match => {
      const stage = template.stages.find(stage => stage.rounds.some(round => round.matchIds.includes(match.id)))!;
      const round = stage.rounds.find(round => round.matchIds.includes(match.id))!;
      const source = config.matchBestOf[match.id] !== undefined ? '单场覆盖' : config.stageBestOf[stage.id] !== undefined ? `${stage.name}阶段` : '赛事默认';
      return <label className="field" key={match.id}>{match.id} · {round.name}<input aria-label={`${match.id} BO`} type="number" min="1" step="2" placeholder="继承阶段或赛事" value={config.matchBestOf[match.id] ?? ''} onChange={event => override('matchBestOf', match.id, event.target.value)} /><span role="status" aria-label={`${match.id} 生效 BO`}>生效：{effective(match.id)} · 来源：{source}</span></label>;
    })}</div></details>
  </div>;
}
