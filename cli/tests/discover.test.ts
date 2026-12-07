import assert from 'node:assert/strict';
import { symlinkSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { test } from 'node:test';
import { caseVariant, discover, type Discovery } from '../src/discover.js';
import { tree } from './tree.js';

function rel(root: string, path: string): string {
  return relative(root, path).split(sep).join('/');
}

function list(root: string, discovery: Discovery): string[] {
  return discovery.files.map((file) => {
    const tags: string[] = [file.family];
    if ('location' in file) tags.push(file.location);
    if ('nearMiss' in file && file.nearMiss) tags.push('near-miss');
    if ('copilot' in file && file.copilot) tags.push(`copilot-${file.copilot}`);
    return `${tags.join(' ')}  ${rel(root, file.path)}`;
  });
}

test('classifies files at recognized locations and ignores other Markdown', () => {
  const root = tree({
    'CLAUDE.md': '',
    'AGENTS.md': '',
    'README.md': '',
    '.claude/CLAUDE.md': '',
    '.claude/skills/review/SKILL.md': '',
    '.claude/skills/review/reference.md': '',
    '.claude/skills/SKILL.md': '',
    '.claude/skills/review/nested/SKILL.md': '',
    '.agents/skills/lint/SKILL.md': '',
    '.claude/agents/reviewer.md': '',
    'skills/orphan/SKILL.md': '',
    'agents/orphan.md': '',
    'docs/guide.md': '',
  });
  assert.deepEqual(list(root, discover(root)), [
    'skill .agents  .agents/skills/lint/SKILL.md',
    'instructions  .claude/CLAUDE.md',
    'agent .claude  .claude/agents/reviewer.md',
    'skill .claude  .claude/skills/review/SKILL.md',
    'instructions  AGENTS.md',
    'instructions  CLAUDE.md',
  ]);
});

test('finds files in nested directories', () => {
  const root = tree({
    'packages/app/CLAUDE.md': '',
    'packages/app/.claude/agents/team/tester.md': '',
    'packages/app/.claude/skills/deploy/SKILL.md': '',
    'tests/fixtures/AGENTS.md': '',
  });
  assert.deepEqual(list(root, discover(root)), [
    'agent .claude  packages/app/.claude/agents/team/tester.md',
    'skill .claude  packages/app/.claude/skills/deploy/SKILL.md',
    'instructions  packages/app/CLAUDE.md',
    'instructions  tests/fixtures/AGENTS.md',
  ]);
});

test('recognizes GitHub Copilot skills under .github at any depth, and nothing else there', () => {
  const root = tree({
    '.github/skills/review/SKILL.md': '',
    '.github/skills/review/reference.md': '',
    '.github/skills/review/nested/SKILL.md': '',
    '.github/skills/SKILL.md': '',
    '.github/skills/lint/skill.md': '',
    '.github/workflows/SKILL.md': '',
    '.github/ISSUE_TEMPLATE/bug.md': '',
    'packages/app/.github/skills/deploy/SKILL.md': '',
    'github/skills/orphan/SKILL.md': '',
  });
  assert.deepEqual(list(root, discover(root)), [
    'skill .github near-miss  .github/skills/lint/skill.md',
    'skill .github  .github/skills/review/SKILL.md',
    'skill .github  packages/app/.github/skills/deploy/SKILL.md',
  ]);
});

test('recognizes GitHub Copilot agents under .github/agents, and plugin agents only in Agent Plugins roots', () => {
  const schema = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json';
  const root = tree({
    '.github/agents/reviewer.agent.md': '',
    '.github/agents/plain.md': '',
    '.github/agents/team/tester.agent.md': '',
    '.github/agents/notes.txt': '',
    '.github/prompts/review.prompt.md': '',
    '.github/workflows/ci.md': '',
    'packages/app/.github/agents/app.agent.md': '',
    'ap/plugin.json': `{"$schema": "${schema}", "name": "ap"}`,
    'ap/agents/ignored.agent.md': '',
    'ap/com.github.copilot/agents/a.agent.md': '',
    'ap/com.github.copilot/agents/sub/b.agent.md': '',
    'ap/com.github.copilot/agents/plain.md': '',
    'dual/.claude-plugin/plugin.json': '{"name": "dual"}',
    'dual/plugin.json': `{"$schema": "${schema}", "name": "dual"}`,
    'dual/agents/claude.md': '',
    'dual/com.github.copilot/agents/c.agent.md': '',
    'legacy/plugin.json': '{"name": "legacy"}',
    'legacy/com.github.copilot/agents/d.agent.md': '',
    'foreign/plugin.json': '{"$schema": "https://example.com/plugin.schema.json", "name": "foreign"}',
    'foreign/com.github.copilot/agents/e.agent.md': '',
    'claude/.claude-plugin/plugin.json': '{"name": "claude"}',
    'claude/com.github.copilot/agents/f.agent.md': '',
    'docs/com.github.copilot/agents/g.agent.md': '',
  });
  assert.deepEqual(list(root, discover(root)), [
    'agent .github  .github/agents/plain.md',
    'agent .github  .github/agents/reviewer.agent.md',
    'agent .github  .github/agents/team/tester.agent.md',
    'agent copilot-plugin  ap/com.github.copilot/agents/a.agent.md',
    'agent copilot-plugin  ap/com.github.copilot/agents/sub/b.agent.md',
    'agent plugin  dual/agents/claude.md',
    'agent copilot-plugin  dual/com.github.copilot/agents/c.agent.md',
    'agent .github  packages/app/.github/agents/app.agent.md',
  ]);
});

test('Agent Plugins roots are recognized only by the documented 1.0.0 and 1.1.0 plugin schema URLs', () => {
  const base = 'https://agent-plugins.org/schemas';
  const recognized = {
    v100: `${base}/1.0.0/plugin.schema.json`,
    v110: `${base}/1.1.0/plugin.schema.json`,
  };
  const rejected = {
    prefix: `${base}/`,
    mcp: `${base}/1.0.0/mcp.schema.json`,
    next: `${base}/2.0.0/plugin.schema.json`,
    patch: `${base}/1.0.1/plugin.schema.json`,
    http: 'http://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
    host: 'https://agent-plugins.org.example/schemas/1.0.0/plugin.schema.json',
    fragment: `${base}/1.0.0/plugin.schema.json#`,
    spaced: ` ${base}/1.0.0/plugin.schema.json`,
    cased: `${base}/1.0.0/Plugin.schema.json`,
    number: 1,
    list: [`${base}/1.0.0/plugin.schema.json`],
  };
  const files: Record<string, string> = {};
  for (const [name, schema] of Object.entries({ ...recognized, ...rejected })) {
    files[`${name}/plugin.json`] = JSON.stringify({ $schema: schema, name });
    files[`${name}/com.github.copilot/agents/a.agent.md`] = '';
  }
  const root = tree(files);
  assert.deepEqual(
    discover(root).files.map((file) => rel(root, file.path)).sort(),
    Object.keys(recognized).map((name) => `${name}/com.github.copilot/agents/a.agent.md`).sort(),
  );
});

test('a symlinked .github/agents or com.github.copilot folder is reported and never followed', () => {
  const root = tree({
    'elsewhere/x.agent.md': '',
    '.github/': '',
    'ap/plugin.json': '{"$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json", "name": "ap"}',
    'target/agents/y.agent.md': '',
  });
  symlinkSync(join(root, 'elsewhere'), join(root, '.github', 'agents'), 'junction');
  symlinkSync(join(root, 'target'), join(root, 'ap', 'com.github.copilot'), 'junction');
  const discovery = discover(root);
  assert.deepEqual(list(root, discovery), []);
  assert.deepEqual(discovery.symlinks.map((path) => rel(root, path)).sort(), ['.github/agents', 'ap/com.github.copilot']);
});

test('recognizes Copilot instruction files under .github; a misnamed file counts only when it sets applyTo', () => {
  const root = tree({
    '.github/copilot-instructions.md': '',
    '.github/instructions/python.instructions.md': '',
    '.github/instructions/web/react.instructions.md': '',
    '.github/instructions/README.md': '# About these files\n',
    '.github/instructions/notes.md': '---\ndescription: Notes\n---\n',
    '.github/instructions/misnamed.md': '---\napplyTo: "**/*.py"\n---\n',
    '.github/instructions/broken.md': '---\napplyTo: "**/*.py\n---\n',
    '.github/other/copilot-instructions.md': '',
    'docs/copilot-instructions.md': '',
    'docs/instructions/x.instructions.md': '',
    'instructions/y.instructions.md': '',
    'packages/app/.github/Copilot-Instructions.md': '',
    'packages/app/.github/instructions/app.instructions.md': '',
  });
  assert.deepEqual(list(root, discover(root)), [
    'instructions copilot-repository  .github/copilot-instructions.md',
    'instructions near-miss copilot-path  .github/instructions/misnamed.md',
    'instructions copilot-path  .github/instructions/python.instructions.md',
    'instructions copilot-path  .github/instructions/web/react.instructions.md',
    'instructions near-miss copilot-repository  packages/app/.github/Copilot-Instructions.md',
    'instructions copilot-path  packages/app/.github/instructions/app.instructions.md',
  ]);
});

test('a symlinked .github/instructions folder is never followed, and a single Copilot instruction file is recognized', () => {
  const root = tree({
    'elsewhere/x.instructions.md': '',
    '.github/': '',
    'solo/.github/instructions/a.instructions.md': '',
  });
  symlinkSync(join(root, 'elsewhere'), join(root, '.github', 'instructions'), 'junction');
  const discovery = discover(root);
  assert.deepEqual(list(root, discovery), ['instructions copilot-path  solo/.github/instructions/a.instructions.md']);
  assert.deepEqual(discovery.symlinks.map((path) => rel(root, path)), ['.github/instructions']);

  const single = join(root, 'solo/.github/instructions/a.instructions.md');
  assert.deepEqual(list(root, discover(single)), ['instructions copilot-path  solo/.github/instructions/a.instructions.md']);
});

test('recognizes Claude Code, portable, and dual plugin roots; only Claude Code manifests carry agents', () => {
  const root = tree({
    'claude/.claude-plugin/plugin.json': '{"name": "claude"}',
    'claude/skills/one/SKILL.md': '',
    'claude/agents/sub/two.md': '',
    'claude/agents/three.md': '',
    'dual/.claude-plugin/plugin.json': '{"name": "dual"}',
    'dual/plugin.json': '{"name": "dual"}',
    'dual/skills/six/SKILL.md': '',
    'dual/agents/seven.md': '',
    'portable/plugin.json': '﻿{"name": "portable"}',
    'portable/skills/four/SKILL.md': '',
    'portable/agents/five.md': '',
  });
  assert.deepEqual(list(root, discover(root)), [
    'agent plugin  claude/agents/sub/two.md',
    'agent plugin  claude/agents/three.md',
    'skill plugin  claude/skills/one/SKILL.md',
    'agent plugin  dual/agents/seven.md',
    'skill dual-plugin  dual/skills/six/SKILL.md',
    'skill portable-plugin  portable/skills/four/SKILL.md',
  ]);
});

test('does not treat invalid or misplaced manifests as plugin roots', () => {
  const root = tree({
    'broken/plugin.json': '{"name": ',
    'broken/skills/a/SKILL.md': '',
    'nameless/plugin.json': '{"version": "1.0.0"}',
    'nameless/skills/a/SKILL.md': '',
    'blank/plugin.json': '{"name": "  "}',
    'blank/skills/a/SKILL.md': '',
    'array/plugin.json': '["name"]',
    'array/skills/a/SKILL.md': '',
    'folder/.claude-plugin/plugin.json/': '',
    'folder/agents/a.md': '',
    'renamed/.claude-plugin/manifest.json': '{"name": "renamed"}',
    'renamed/agents/a.md': '',
  });
  assert.deepEqual(list(root, discover(root)), []);
});

test('marks near-miss file names', () => {
  const root = tree({
    'claude.md': '',
    'AGENT.md': '',
    'AGENTS.local.md': '',
    'docs/Agents.md': '',
    'docs/agent.md': '',
    'notes.md': '',
    '.claude/skills/a/skill.md': '',
    '.claude/skills/b/Skill.md': '',
  });
  assert.deepEqual(list(root, discover(root)), [
    'skill .claude near-miss  .claude/skills/a/skill.md',
    'skill .claude near-miss  .claude/skills/b/Skill.md',
    'instructions near-miss  AGENT.md',
    'instructions near-miss  AGENTS.local.md',
    'instructions near-miss  claude.md',
    'instructions near-miss  docs/Agents.md',
  ]);
});

test('skips .git and node_modules but scans fixtures, and scans a skipped directory given explicitly', () => {
  const root = tree({
    'CLAUDE.md': '',
    '.git/CLAUDE.md': '',
    'node_modules/pkg/CLAUDE.md': '',
    'cli/node_modules/pkg/AGENTS.md': '',
    'cli/tests/fixtures/CLAUDE.md': '',
  });
  const discovery = discover(root);
  assert.deepEqual(list(root, discovery), ['instructions  CLAUDE.md', 'instructions  cli/tests/fixtures/CLAUDE.md']);
  assert.deepEqual(
    discovery.skipped.map((path) => rel(root, path)),
    ['.git', 'cli/node_modules', 'node_modules'],
  );

  const explicit = join(root, 'node_modules');
  assert.deepEqual(list(explicit, discover(explicit)), ['instructions  pkg/CLAUDE.md']);
});

test('does not follow directory symlinks, including a symlinked scan root', () => {
  const root = tree({ 'real/CLAUDE.md': '' });
  symlinkSync(join(root, 'real'), join(root, 'linked'), 'junction');

  const discovery = discover(root);
  assert.deepEqual(list(root, discovery), ['instructions  real/CLAUDE.md']);
  assert.deepEqual(discovery.symlinks.map((path) => rel(root, path)), ['linked']);

  const linkedRoot = discover(join(root, 'linked'));
  assert.deepEqual(linkedRoot.files, []);
  assert.deepEqual(linkedRoot.symlinks.map((path) => rel(root, path)), ['linked']);
});

test('does not follow file symlinks', (t) => {
  const root = tree({ 'AGENTS.md': '' });
  try {
    symlinkSync(join(root, 'AGENTS.md'), join(root, 'CLAUDE.md'), 'file');
  } catch {
    t.skip('this system does not allow creating file symlinks');
    return;
  }
  const discovery = discover(root);
  assert.deepEqual(list(root, discovery), ['instructions  AGENTS.md']);
  assert.deepEqual(discovery.symlinks.map((path) => rel(root, path)), ['CLAUDE.md']);
});

test('classifies a single file only from its own path, never from a plugin manifest above it', () => {
  const root = tree({
    '.claude/agents/a.md': '',
    '.claude/skills/s/SKILL.md': '',
    'pkg/CLAUDE.md': '',
    'notes.md': '',
    'plugin/.claude-plugin/plugin.json': '{"name": "plugin"}',
    'plugin/agents/b.md': '',
    'plugin/skills/t/SKILL.md': '',
  });
  const single = (path: string) => list(root, discover(join(root, path)));
  assert.deepEqual(single('.claude/agents/a.md'), ['agent .claude  .claude/agents/a.md']);
  assert.deepEqual(single('.claude/skills/s/SKILL.md'), ['skill .claude  .claude/skills/s/SKILL.md']);
  assert.deepEqual(single('pkg/CLAUDE.md'), ['instructions  pkg/CLAUDE.md']);
  assert.deepEqual(single('notes.md'), []);
  assert.deepEqual(single('plugin/agents/b.md'), []);
  assert.deepEqual(single('plugin/skills/t/SKILL.md'), []);
});

test('orders results by name, segment by segment, by character code', () => {
  const root = tree({
    '~/CLAUDE.md': '',
    'a.b/CLAUDE.md': '',
    'a-b/CLAUDE.md': '',
    'a/CLAUDE.md': '',
    '_/CLAUDE.md': '',
    'Z/CLAUDE.md': '',
  });
  const expected = ['Z', '_', 'a', 'a-b', 'a.b', '~'].map((dir) => `instructions  ${dir}/CLAUDE.md`);
  assert.deepEqual(list(root, discover(root)), expected);
  assert.deepEqual(list(root, discover(root)), expected);
});

test('throws for a path that does not exist', () => {
  assert.throws(() => discover(join(tree({}), 'missing')), /^Error: path not found: /);
});

test('a case variant is named only when exactly one exists, so a fix is never a guess', () => {
  const at = (name: string) => join('/work', name);
  const discovery = (...names: string[]): Discovery => ({ root: at(''), files: [], paths: new Set(names.map(at)), skipped: [], symlinks: [] });
  assert.equal(caseVariant(discovery('Guide.md'), at('guide.md')), at('Guide.md'));
  assert.equal(caseVariant(discovery('Guide.md', 'GUIDE.md'), at('guide.md')), undefined);
  assert.equal(caseVariant(discovery('other.md'), at('guide.md')), undefined);

  const several = discovery('Guide.md', 'docs', join('docs', 'Setup.md'), 'GUIDE.md', 'guide.MD');
  assert.equal(caseVariant(several, at('guide.md')), undefined);
  assert.equal(caseVariant(several, at(join('DOCS', 'setup.md'))), at(join('docs', 'Setup.md')));
  assert.equal(caseVariant(several, at('Docs')), at('docs'));
  assert.equal(caseVariant(several, at('docs')), at('docs'));

  const outside: Discovery = { ...discovery('a.md'), skipped: [at('node_modules')], symlinks: [at('Linked.md')] };
  assert.equal(caseVariant(outside, at('linked.md')), undefined);
  assert.equal(caseVariant(outside, at('NODE_MODULES')), undefined);
  assert.equal(caseVariant(outside, at('A.md')), at('a.md'));
});

test('case variants are found in linear time', () => {
  const paths = Array.from({ length: 20_000 }, (_, i) => join('/work', `Dir${i}`, 'File.md'));
  const discovery: Discovery = { root: join('/work'), files: [], paths: new Set(paths), skipped: [], symlinks: [] };
  const start = Date.now();
  const found = paths.filter((path) => caseVariant(discovery, path.toLowerCase()) === path).length;
  assert.equal(found, paths.length);
  assert.equal(caseVariant(discovery, join('/work', 'missing.md')), undefined);
  assert.ok(Date.now() - start < 2000, `took ${Date.now() - start} ms`);
});
