import { describe, expect, it } from 'vitest';
import { parseTeamPresets, randomTeamNames, removePreset, savePreset, toggleFavorite } from './teamPresets';

describe('quick team presets', () => {
  it('roundtrips presets and rejects malformed configuration', () => {
    const at = '2026-11-07T00:00:00.000Z';
    let config = savePreset({ version: 1, favoriteTeams: [], presets: [] }, '周末八队', ['甲', '乙', '甲'], at);
    expect(config.presets[0]!.teams).toEqual(['甲', '乙']);
    config = toggleFavorite(config, '甲');
    const restored = parseTeamPresets(JSON.stringify(config));
    expect(restored).toEqual(config);
    expect(removePreset(restored, restored.presets[0]!.id).presets).toHaveLength(0);
    expect(() => parseTeamPresets('{bad')).toThrow('有效 JSON');
    expect(() => parseTeamPresets(JSON.stringify({ version: 2 }))).toThrow();
  });

  it('generates unique names and respects existing names', () => {
    const first = randomTeamNames('队伍', 8, []);
    expect(new Set(first).size).toBe(8);
    const second = randomTeamNames('队伍', 4, first);
    expect(second.every(name => !first.includes(name))).toBe(true);
    expect(() => randomTeamNames('队伍', 65, [])).toThrow();
  });
});
