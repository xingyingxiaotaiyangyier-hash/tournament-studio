import type { Decision } from '../../domain/models';
import type { AnyGameInput, ScoreRule } from './types';

export function requireText(value: string, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label}不能为空。`);
  return value.trim();
}

/** Supports 0–6 decimal places and up to 24 integer digits per value. */
function scaled(value: string, precision: number): bigint {
  if (typeof value !== 'string') throw new Error('分数必须以十进制字符串传入。');
  const match = /^(-?)(\d{1,24})(?:\.(\d+))?$/.exec(value.trim());
  if (!match || (match[3]?.length ?? 0) > precision) throw new Error('分数格式或小数精度不合法。');
  const magnitude = BigInt(match[2]!) * 10n ** BigInt(precision) + BigInt((match[3] ?? '').padEnd(precision, '0') || '0');
  return match[1] ? -magnitude : magnitude;
}

export function validateRule(rule: ScoreRule) {
  if (!rule || !['single-score', 'mean-variance'].includes(rule.id) || rule.version !== 1 || typeof rule.higherWins !== 'boolean') throw new Error('不支持的计分规则。');
  if (!Number.isInteger(rule.decimalPlaces) || rule.decimalPlaces < 0 || rule.decimalPlaces > 6) throw new Error('小数位数须为 0–6。');
  const min = scaled(rule.min, rule.decimalPlaces), max = scaled(rule.max, rule.decimalPlaces);
  if (min > max) throw new Error('评分下限不能超过上限。');
  return { min, max };
}

export function evaluateGame(input: AnyGameInput): Decision {
  requireText(input.id, '局 ID');
  requireText(input.seriesId, '系列 ID');
  if (!Number.isSafeInteger(input.index) || input.index < 1) throw new Error('局序号须为正整数。');
  if (!Array.isArray(input.entryIds) || input.entryIds.length !== 2 || input.entryIds.some(id => !id || id !== requireText(id, '队伍 ID')) || input.entryIds[0] === input.entryIds[1]) throw new Error('比赛双方须为两个不同的有效 ID。');
  if (input.mode === 'winner') {
    if ('scores' in input || 'rule' in input) throw new Error('胜者模式不得包含分数规则或比分。');
    if (input.winnerEntryId === null) return { status: 'pending', reason: '本局胜者已撤销，等待重新选择或人工裁定。' };
    if (!input.entryIds.includes(input.winnerEntryId)) throw new Error('胜者不是本局参赛者。');
    return { status: 'decided', winnerEntryId: input.winnerEntryId, loserEntryId: input.entryIds.find(id => id !== input.winnerEntryId)! };
  }
  if (input.mode !== undefined && input.mode !== 'score') throw new Error('未知的小局计分模式。');
  const { min, max } = validateRule(input.rule);
  const count = input.rule.id === 'mean-variance' ? 2 : 1;
  if (!Array.isArray(input.scores) || input.scores.length !== 2 || input.scores.some(side => !Array.isArray(side) || side.length !== count)) throw new Error(`每方必须填写 ${count} 项分数。`);
  const values = input.scores.map(side => side.map(value => {
    const score = scaled(value, input.rule.decimalPlaces);
    if (score < min || score > max) throw new Error('分数超出配置范围。');
    return score;
  }));
  const [left, right] = values as [bigint[], bigint[]];
  const leftSum = left.reduce((a, b) => a + b, 0n), rightSum = right.reduce((a, b) => a + b, 0n);
  let winningSide: number | null = null;
  if (leftSum !== rightSum) winningSide = (leftSum > rightSum) === input.rule.higherWins ? 0 : 1;
  else if (count === 2) {
    const leftVariance = (left[0]! - left[1]!) ** 2n;
    const rightVariance = (right[0]! - right[1]!) ** 2n;
    if (leftVariance !== rightVariance) winningSide = leftVariance < rightVariance ? 0 : 1;
  }
  return winningSide === null
    ? { status: 'pending', reason: '按当前计分规则无法判胜，等待人工裁定。' }
    : { status: 'decided', winnerEntryId: input.entryIds[winningSide]!, loserEntryId: input.entryIds[1 - winningSide]! };
}
