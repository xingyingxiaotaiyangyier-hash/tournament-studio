import type { Tournament } from '../domain/models';
import type { SimulationConfig } from '../core/strength';
import { configureSimulation } from './strengthSettings';

/** Project the same event-level snapshot onto this stage's exact entrant IDs. */
export function applyStageStrength(tournament: Tournament, config: SimulationConfig, at: string): Tournament {
  return configureSimulation(tournament, { ...config,
    ratings: Object.fromEntries(tournament.entries.map(e => [e.id, config.ratings[e.id]!])),
    ...(config.grades ? { grades: Object.fromEntries(tournament.entries.map(e => [e.id, config.grades![e.id]!])) } : {}),
  }, at);
}
