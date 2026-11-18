import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closest } from '../src/finding.js';

test('closest suggests one candidate only for a small, unambiguous typo', () => {
  const fields = ['name', 'tools', 'model', 'disallowedTools', 'description'];
  assert.equal(closest('tool', fields), 'tools');
  assert.equal(closest('mdoel', fields), 'model');
  assert.equal(closest('disallowed_tools', fields), 'disallowedTools');
  assert.equal(closest('Descripton', fields), 'description');
  assert.equal(closest('version', fields), undefined);
  assert.equal(closest('x', fields), undefined);
  assert.equal(closest('cat', ['bat', 'hat']), undefined);
  assert.equal(closest('a'.repeat(20000), fields), undefined);
});

type Case = [key: string, candidates: string[], expected: string | undefined];

function expectAll(cases: Case[]): void {
  for (const [key, candidates, expected] of cases) {
    assert.equal(closest(key, candidates), expected, `${JSON.stringify(key)} against ${candidates.join(', ')}`);
  }
}

test('closest allows no edits for keys under three characters', () => {
  expectAll([
    ['ab', ['ab'], 'ab'],
    ['ab', ['ax'], undefined],
    ['ab', ['abc'], undefined],
    ['ab', ['b'], undefined],
    ['AB', ['ab'], 'ab'],
    ['a-b', ['ab'], 'ab'],
    ['a--b', ['abc'], undefined],
  ]);
});

test('closest allows one edit for keys of three to five characters, and not two', () => {
  expectAll([
    ['nam', ['name'], 'name'],
    ['nxm', ['name'], undefined],
    ['nxme', ['name'], 'name'],
    ['nxmx', ['name'], undefined],
    ['namee', ['name'], 'name'],
    ['nxmxe', ['name'], undefined],
    ['targe', ['target'], 'target'],
    ['tarxt', ['target'], undefined],
  ]);
});

test('closest allows two edits for keys of six or more characters, and never three', () => {
  expectAll([
    ['tarxxt', ['target'], 'target'],
    ['taxxxt', ['target'], undefined],
    ['descrpton', ['description'], 'description'],
    ['dexcrxption', ['description'], 'description'],
    ['dexcrxptxon', ['description'], undefined],
    ['dxsallowxdTools', ['disallowedTools'], 'disallowedTools'],
    ['dxsallowxdTxols', ['disallowedTools'], undefined],
  ]);
});

test('closest ignores case, hyphens, underscores, and spaces, and returns the candidate as written', () => {
  expectAll([
    ['MODEL', ['model'], 'model'],
    ['user_invocable', ['user-invocable'], 'user-invocable'],
    ['disallowed tools', ['disallowedTools'], 'disallowedTools'],
    ['Apply-To', ['applyTo'], 'applyTo'],
    ['apply\tto', ['applyTo'], 'applyTo'],
    ['mcpservers', ['mcp-servers'], 'mcp-servers'],
    ['Tool', ['tools'], 'tools'],
  ]);
});

test('closest counts a swap of two neighboring characters as one edit', () => {
  expectAll([
    ['nmae', ['name'], 'name'],
    ['toosl', ['tools'], 'tools'],
    ['eamn', ['name'], undefined],
    ['tragte', ['target'], 'target'],
  ]);
});

test('closest returns nothing when two candidates are equally close, whatever their order', () => {
  expectAll([
    ['cat', ['bat', 'hat'], undefined],
    ['cat', ['hat', 'bat'], undefined],
    ['tool', ['tools', 'tooly'], undefined],
    ['model', ['model', 'Model'], undefined],
    ['modelpolicy', ['model-policy', 'model_policy'], undefined],
  ]);
});

test('closest prefers a strictly closer candidate wherever it appears, and ignores candidates that are too far', () => {
  expectAll([
    ['model', ['model', 'models'], 'model'],
    ['model', ['models', 'model'], 'model'],
    ['tool', ['tooly', 'toolz', 'tool'], 'tool'],
    ['tool', ['tools', 'toast'], 'tools'],
  ]);
  assert.equal(closest('tool', new Set(['tools'])), 'tools');
});
