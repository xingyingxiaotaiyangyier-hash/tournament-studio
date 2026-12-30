import { describe, expect, it } from 'vitest';
import { championshipSeriesConfig, resolveBestOf } from './config';
import { singleElimination4 } from '../../templates/single-elimination-4';
import { singleElimination8 } from '../../templates/single-elimination-8';
import { modifiedDoubleElimination8A } from '../../templates/modified-double-elimination-8-a';
import { modifiedDoubleElimination10A } from '../../templates/modified-double-elimination-10-a';
import { largeKnockoutTemplate } from '../../templates/large-knockout';

describe('New championship BO defaults', () => {
  const formats = [
    [singleElimination4, 'M3'], [singleElimination8, 'M7'],
    [modifiedDoubleElimination8A, 'GF'], [modifiedDoubleElimination10A, 'M18'],
    [largeKnockoutTemplate('16', 42), 'R2-1'], [largeKnockoutTemplate('32', 42), 'R2-1'],
    [largeKnockoutTemplate('16-hybrid', 42), 'GF'], [largeKnockoutTemplate('32-hybrid', 42), 'GF'],
  ] as const;
  for (const [template, final] of formats) {
    it(template.id, () => {
      const config = championshipSeriesConfig(template);
      for (const match of template.matches) {
        expect(resolveBestOf(config, template, match.id)).toBe(match.id === final ? 9 : 7);
      }
      config.matchBestOf[final] = 5;
      expect(resolveBestOf(JSON.parse(JSON.stringify(config)), template, final)).toBe(5);
      expect(championshipSeriesConfig(template).matchBestOf[final]).toBe(9);
    });
  }
});
