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
