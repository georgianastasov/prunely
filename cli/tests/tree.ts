import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after } from 'node:test';

const base = realpathSync(mkdtempSync(join(tmpdir(), 'prunely-')));
after(() => rmSync(base, { recursive: true, force: true }));
let count = 0;

export function tree(files: Record<string, string>): string {
  const root = join(base, String(count++));
  mkdirSync(root);
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path);
    if (path.endsWith('/')) {
      mkdirSync(target, { recursive: true });
    } else {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
  }
  return root;
}
