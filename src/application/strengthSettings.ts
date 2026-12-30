import type { Tournament } from '../domain/models';
import { defaultSimulationConfig, validateSimulationConfig, type SimulationConfig } from '../core/strength';

/** Ratings live in the event snapshot; no participant profile is mutated or consulted. */
export function configureSimulation(event: Tournament, config: SimulationConfig, at = new Date().toISOString()): Tournament {
  validateSimulationConfig(config, event.entries.map(e => e.id));
  if (!Number.isFinite(Date.parse(at))) throw new Error('配置时间无效。');
  if (JSON.stringify(event.simulationConfig) === JSON.stringify(config)) return event;
  if(event.simulationConfig?.form&&event.matches.some(m=>m.result))throw Error('本届已开赛，系列基础分和临场规则已冻结。');
  const next = structuredClone(event);
  next.schemaVersion = 2;
  next.simulationConfig = structuredClone(config);
  next.strengthHistory = [...(next.strengthHistory ?? []), { at, before: structuredClone(event.simulationConfig ?? defaultSimulationConfig(event)), after: structuredClone(config) }];
  next.updatedAt = at;
  // Keep the old undo record for auditing; snapshot equality prevents it from erasing this change.
  return next;
}
