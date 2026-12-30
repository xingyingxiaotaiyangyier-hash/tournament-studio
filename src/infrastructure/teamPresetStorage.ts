import { EMPTY_TEAM_PRESETS, TEAM_PRESET_KEY, parseTeamPresets, type TeamPresetConfig } from '../application/teamPresets';
import { guardedSet } from './storageGate';

export interface TeamPresetStoragePort {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** UI preference storage only; never a tournament save key. */
export function loadTeamPresets(storage: TeamPresetStoragePort): TeamPresetConfig {
  const raw = storage.getItem(TEAM_PRESET_KEY);
  return raw === null ? structuredClone(EMPTY_TEAM_PRESETS) : parseTeamPresets(raw);
}

export function persistTeamPresets(config: TeamPresetConfig, storage: TeamPresetStoragePort, expectedRaw?: string | null): void {
  const raw = JSON.stringify(config);
  parseTeamPresets(raw);
  if (expectedRaw !== undefined && storage.getItem(TEAM_PRESET_KEY) !== expectedRaw) throw new Error('快速选队配置已在其他页面改变，请关闭后重新打开。');
  guardedSet(storage, TEAM_PRESET_KEY, raw);
}

export { TEAM_PRESET_KEY };
