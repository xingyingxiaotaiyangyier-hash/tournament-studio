import type { TournamentTemplate } from '../domain/models';

/** Old A templates retain their global order. New hybrid qualifiers opt out explicitly. */
export function executionPrerequisiteIds(template: TournamentTemplate, matchId: string): string[] {
  const target = template.matches.findIndex(m => m.id === matchId);
  const schedules = template.stages.filter(s => s.format.config.sequentialExecution === true);
  const applies = schedules.some(stage => {
    const start = stage.format.config.sequentialExecutionStart;
    if (start === undefined) return true;
    const index = template.matches.findIndex(m => m.id === start);
    if (index < 0) throw new Error('执行顺序起点不存在');
    return target >= index;
  });
  return applies ? template.matches.slice(0, target).map(m => m.id) : [];
}
