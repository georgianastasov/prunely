import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

function run(...args: string[]) {
  return spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
}

test('no arguments prints help and exits 0', () => {
  const result = run();
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^Usage: prunely scan \[path\]\n/);
  assert.equal(result.stderr, '');
});

test('--help prints the same help and exits 0', () => {
  const result = run('--help');
  assert.equal(result.status, 0);
  assert.equal(result.stdout, run().stdout);
});

test('--version prints the package version and exits 0', () => {
  const result = run('--version');
  assert.equal(result.status, 0);
  assert.equal(result.stdout, `${packageJson.version}\n`);
});

const usageErrors: [string[], RegExp][] = [
  [['lint'], /^prunely: unknown command 'lint'\n/],
  [['--fix'], /^prunely: Unknown option '--fix'/],
  [['scan', 'a', 'b'], /^prunely: scan takes at most one path\n/],
];

for (const [args, message] of usageErrors) {
  test(`'${args.join(' ')}' is a usage error that exits 2`, () => {
    const result = run(...args);
    assert.equal(result.status, 2);
    assert.match(result.stderr, message);
    assert.match(result.stderr, /Usage: prunely scan \[path\]\n$/);
    assert.equal(result.stdout, '');
  });
}
