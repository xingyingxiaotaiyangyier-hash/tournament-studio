import type { MatchDefinition, Round, SlotSource, TournamentTemplate } from '../domain/models';
import { modifiedDoubleElimination8A } from './modified-double-elimination-8-a';
import { drawRandom } from '../application/playoffDraw';

export type LargeKnockoutChoice = '16' | '32' | '16-hybrid' | '32-hybrid';
const seed = (value: number): SlotSource => ({ kind: 'seed', seed: value });
const winner = (matchId: string): SlotSource => ({ kind: 'match-result', matchId, outcome: 'winner' });

/** Standard bracket seeding order. Registration supplies the confirmed slot order. */
function seedOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const next = order.length * 2;
    order = order.flatMap(value => [value, next + 1 - value]);
  }
  return order;
}

function singleRounds(size: 16 | 32, stopAt = 1): { rounds: Round[]; matches: MatchDefinition[] } {
  const order = seedOrder(size);
  const rounds: Round[] = [];
  const matches: MatchDefinition[] = [];
  let currentIds: string[] = [];
  let roundSize: number = size;
  while (roundSize >= 2) {
    const roundId = roundSize === size ? `round-${size}` : `round-${roundSize}`;
    const name = roundSize === 2 ? '决赛' : roundSize === 4 ? '半决赛' : roundSize === 8 ? '四分之一决赛' : roundSize === 16 ? '十六强' : '三十二强';
    const ids: string[] = [];
    if (roundSize === size) {
      for (let index = 0; index < order.length; index += 2) {
        const id = `R${size}-${index / 2 + 1}`;
        matches.push({ id, roundId, sources: [seed(order[index]!), seed(order[index + 1]!)] });
        ids.push(id);
      }
    } else {
      for (let index = 0; index < currentIds.length; index += 2) {
        const id = `R${roundSize}-${index / 2 + 1}`;
        matches.push({ id, roundId, sources: [winner(currentIds[index]!), winner(currentIds[index + 1]!)] });
        ids.push(id);
      }
    }
    rounds.push({ id: roundId, name, matchIds: ids });
    currentIds = ids;
    if (currentIds.length === stopAt) break;
    roundSize /= 2;
  }
  return { rounds, matches };
}

export function singleElimination(size: 16 | 32): TournamentTemplate {
  const { rounds, matches } = singleRounds(size);
  return {
    id: `single-elimination-${size}`,
    version: 1,
    name: `${size === 16 ? '16' : '32'} 强单败淘汰赛`,
    entrantCount: size,
    stages: [{ id: 'knockout', name: '淘汰赛', format: { id: 'single-elimination', version: 1, config: { thirdPlaceMatch: false } }, rounds }],
    matches,
  };
}


/** Accept the complete supported structure, not only a claimed template ID. */
export function isLargeKnockoutTemplate(value: unknown, seed?: number): boolean {
  return ([16, 32] as const).some(size => JSON.stringify(value) === JSON.stringify(singleElimination(size))
    || (validDrawSeed(seed) && JSON.stringify(value) === JSON.stringify(hybridDouble(size, seed))));
}

export function validDrawSeed(seed: unknown): seed is number {
  return Number.isSafeInteger(seed) && Number(seed) >= 0 && Number(seed) <= 0xffffffff;
}

/** Reuse the application's existing deterministic draw, never a second random engine. */
export function shuffleWithSeed<T>(items: readonly T[], seed: number): T[] {
  const random = drawRandom(seed), result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

export function finalDrawSeed(seed: number): number {
  const random = drawRandom(seed);
  return Math.floor(random() * 0x100000000);
}

/** Qualifier winners feed a fixed, seeded eight-team draw; the A graph is unchanged. */
export function hybridDouble(size: 16 | 32, seed: number): TournamentTemplate {
  const qualifier = singleRounds(size, 8);
  const winners = shuffleWithSeed(qualifier.rounds.at(-1)!.matchIds, seed);
  if (winners.length !== 8) throw new Error('混合赛的单败阶段必须产生八强');
  const stages = structuredClone(modifiedDoubleElimination8A.stages).map(stage => ({
    ...stage, format: { ...stage.format, config: { ...stage.format.config, sequentialExecutionStart: 'W1' } },
  }));
  const matches = modifiedDoubleElimination8A.matches.map(match => ({ ...structuredClone(match),
    sources: match.sources.map(source => source.kind === 'seed' ? winner(winners[source.seed - 1]!) : structuredClone(source)) as [SlotSource, SlotSource],
  }));
  return { id: `hybrid-double-${size}`, version: 1, name: `${size} 强混合淘汰（单败至八强，八强改良双败 A）`, entrantCount: size,
    stages: [{ id: 'qualifier', name: '单败晋级阶段', format: { id: 'single-elimination', version: 1, config: { thirdPlaceMatch: false } }, rounds: qualifier.rounds }, ...stages],
    matches: [...qualifier.matches, ...matches] };
}

export function largeKnockoutTemplate(choice: LargeKnockoutChoice, seed: number): TournamentTemplate {
  return choice.endsWith('-hybrid') ? hybridDouble(choice === '16-hybrid' ? 16 : 32, finalDrawSeed(seed)) : singleElimination(choice === '16' ? 16 : 32);
}
