import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SeriesConfigEditor } from '../components/SeriesConfigEditor';
import { singleElimination8 } from '../templates/single-elimination-8';
import { modifiedDoubleElimination10A, doubleEliminationSeriesConfig } from '../templates/modified-double-elimination-10-a';
import { modifiedDoubleElimination8A, eightDoubleSeriesConfig } from '../templates/modified-double-elimination-8-a';
import { defaultSeriesConfig, resolveBestOf } from '../core/scorekeeping/config';
import { createRegisteredTournament } from './actions';
import { configureSeries, prepareSeriesChange, seriesPayload } from './seriesActions';
import { prepareSimulation } from './simulation';
import { decodeWorkspace, emptyWorkspace } from '../infrastructure/storage';
import { champion } from '../core/engine';
import { exportBackup, parseBackup } from '../infrastructure/workspaceBackup';
import { selectTournament } from './tournamentManagement';

const cases = [
  { template: singleElimination8, defaults: defaultSeriesConfig, final: 'M7', stage: 'knockout' },
  { template: modifiedDoubleElimination10A, defaults: doubleEliminationSeriesConfig, final: 'M9', stage: 'winners' },
  { template: modifiedDoubleElimination8A, defaults: eightDoubleSeriesConfig, final: 'W7', stage: 'winners' },
];
const at = '2026-10-12T12:00:00.000Z';
describe('final BO configuration sources and effective behavior', () => {
  for (const source of ['event', 'stage', 'match'] as const) it.each([1, 3, 5])(`M9 ${source} BO%s survives creation, switching, refresh and backup`, bo => {
    const config = structuredClone(doubleEliminationSeriesConfig);
    expect(config.matchBestOf).toEqual({});
    config.defaultBestOf = source === 'event' ? bo : 7;
    if (source !== 'event') config.stageBestOf.winners = source === 'stage' ? bo : 9;
    if (source === 'match') config.matchBestOf.M9 = bo;
    const html = renderToStaticMarkup(createElement(SeriesConfigEditor, { template: modifiedDoubleElimination10A, config, onChange: () => {} }));
    const label = source === 'match' ? '单场覆盖' : source === 'stage' ? '胜者组（含入围赛）阶段' : '赛事默认';
    expect(html).toContain(`aria-label="M9 生效 BO">生效：BO${bo} · 来源：${label}`);
    let state = emptyWorkspace();
    state.participants = Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, name: `队${i}`, attributes: {}, extensions: {} }));
    state.registration = state.participants.map(p => p.id);
    for (const id of ['first', 'second']) state = createRegisteredTournament(state, id, id, at, config, modifiedDoubleElimination10A, 'winner');
    state = parseBackup(exportBackup(decodeWorkspace(JSON.stringify(selectTournament(state, 'first')))));
    expect(state.tournaments[0]!.seriesConfig).toEqual(config);
    let event = prepareSimulation(state.tournaments[0]!, 'all', false, () => .1, at).next;
    expect(seriesPayload(event.matches.find(m => m.id === 'M9')!.result!).bestOf).toBe(bo);
    expect(seriesPayload(event.matches.find(m => m.id === 'M9')!.result!).left).toBe((bo + 1) / 2);
    state.tournaments[0] = event;
    expect(parseBackup(exportBackup(state))).toEqual(state);
    // Historical explicit overrides are never removed; clearing an unplayed match restores inheritance.
    const inherited = structuredClone(config); delete inherited.matchBestOf.M9;
    event = configureSeries(state.tournaments[1]!, inherited);
    expect(event.seriesConfig!.matchBestOf.M9).toBeUndefined();
    expect(resolveBestOf(event.seriesConfig!, event.template, 'M9')).toBe(inherited.stageBestOf.winners ?? inherited.defaultBestOf);
  });
  it('preserves explicit ten-player M9 override and other stage defaults', () => {
    const config = structuredClone(doubleEliminationSeriesConfig);
    expect(config.matchBestOf.M9).toBeUndefined();
    config.matchBestOf.M9 = 3; // Explicit historical/user override remains authoritative.
    config.defaultBestOf = 5; config.stageBestOf.winners = 1;
    expect(resolveBestOf(config, modifiedDoubleElimination10A, 'M9')).toBe(3);
    expect(resolveBestOf(config, modifiedDoubleElimination10A, 'M8')).toBe(1);
    expect(resolveBestOf(config, modifiedDoubleElimination10A, 'M10')).toBe(3);
    expect(resolveBestOf(config, modifiedDoubleElimination10A, 'M18')).toBe(5);
    delete config.matchBestOf.M9;
    expect(resolveBestOf(config, modifiedDoubleElimination10A, 'M9')).toBe(1);
    delete config.stageBestOf.winners;
    expect(resolveBestOf(config, modifiedDoubleElimination10A, 'M9')).toBe(5);
  });
  for (const { template, defaults, final, stage } of cases) for (const mode of ['score', 'winner'] as const) {
    it.each([1, 3, 5])(`${template.id} ${mode} final BO%s display, creation, decision, advancement and history lock`, bo => {
      const config = structuredClone(defaults);
      config.defaultBestOf = 7; config.stageBestOf[stage] = 9; config.matchBestOf[final] = bo;
      const html = renderToStaticMarkup(createElement(SeriesConfigEditor, { template, config, onChange: () => {} }));
      expect(html).toContain('<details open="">');
      expect(html).toContain(`aria-label="${final} 生效 BO">生效：BO${bo} · 来源：单场覆盖`);
      const state = emptyWorkspace();
      state.participants = Array.from({ length: template.entrantCount }, (_, i) => ({ id: `p${i}`, name: `选手${i}`, attributes: {}, extensions: {} }));
      state.registration = state.participants.map(p => p.id);
      const created = createRegisteredTournament(state, 'bo-test', 'BO验收', at, config, template, mode);
      let event = created.tournaments[0]!;
      expect(event.seriesConfig).toEqual(config);
      for (const match of template.matches) {
        if (match.id === final) break;
        event = prepareSimulation(event, match.id, false, () => 0.1, at).next;
      }
      const originalPair = event.matches.find(m => m.id === final)!.entryIds;
      const needed = (bo + 1) / 2;
      for (let game = 0; game < needed; game++) {
        const current = event.matches.find(m => m.id === final)!;
        event = prepareSeriesChange(event, final, mode === 'winner'
          ? { kind: 'record-winner', winnerEntryId: originalPair[0]!, expectedMatchRevision: current.result?.revision ?? 0 }
          : { kind: 'record', scores: [['90'], ['10']] }, { at, actor: '裁判', reason: '回归测试' }).next;
        const result = event.matches.find(m => m.id === final)!.result!;
        expect(seriesPayload(result).bestOf).toBe(bo);
        expect(result.decision.status).toBe(game + 1 === needed ? 'decided' : 'pending');
        for (const target of event.matches) target.sources.forEach((source, side) => {
          if (source.kind === 'match-result' && source.matchId === final) {
            expect(target.entryIds[side]).toBe(game + 1 < needed ? null : originalPair[source.outcome === 'winner' ? 0 : 1]);
          }
        });
      }
      const saved = JSON.stringify(event);
      expect(() => configureSeries(event, { ...config, matchBestOf: { ...config.matchBestOf, [final]: bo === 1 ? 3 : 1 } })).toThrow('已录入');
      expect(JSON.stringify(event)).toBe(saved);
      if (event.status !== 'completed') event = prepareSimulation(event, 'all', false, () => 0.1, at).next;
      expect(champion(event)).toBeDefined();
      created.tournaments = [event]; expect(decodeWorkspace(JSON.stringify(created))).toEqual(created);
    });
  }
});
