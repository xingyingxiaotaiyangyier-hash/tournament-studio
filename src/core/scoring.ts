import type { ScoringRule } from './contracts';
import type { ModuleRef } from '../domain/models';

export const integerScoreRef: ModuleRef = { id: 'integer-score', version: 1, config: {} };

/** This rule owns score semantics; the bracket engine only consumes Decision. */
export const integerScoreRule: ScoringRule = {
  id: integerScoreRef.id,
  version: integerScoreRef.version,
  evaluate(entryIds, payload) {
    const { left, right } = payload;
    if (typeof left !== 'number' || typeof right !== 'number' || !Number.isSafeInteger(left) || !Number.isSafeInteger(right) || left < 0 || right < 0) {
      throw new Error('比分必须是非负安全整数，不接受空值、小数或无限大数值。');
    }
    if (entryIds[0] === entryIds[1]) throw new Error('比赛双方不能是同一队伍。');
    if (left === right) return { status: 'pending', reason: '同分待裁定；更新为有效的非平局比分后才会晋级。' };
    return { status: 'decided', winnerEntryId: entryIds[left > right ? 0 : 1], loserEntryId: entryIds[left > right ? 1 : 0] };
  },
};

export function parseScore(value: string): number {
  if (!/^\d+$/.test(value.trim())) throw new Error('请输入非负整数比分。');
  const score = Number(value.trim());
  if (!Number.isSafeInteger(score)) throw new Error('比分过大，请输入安全整数。');
  return score;
}
