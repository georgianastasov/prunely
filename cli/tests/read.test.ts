import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { FileTooLargeError, maxFileBytes, readText } from '../src/read.js';
import { tree } from './tree.js';

test('the scanner safety limit is 4 MiB', () => {
  assert.equal(maxFileBytes, 4 * 1024 * 1024);
});

test('readText returns UTF-8 text, keeps a BOM, and reads an empty file', () => {
  const root = tree({ 'empty.md': '', 'text.md': '﻿é✓\r\n' });
  assert.equal(readText(join(root, 'empty.md')), '');
  assert.equal(readText(join(root, 'text.md')), '﻿é✓\r\n');
});

test('readText joins a file that needs several reads', () => {
  const content = Array.from({ length: 20_000 }, (_, i) => `line ${i}\n`).join('');
  assert.ok(content.length > 128 * 1024);
  assert.equal(readText(join(tree({ 'long.md': content }), 'long.md')), content);
});

test('readText reads a file of exactly the limit and rejects one byte more', () => {
  const root = tree({ 'exact.md': 'x'.repeat(100), 'over.md': 'x'.repeat(101), 'bytes.md': 'é'.repeat(51) });
  assert.equal(readText(join(root, 'exact.md'), 100).length, 100);
  for (const name of ['over.md', 'bytes.md']) {
    const path = join(root, name);
    assert.throws(() => readText(path, 100), (error) => error instanceof FileTooLargeError && error.path === path, name);
  }
});

test('readText stops reading a file whose reported size is below the limit', { skip: !existsSync('/dev/zero') && 'this system has no /dev/zero' }, () => {
  assert.throws(() => readText('/dev/zero', 100), FileTooLargeError);
});

test('readText leaves system errors, with their path and code, untouched', () => {
  const path = join(tree({}), 'missing.md');
  assert.throws(() => readText(path), (error) => error instanceof Error && 'code' in error && error.code === 'ENOENT' && 'path' in error && error.path === path);
});
