/**
 * V0.9 multi-tab presence protocol.
 *
 * Every V0.9 page holds a shared Web Lock for its lifetime. A migration releases
 * its own shared lock and requests the same lock exclusively with ifAvailable.
 * Any other live V0.9 page (including a suspended/background tab) keeps its
 * shared lock, so the exclusive request fails. localStorage leases and
 * BroadcastChannel replies are never used as proof of exclusivity.
 */

const LOCK_NAME = 'tournament-studio-pages';

interface LockLike { name: string; mode: 'shared' | 'exclusive' }
interface LockManagerLike {
  request(name: string, options: { mode: 'shared' | 'exclusive'; ifAvailable?: boolean }, callback: (lock: LockLike | null) => Promise<unknown> | unknown): Promise<unknown>;
}

function manager(): LockManagerLike | null {
  const locks = (navigator as Navigator & { locks?: LockManagerLike }).locks;
  return locks ?? null;
}

export function pageLockSupported(): boolean {
  return manager() !== null;
}

let sharedHeld = false;
let sharedRelease: (() => void) | null = null;
let sharedPromise: Promise<unknown> | null = null;

export function acquirePagePresence(): void {
  if (sharedHeld || !manager()) return;
  const locks = manager()!;
  sharedHeld = true;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  sharedRelease = () => {
    sharedHeld = false;
    sharedRelease = null;
    release();
  };
  sharedPromise = locks.request(LOCK_NAME, { mode: 'shared' }, async () => { await held; })
    .catch(() => { sharedHeld = false; sharedRelease = null; sharedPromise = null; });
}

export async function releasePagePresence(): Promise<void> {
  const release = sharedRelease;
  if (release) release();
  if (sharedPromise) {
    try { await sharedPromise; } catch { /* page can still run read-only */ }
  }
  sharedPromise = null;
}

// Acquire once when the app bundle imports this module. React StrictMode's
// mount/unmount cycle must not create a second, untracked shared lock.
if (typeof window !== 'undefined' && typeof navigator !== 'undefined') acquirePagePresence();

export async function withExclusiveMigrationLock<T>(run: () => Promise<T>): Promise<T> {
  const locks = manager();
  if (!locks) throw new Error('当前浏览器不支持 Web Locks，无法确认独占迁移权；请更换支持该 API 的浏览器。');
  await releasePagePresence();
  try {
    return await locks.request(LOCK_NAME, { mode: 'exclusive', ifAvailable: true }, async lock => {
      if (!lock) throw new Error('仍有其他 V0.9 页面持有共享锁，迁移已中止；请关闭其他标签页后重试。');
      return run();
    }) as T;
  } finally {
    acquirePagePresence();
  }
}
