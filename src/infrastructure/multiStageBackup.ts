import type { MultiStageWorkspace } from '../domain/swissEvent';
import { MAX_SWISS_IMPORT_BYTES, shape, validateMultiStageWorkspace } from './multiStageStorage';

export function exportMultiStageBackup(workspace: MultiStageWorkspace, at = new Date().toISOString()): string {
  return JSON.stringify({ format: 'tournament-studio-multistage-backup', version: workspace.version, exportedAt: at, workspace: validateMultiStageWorkspace(workspace) }, null, 2);
}
export function parseMultiStageBackup(raw: string): MultiStageWorkspace {
  if (new TextEncoder().encode(raw).length > MAX_SWISS_IMPORT_BYTES) throw new Error('瑞士轮备份超过128 MiB，未导入');
  const data = shape(JSON.parse(raw.replace(/^\uFEFF/, '')), 'format version exportedAt workspace');
  if (data.format !== 'tournament-studio-multistage-backup' || ![1, 2, 3, 4, 5, 6, 7, 8].includes(Number(data.version)) || typeof data.version !== 'number'
    || typeof data.exportedAt !== 'string' || !Number.isFinite(Date.parse(data.exportedAt))) throw new Error('不支持的瑞士轮备份版本；旧赛事备份请使用原导入入口');
  const workspace = validateMultiStageWorkspace(data.workspace);
  if (workspace.version !== data.version) throw new Error('备份版本与工作区不一致');
  return workspace;
}
