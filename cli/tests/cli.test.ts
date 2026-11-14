import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { tree } from './tree.js';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

function run(args: string[], cwd = process.cwd()) {
  return spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' });
}

test('no arguments prints help and exits 0', () => {
  const result = run([]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^Usage: prunely scan \[path\]\n/);
  assert.equal(result.stderr, '');
});

test('--help prints the same help and exits 0', () => {
  const result = run(['--help']);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, run([]).stdout);
});

test('--version prints the package version and exits 0', () => {
  const result = run(['--version']);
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
    const result = run(args);
    assert.equal(result.status, 2);
    assert.match(result.stderr, message);
    assert.match(result.stderr, /Usage: prunely scan \[path\]\n$/);
    assert.equal(result.stdout, '');
  });
}

test('scan defaults to the current directory and reports skipped directories', () => {
  const root = tree({ 'CLAUDE.md': '# Project\n', '.claude/agents/a.md': '', 'node_modules/pkg/CLAUDE.md': '' });
  const result = run(['scan'], root);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, 'Prunely — scanned 2 files: 1 agent, 1 instruction file\nSkipped: node_modules/\n\nNo issues found. No files changed.\n');
  assert.equal(result.stderr, '');
});

test('scan run inside a project without .git still checks project-relative links', () => {
  const root = tree({ 'CLAUDE.md': '# Project\nSee [setup](docs/setup.md).\n', 'docs/guide.md': '' });
  const result = run(['scan'], root);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /\nCLAUDE\.md:2 +warning +instructions\/missing-file +"docs\/setup\.md" does not exist\n/);
});

test('scan accepts a single file', () => {
  const root = tree({ 'pkg/AGENTS.md': '# Rules\n' });
  const result = run(['scan', 'pkg/AGENTS.md'], root);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, 'Prunely — scanned 1 file: 1 instruction file\n\nNo issues found. No files changed.\n');
});

const goodSkill = '---\nname: good\ndescription: Checks things. Use when asked to check.\n---\n# Good\n';

test('scan reports skill findings deterministically and exits 1 on errors', () => {
  const root = tree({
    '.claude/skills/good/SKILL.md': goodSkill,
    '.agents/skills/bad/SKILL.md': '---\nname: Bad\n---\nSee [ref](missing.md).\n',
    'CLAUDE.md': '# Project\n',
  });
  const result = run(['scan'], root);
  assert.equal(result.status, 1);
  assert.equal(
    result.stdout,
    [
      'Prunely — scanned 3 files: 2 skills, 1 instruction file',
      '',
      '.agents/skills/bad/SKILL.md:1  error    skill/description   No description; agents use it to decide when to load the skill',
      '.agents/skills/bad/SKILL.md:2  warning  skill/name          name "Bad" may use only lowercase letters, digits, and hyphens',
      '  fix: use name: bad',
      '.agents/skills/bad/SKILL.md:4  warning  skill/missing-file  "missing.md" does not exist in the skill folder',
      '',
      '1 error, 2 warnings in 1 file. No files changed.',
      '',
    ].join('\n'),
  );
  assert.equal(run(['scan'], root).stdout, result.stdout);
});

test('scan of clean skills says no issues were found and exits 0', () => {
  const result = run(['scan'], tree({ '.claude/skills/good/SKILL.md': goodSkill }));
  assert.equal(result.status, 0);
  assert.equal(result.stdout, 'Prunely — scanned 1 file: 1 skill\n\nNo issues found. No files changed.\n');
});

test('scan checks skills, agents, and instruction files together', () => {
  const root = tree({
    '.git/': '',
    '.claude/skills/good/SKILL.md': goodSkill,
    '.claude/agents/reviewer.md': '---\nname: reviewer\n---\nReview code.\n',
    'CLAUDE.md': '# Project\nSee [setup](docs/setup.md).\n',
    'AGENTS.md': '# Shared rules\n',
  });
  const row = (location: string, label: string, id: string, message: string) =>
    [location.padEnd(28), label.padEnd(7), id.padEnd(29), message].join('  ');
  const result = run(['scan'], root);
  assert.equal(result.status, 1);
  assert.equal(
    result.stdout,
    [
      'Prunely — scanned 4 files: 1 skill, 1 agent, 2 instruction files',
      'Skipped: .git/',
      '',
      row('.claude/agents/reviewer.md:1', 'error', 'agent/description', 'No description; Claude Code skips this agent'),
      row('AGENTS.md', 'warning', 'instructions/agents-md-unread', 'By default, Claude Code reads "CLAUDE.md" instead of this file'),
      '  fix: add @AGENTS.md to "CLAUDE.md"',
      row('CLAUDE.md:2', 'warning', 'instructions/missing-file', '"docs/setup.md" does not exist'),
      '',
      '1 error, 2 warnings in 3 files. No files changed.',
      '',
    ].join('\n'),
  );
  assert.equal(run(['scan'], root).stdout, result.stdout);
});

test('scan with nothing to scan lists the recognized locations and exits 0', () => {
  const root = tree({ 'docs/guide.md': '' });
  const result = run(['scan', 'docs'], root);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^Prunely — nothing to scan in docs\nPrunely looks for:\n/);
  assert.match(result.stdout, /CLAUDE\.md, \.claude\/CLAUDE\.md, and AGENTS\.md in any directory\n\nNo files changed\.\n$/);
});

test('scan of a missing path exits 2 without usage', () => {
  const result = run(['scan', 'missing'], tree({}));
  assert.equal(result.status, 2);
  assert.equal(result.stderr, 'prunely: path not found: missing\n');
  assert.equal(result.stdout, '');
});
