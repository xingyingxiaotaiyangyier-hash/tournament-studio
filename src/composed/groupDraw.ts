import { shuffleWithSeed } from '../templates/large-knockout';

export function groupDraw(ids: string[], count: number, seed: number, manual?: Record<string, number>) {
  if (!Number.isInteger(count) || count < 1 || count > 26) throw Error('小组数量应为 1 到 26');
  if (new Set(ids).size !== ids.length) throw Error('不能重复选择队伍');
  const groups = Array.from({length: count}, (_, i) => ({
    id: String.fromCharCode(65 + i), participantIds: [] as string[]
  }));
  const ordered = manual ? ids : shuffleWithSeed(ids, seed);
  ordered.forEach((id, i) => {
    const assigned = manual?.[id];
    const index = assigned !== undefined && groups[assigned] ? assigned : i % count;
    groups[index]!.participantIds.push(id);
  });
  return groups;
}
