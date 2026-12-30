import { ruleError } from './qualification';
import { replayGroupStage } from '../groupStage/engine';
import { validateSimulationConfig } from '../core/strength';
import { validateSeriesConfig } from '../core/scorekeeping/config';
import { playoffTemplate } from '../application/playoffDraw';
import type { ComposedAction, ComposedEvent } from './model';

export function exact(value: unknown, required: string, optional = ''): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('组合赛事对象无效');
  const needed = required.split(' ').filter(Boolean), allowed = [...needed, ...optional.split(' ')];
  if (needed.some(k => !Object.hasOwn(value, k)) || Object.keys(value).some(k => !allowed.includes(k))) throw new Error('组合赛事含未知字段或缺少字段');
}
function time(value: unknown) { if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new Error('操作时间无效'); }
function text(value: unknown) { if (typeof value !== 'string' || !value.trim()) throw new Error('文本不能为空'); }
export function validateComposedDefinition(event: ComposedEvent) {
  exact(event, 'kind version id name createdAt group rules playoffs actions', 'lockedAt standalone');
  if (event.kind !== 'composed-event' || event.version !== 1 || !Array.isArray(event.actions)) throw new Error('不支持的组合赛事格式');
  text(event.id); text(event.name); time(event.createdAt); if (event.lockedAt !== undefined) time(event.lockedAt);
  replayGroupStage(event.group);
  if (event.group.dataOrigin !== 'registered' || event.group.parentEventId !== event.id || event.group.actions.length || event.group.lockedAt) throw new Error('组合赛事初始阶段必须是独立的正式报名快照，不能包含演示数据或结果');
  const rules = event.rules; exact(rules, 'points boRanking perGroup');
  if (rules.points !== null) { exact(rules.points, 'win draw loss'); if (Object.values(rules.points).some(n => !Number.isSafeInteger(n) || n < 0)) throw new Error('积分必须是非负整数'); }
  if (rules.boRanking !== null && !['wins', 'difference'].includes(rules.boRanking)) throw new Error('不支持的排名规则');
  if (!rules.perGroup || typeof rules.perGroup !== 'object' || Array.isArray(rules.perGroup)) throw new Error('晋级名额无效');
  for (const [id, n] of Object.entries(rules.perGroup)) if (!event.group.groups.some(g => g.id === id && n >= 1 && n <= g.entryIds.length) || !Number.isSafeInteger(n)) throw new Error('晋级名额与小组不匹配');
  if ('standalone' in event) {
    if (event.standalone !== true || event.playoffs !== null || event.group.scoring.mode !== 'bo')
      throw new Error('独立小组赛只能使用小组 BO 赛制');
    const error = ruleError(event.group, rules);
    if (error) throw new Error(error);
  }
  if (event.playoffs !== null) {
    const p = event.playoffs; exact(p, 'format scoring series draw simulation');
    if (p.draw !== 'group-seeded-avoid-rematch' || !['score', 'winner', 'series'].includes(p.scoring)) throw new Error('八强计分或抽签配置不合法');
    if (!['single-elimination-8', 'modified-double-elimination-8-a'].includes(p.format)) throw new Error('当前未开放其他后续阶段');
    validateSeriesConfig(p.series, playoffTemplate(p.format));
    validateSimulationConfig(p.simulation, event.group.entries.map(e => e.id));
  }
}
export function validateComposedAction(action: ComposedAction) {
  if (!action) throw new Error('组合赛事操作无效');
  const fields = { group: 'action', tiebreak: 'index action', 'tiebreak-start': 'at', rules: 'rules playoffs at', 'playoff-start': 'seed at', playoff: 'action', batch: 'id steps at stop', undo: 'target at reason' };
  if (!Object.hasOwn(fields, action.type)) throw new Error('未知组合赛事操作');
  exact(action, 'type ' + fields[action.type]);
  if ('at' in action) time(action.at);
  if (action.type === 'batch') {
    text(action.id); text(action.stop);
    if (!Array.isArray(action.steps) || !action.steps.length || action.steps.length > 200) throw new Error('批次操作数量无效');
    for (const s of action.steps) { if (s.type === 'rules') throw new Error('模拟不能猜测或替换配置'); validateComposedAction(s); if (!['group', 'tiebreak', 'tiebreak-start', 'playoff-start', 'playoff'].includes(s.type)) throw new Error('批次不能嵌套或撤销');
      if (s.type === 'playoff' && s.action.type === 'simulate' && s.action.mode === 'undo') throw new Error('批次不能撤销');
      if ((s.type === 'group' || s.type === 'tiebreak' || s.type === 'playoff') && s.action.type !== 'simulate') throw new Error('一键模拟不能覆盖人工或配置操作'); }
  }
  if (action.type === 'undo') { text(action.reason); if (!Number.isSafeInteger(action.target) || action.target < 0) throw new Error('撤销编号无效'); }
  if (action.type === 'tiebreak' && (!Number.isSafeInteger(action.index) || action.index < 0)) throw new Error('加赛编号无效');
  if (action.type === 'playoff') {
    const a = action.action; const options = { score: 'matchId scores at', series: 'matchId command operation', simulate: 'matchId mode seed at', strength: 'config at' };
    if (!a || !Object.hasOwn(options, a.type)) throw new Error('未知八强操作');
    exact(a, 'type ' + options[a.type]); if ('at' in a) time(a.at);
    if (a.type === 'simulate' && !['next', 'match', 'undo'].includes(a.mode)) throw new Error('模拟模式无效');
    if (a.type === 'score' && (!Array.isArray(a.scores) || a.scores.length !== 2 || a.scores.some(s => typeof s !== 'string'))) throw new Error('比分无效');
  }
}
