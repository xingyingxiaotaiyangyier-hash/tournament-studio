import { expect, it } from 'vitest';
import { singleElimination, isLargeKnockoutTemplate } from './large-knockout';
import { emptyWorkspace, decodeWorkspace } from '../infrastructure/storage';
import { createRegisteredTournament } from '../application/actions';
import { prepareSimulation } from '../application/simulation';
import { drawRandom } from '../application/playoffDraw';
import { defaultSeriesConfig } from '../core/scorekeeping/config';
import { buildSymmetricLayout } from '../components/SymmetricBracket';
import { exportBackup, parseBackup } from '../infrastructure/workspaceBackup';

it.each([16, 32] as const)('runs %i players through the existing engine and restores backup', size => {
  let state = emptyWorkspace();
  state.participants = Array.from({ length: size }, (_, i) => ({ id: 'p' + i, name: '队伍' + i, attributes: {}, extensions: {} }));
  const template = singleElimination(size);
  state = createRegisteredTournament(state, 'large', '大赛', '2026-11-11T00:00:00Z', defaultSeriesConfig, template, 'winner', { participantIds: state.participants.map(p => p.id) });
  state.tournaments[0] = prepareSimulation(state.tournaments[0]!, 'all', false, drawRandom(42)).next;
  expect(state.tournaments[0]!.matches.filter(m => m.status === 'completed')).toHaveLength(size - 1);
  expect(decodeWorkspace(JSON.stringify(state))).toEqual(state);
  expect(parseBackup(exportBackup(state))).toEqual(state);
  const layout = buildSymmetricLayout(template, false);
  expect(new Set(layout.places.map(p => p.id)).size).toBe(size - 1);
  expect(layout.lines).toHaveLength(size - 2);
  for (const line of layout.lines) expect(template.matches.find(m => m.id === line.target)!.sources.some(s => s.kind === 'match-result' && s.matchId === line.source)).toBe(true);
  const corrupt = structuredClone(template); corrupt.matches[0] = { ...corrupt.matches[0]!, sources: [corrupt.matches[0]!.sources[0], corrupt.matches[0]!.sources[0]] };
  expect(isLargeKnockoutTemplate(corrupt)).toBe(false);
  state.tournaments[0]!.template = corrupt;
  expect(() => decodeWorkspace(JSON.stringify(state))).toThrow();
});

it.each([16, 32] as const)('finishes hybrid %i and restores the exact seeded bracket', async size => {
  const { largeKnockoutTemplate } = await import('./large-knockout');
  const template = largeKnockoutTemplate(size === 16 ? '16-hybrid' : '32-hybrid', 42);
  let state = emptyWorkspace();
  state.participants = Array.from({ length: size }, (_, i) => ({ id: 'p' + i, name: 'team' + i, attributes: {}, extensions: {} }));
  state = createRegisteredTournament(state, 'hybrid', 'Hybrid', '2026-11-11T00:00:00Z', defaultSeriesConfig, template, 'winner', { participantIds: state.participants.map(p => p.id), drawSeed: 42 });
  state.tournaments[0] = prepareSimulation(state.tournaments[0]!, 'all', false, drawRandom(42)).next;
  expect(state.tournaments[0]!.matches.filter(m => m.status === 'completed')).toHaveLength(size - 8 + 14);
  expect(parseBackup(exportBackup(state))).toEqual(state);
});
