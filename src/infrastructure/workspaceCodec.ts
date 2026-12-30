/** Lossless local-storage representation only. Domain state and portable JSON stay unchanged. */
const FORMAT = 'tournament-studio-local-dedup';
const THRESHOLD = 512 * 1024;
export const MAX_LOGICAL_BYTES = 8 * 1024 * 1024;
export const MAX_LOCAL_BYTES = 4 * 1024 * 1024;
type Node = ['v', string | number | boolean | null] | ['a', number[]] | ['o', [number, number][]] | ['j', number];
const bytes = (s: string) => new TextEncoder().encode(s).length;
export class WorkspaceCapacityError extends Error {
  constructor(message: string) { super(message); this.name = 'WorkspaceCapacityError'; }
}
export function storageFailure(error: unknown): Error {
  if (error && typeof error === 'object' && ('name' in error && ['QuotaExceededError', 'NS_ERROR_DOM_QUOTA_REACHED'].includes(String(error.name)))) {
    return new WorkspaceCapacityError('浏览器存储配额不足，本次操作未保存，原存档未改变。请先导出当前存档；如需保留本次操作，请下载“导出未保存操作”。不要清除浏览器数据。');
  }
  return error instanceof Error ? error : new Error('本地存储不可用，本次操作未保存。');
}
// The v1 fallback still protects localStorage. IndexedDB uses per-event records.
let partitioned=false;
export function enableDatabaseEncoding(){partitioned=true}
export function encodeWorkspace(raw: string): string {
  if(partitioned){
    if(bytes(raw)>128*1024*1024)throw new WorkspaceCapacityError('活动工作区已达 128 MiB，请先归档已结束赛事。');
    return raw;
  }
  const logicalBytes = bytes(raw);
  if (logicalBytes > MAX_LOGICAL_BYTES) throw new WorkspaceCapacityError('完整工作区已超过8 MiB安全上限，已阻止继续累积历史；本次操作未保存，原数据未删除。请导出存档及未保存操作备份。');
  if (logicalBytes < THRESHOLD) return raw;
  const nodes: Node[] = [], index = new Map<string, number>();
  const intern = (node: Node): number => {
    const key = JSON.stringify(node), existing = index.get(key);
    if (existing !== undefined) return existing;
    const id = nodes.length; nodes.push(node); index.set(key, id); return id;
  };
  const visit = (value: unknown, snapshot = false): number => {
    // Parse only the two existing undo JSON strings; retain their exact original text on round trip.
    if (snapshot && typeof value === 'string') {
      try { const parsed: unknown = JSON.parse(value); if (JSON.stringify(parsed) === value) return intern(['j', visit(parsed)]); } catch { /* semantic validator handles malformed snapshots */ }
    }
    if (Array.isArray(value)) return intern(['a', value.map(v => visit(v))]);
    if (value && typeof value === 'object') return intern(['o', Object.entries(value).map(([key, v]): [number, number] => [intern(['v', key]), visit(v, (key === 'before' || key === 'after') && typeof v === 'string')])]);
    return intern(['v', value as string | number | boolean | null]);
  };
  const root = visit(JSON.parse(raw));
  const encoded = JSON.stringify({ storageFormat: FORMAT, version: 1, logicalBytes, nodes, root });
  const stored = encoded.length < raw.length ? encoded : raw;
  if (stored.length * 2 > MAX_LOCAL_BYTES) throw new WorkspaceCapacityError('本地存档超过4 MiB安全容量预算，本次操作未保存，原数据未删除。请先导出当前存档和未保存操作。');
  return stored;
}
export function decodeStoredWorkspace(raw: string): string {
  if(raw.startsWith('{"schemaVersion":2,')||raw.startsWith('{"format":"tournament-studio-multistage",')){
    if(!raw.includes('"storageFormat"')&&!raw.includes('\\u'))return raw;
  }
  const wrapper: unknown = JSON.parse(raw);
  if (!wrapper || typeof wrapper !== 'object' || !('storageFormat' in wrapper)) return raw;
  const w = wrapper as { storageFormat: string; version: number; logicalBytes: number; nodes: Node[]; root: number };
  const fail = () => { throw new Error('本地去重存档格式无效，已停止写入；请保留原数据。'); };
  if (Object.keys(w).some(key => !['storageFormat', 'version', 'logicalBytes', 'nodes', 'root'].includes(key)) || w.storageFormat !== FORMAT || w.version !== 1 || !Number.isSafeInteger(w.logicalBytes) || w.logicalBytes < 0 || w.logicalBytes > MAX_LOGICAL_BYTES
    || !Array.isArray(w.nodes) || w.nodes.length > 500000 || !Number.isInteger(w.root) || w.root !== w.nodes.length - 1) return fail();
  const values: unknown[] = [], lengths: number[] = [];
  const ref = (id: number) => { if (!Number.isInteger(id) || id < 0 || id >= values.length) fail(); return values[id]; };
  for (const node of w.nodes) {
    if (!Array.isArray(node) || node.length !== 2) return fail();
    let value: unknown, length = 0;
    if (node[0] === 'v') {
      value = node[1]; if (value !== null && !['string', 'number', 'boolean'].includes(typeof value)) return fail();
      if (typeof value === 'number' && !Number.isFinite(value)) return fail();
      length = JSON.stringify(value).length;
    } else if (node[0] === 'a' && Array.isArray(node[1])) {
      value = node[1].map(ref); length = 2 + Math.max(0, node[1].length - 1) + node[1].reduce((n, id) => n + lengths[id]!, 0);
    } else if (node[0] === 'o' && Array.isArray(node[1])) {
      const entries = node[1].map(pair => { if (!Array.isArray(pair) || pair.length !== 2) fail(); const key = ref(pair[0]); if (typeof key !== 'string') fail(); return [key as string, ref(pair[1])] as const; });
      if (new Set(entries.map(([key]) => key)).size !== entries.length) return fail();
      value = Object.fromEntries(entries);
      length = 2 + Math.max(0, entries.length - 1) + node[1].reduce((n, [key, val]) => n + lengths[key]! + 1 + lengths[val]!, 0);
    } else if (node[0] === 'j') {
      value = JSON.stringify(ref(node[1])); length = JSON.stringify(value).length;
    } else return fail();
    if (length > MAX_LOGICAL_BYTES) return fail();
    values.push(value); lengths.push(length);
  }
  const result = JSON.stringify(values[w.root]);
  if (bytes(result) !== w.logicalBytes) return fail();
  return result;
}
