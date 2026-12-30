import { expect, it } from 'vitest';
import { parseTeamPresets } from '../application/teamPresets';
import { persistTeamPresets, TEAM_PRESET_KEY } from './teamPresetStorage';

it('rejects malformed names, duplicate IDs and invalid configuration before writing', () => {
  const base = { version: 1 as const, favoriteTeams: ['甲'], presets: [] };
  expect(() => parseTeamPresets(JSON.stringify({ ...base, favoriteTeams: [{}] }))).toThrow();
  expect(() => parseTeamPresets(JSON.stringify({ ...base, favoriteTeams: ['甲', '甲'] }))).toThrow();
  const preset = { id: 'p', name: '预设', teams: ['甲'], createdAt: 'now', updatedAt: 'now' };
  expect(() => parseTeamPresets(JSON.stringify({ ...base, presets: [preset, preset] }))).toThrow();
  let writes = 0;
  expect(() => persistTeamPresets({ ...base, favoriteTeams: [''] }, { getItem: () => null, setItem: () => { writes++; } })).toThrow();
  expect(writes).toBe(0);
});

it('protects an external update and propagates quota failure without overwriting', () => {
  const config = { version: 1 as const, favoriteTeams: ['甲'], presets: [] };
  let raw = 'external';
  const storage = { getItem: (key: string) => key === TEAM_PRESET_KEY ? raw : null, setItem: (key: string, value: string) => { expect(key).toBe(TEAM_PRESET_KEY); raw = value; } };
  expect(() => persistTeamPresets(config, storage, null)).toThrow('其他页面');
  expect(raw).toBe('external');
  persistTeamPresets(config, storage, 'external');
  const saved = raw;
  expect(() => persistTeamPresets(config, { getItem: (key: string) => key === TEAM_PRESET_KEY ? saved : null, setItem: () => { throw new Error('QuotaExceededError'); } }, saved)).toThrow('Quota');
  expect(raw).toBe(saved);
});
