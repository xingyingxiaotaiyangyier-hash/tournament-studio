export type EventFamily = 'legacy' | 'swiss';
export type EventTab = 'overview' | 'stage' | 'data' | 'settings';

export const EVENT_TABS: { id: EventTab; label: string }[] = [
  { id: 'overview', label: '概览' },
  { id: 'stage', label: '赛事阶段' },
  { id: 'data', label: '赛事数据' },
  { id: 'settings', label: '赛事设置' },
];
