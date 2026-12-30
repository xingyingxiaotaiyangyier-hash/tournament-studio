import { participantName } from '../core/participants';
export interface TeamPreset {
  id: string;
  name: string;
  teams: string[];
  createdAt: string;
  updatedAt: string;
}
export interface TeamPresetConfig {
  version: 1;
  favoriteTeams: string[];
  presets: TeamPreset[];
}
export const TEAM_PRESET_KEY = 'tournament-studio.team-presets.v1';
export const EMPTY_TEAM_PRESETS: TeamPresetConfig = { version: 1, favoriteTeams: [], presets: [] };
export const BUILTIN_TEAM_NAMES = ['赤霄', '青岚', '星火', '逐月', '苍穹', '白露', '惊鸿', '长风', '玄甲', '云旗', '霜刃', '雷霆'];

export function normalizeTeamName(value: string): string {
  if (typeof value !== 'string') throw new Error('队伍名称必须是文字。');
  return participantName(value);
}

export function parseTeamPresets(raw: string | null): TeamPresetConfig {
  if (raw === null) return structuredClone(EMPTY_TEAM_PRESETS);
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new Error('快速选队配置不是有效 JSON。'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('快速选队配置格式无效。');
  const config = value as Record<string, unknown>;
  if (config.version !== 1 || !Array.isArray(config.favoriteTeams) || !Array.isArray(config.presets)) throw new Error('快速选队配置版本或字段无效。');
  const favoriteTeams = config.favoriteTeams.map(item => normalizeTeamName(item));
  const presets = config.presets.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('快速选队预设格式无效。');
    const preset = item as Record<string, unknown>;
    if (typeof preset.id !== 'string' || typeof preset.name !== 'string' || !Array.isArray(preset.teams) || typeof preset.createdAt !== 'string' || typeof preset.updatedAt !== 'string') throw new Error('快速选队预设缺少字段。');
    return { id: preset.id, name: normalizeTeamName(preset.name), teams: preset.teams.map(team => normalizeTeamName(team)), createdAt: preset.createdAt, updatedAt: preset.updatedAt };
  });
  if (new Set(favoriteTeams).size !== favoriteTeams.length || new Set(presets.map(p => p.id)).size !== presets.length || presets.some(p => !p.id.trim() || new Set(p.teams).size !== p.teams.length)) throw new Error('快速选队配置含重复或空标识。');
  return { version: 1, favoriteTeams, presets };
}

export function savePreset(config: TeamPresetConfig, name: string, teams: string[], at: string): TeamPresetConfig {
  const presetName = normalizeTeamName(name);
  const unique = [...new Set(teams.map(normalizeTeamName))];
  if (!unique.length) throw new Error('当前没有可保存的队伍。');
  const existing = config.presets.find(preset => preset.name === presetName);
  const preset: TeamPreset = existing
    ? { ...existing, name: presetName, teams: unique, updatedAt: at }
    : { id: crypto.randomUUID(), name: presetName, teams: unique, createdAt: at, updatedAt: at };
  return { ...config, presets: existing ? config.presets.map(item => item.id === existing.id ? preset : item) : [...config.presets, preset] };
}

export function removePreset(config: TeamPresetConfig, id: string): TeamPresetConfig {
  return { ...config, presets: config.presets.filter(preset => preset.id !== id) };
}

export function toggleFavorite(config: TeamPresetConfig, name: string): TeamPresetConfig {
  const favorite = normalizeTeamName(name);
  return { ...config, favoriteTeams: config.favoriteTeams.includes(favorite) ? config.favoriteTeams.filter(item => item !== favorite) : [...config.favoriteTeams, favorite] };
}

export function randomTeamNames(prefix: string, count: number, existing: string[]): string[] {
  if (!Number.isSafeInteger(count) || count < 1 || count > 64) throw new Error('生成数量须为 1–64。');
  const base = prefix.trim() || '队伍';
  const used = new Set(existing);
  const names: string[] = [];
  for (let index = 1; names.length < count && index <= count + 1000; index++) {
    const name = `${base}${String(index).padStart(2, '0')}`;
    if (used.has(name)) continue;
    used.add(name); names.push(normalizeTeamName(name));
  }
  if (names.length !== count) throw new Error('无法生成不重名的队伍。');
  return names;
}
