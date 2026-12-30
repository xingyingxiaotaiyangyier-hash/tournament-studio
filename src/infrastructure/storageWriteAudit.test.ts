import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = join(process.cwd(), 'src');
function files(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

describe('formal storage write audit', () => {
  it('allows formal setItem/removeItem only in the storage gate; sessionStorage UI preferences are exempt', () => {
    const offenders: string[] = [];
    for (const path of files(root).filter(path => !path.endsWith('.test.ts') && !path.endsWith('.test.tsx'))) {
      const rel = relative(process.cwd(), path).replaceAll('\\', '/');
      const lines = readFileSync(path, 'utf8').split(/\r?\n/);
      lines.forEach((line, index) => {
        if (!/\.(setItem|removeItem)\(/.test(line)) return;
        if (rel === 'src/infrastructure/storageGate.ts') return;
        if (rel === 'src/app/App.tsx' && /sessionStorage\.(setItem|removeItem)\(/.test(line)) return;
        offenders.push(`${rel}:${index + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});
