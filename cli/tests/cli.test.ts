import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { tree } from './tree.js';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

// The test runner may pass FORCE_COLOR to child processes, so color variables are cleared unless a test sets them.
function run(args: string[], cwd = process.cwd(), colorEnv: NodeJS.ProcessEnv = {}) {
  const env = { ...process.env, FORCE_COLOR: undefined, NO_COLOR: undefined, ...colorEnv };
  return spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', env });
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
  assert.equal(run(['scan', '--help']).stdout, result.stdout);
});

test('help says what is checked, shows examples and options, explains exit codes, and states that nothing changes', () => {
  const { stdout } = run(['--help']);
  for (const expected of [
    /\n\nChecks AI skills, agent configurations, and instruction files\nfor common problems, such as invalid frontmatter and broken\nreferences\. Prunely only reads files; it never changes them\.\n\n/,
    /\nExamples:\n {2}prunely scan {18}Scan the current directory\n {2}prunely scan \.claude\/skills {3}Scan one folder\n {2}prunely scan CLAUDE\.md {8}Scan one file\n/,
    /\nOptions:\n {2}--help {5}Show this help\n {2}--version {2}Show the version\n/,
    /\n {2}0 {2}No errors; warnings alone do not fail\n {2}1 {2}At least one error\n {2}2 {2}Prunely could not run: /,
  ]) {
    assert.match(stdout, expected);
  }
  assert.ok(stdout.split('\n').every((line) => line.length <= 80));
});

test('--version prints the package version and exits 0', () => {
  const result = run(['--version']);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, `${packageJson.version}\n`);
});

const project = tree({ 'CLAUDE.md': '# Project\n', 'my docs/': '', 'can/': '' });
const usageErrors: [string[], string, string?][] = [
  [['lint'], "unknown command 'lint'"],
  [['scna'], "unknown command 'scna'", 'prunely scan'],
  [['Sacn', 'docs'], "unknown command 'Sacn'", 'prunely scan docs'],
  [['scna', 'a\u001b[2J'], "unknown command 'scna'", 'prunely scan a\\u001b[2J'],
  [['.'], "unknown command '.'", 'prunely scan .'],
  [['CLAUDE.md'], "unknown command 'CLAUDE.md'", 'prunely scan CLAUDE.md'],
  [['my docs'], "unknown command 'my docs'", 'prunely scan "my docs"'],
  [['can'], "unknown command 'can'"],
  [['.', 'extra'], "unknown command '.'"],
  [['--json'], "unknown option '--json'"],
  [['scan', '--json'], "unknown option '--json'"],
  [['scan', '-x', '.'], "unknown option '-x'"],
  [['--help=yes'], "option '--help' does not take a value"],
  [['scan', 'a', 'b'], 'scan takes one path, but got 2'],
];

for (const [args, message, suggestion] of usageErrors) {
  test(`'${args.join(' ')}' is a usage error that exits 2${suggestion ? ` and suggests '${suggestion}'` : ''}`, () => {
    const result = run(args, project);
    assert.equal(result.status, 2);
    assert.equal(
      result.stderr,
      `prunely: ${message}\n${suggestion ? `Did you mean: ${suggestion}\n` : ''}Run 'prunely --help' for usage.\n`,
    );
    assert.equal(result.stdout, '');
  });
}

const rule = '─'.repeat(45);

test('scan defaults to the current directory and reports skipped directories', () => {
  const root = tree({ 'CLAUDE.md': '# Project\n', '.claude/agents/a.md': '', 'node_modules/pkg/CLAUDE.md': '' });
  const result = run(['scan'], root);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, 'Prunely — 2 files scanned\n1 agent · 1 instruction\nSkipped: node_modules/\n\nNo issues found.\nNo files changed.\n');
  assert.equal(result.stderr, '');
});

test('a monorepo scan summarizes repeated skipped folders and keeps its exit code', () => {
  const packages = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`packages/p${i}/node_modules/`, '']));
  const root = tree({ '.git/': '', 'node_modules/': '', ...packages, 'CLAUDE.md': '# Project\n' });
  const clean = run(['scan'], root);
  assert.equal(clean.status, 0);
  assert.equal(clean.stdout, 'Prunely — 1 file scanned\n1 instruction\nSkipped: .git/ and 13 node_modules/ folders\n\nNo issues found.\nNo files changed.\n');

  const failing = tree({ '.git/': '', ...packages, 'CLAUDE.md': '# Project\n', '.claude/agents/a.md': '---\nname: a\n---\nWork.\n' });
  const result = run(['scan'], failing);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /\nSkipped: \.git\/ and 12 node_modules\/ folders\n\n\.claude\/agents\/a\.md:1 {2}error {2}agent\/description\n/);
});

test('scan run inside a project without .git still checks project-relative links', () => {
  const root = tree({ 'CLAUDE.md': '# Project\nSee [setup](docs/setup.md).\n', 'docs/guide.md': '' });
  const result = run(['scan'], root);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /\nCLAUDE\.md:2 {2}warning {2}instructions\/missing-file\n {2}"docs\/setup\.md" does not exist\.\n/);
});

test('scan accepts a single file and shows its path as given', () => {
  const root = tree({ 'pkg/AGENTS.md': '# Rules\n', 'pkg/CLAUDE.md': '' });
  const clean = run(['scan', 'pkg/AGENTS.md'], root);
  assert.equal(clean.status, 0);
  assert.equal(clean.stdout, 'Prunely — 1 file scanned\n1 instruction\n\nNo issues found.\nNo files changed.\n');
  assert.match(run(['scan', 'pkg/CLAUDE.md'], root).stdout, /\npkg\/CLAUDE\.md {2}warning {2}instructions\/empty\n/);
});

test('a subfolder scan shows locations relative to the working directory', () => {
  const root = tree({ 'projects/lab/.claude/agents/reviewer.md': '---\nname: reviewer\ndescription: Reviews code.\ntool: Read\n---\nReview.\n' });
  const result = run(['scan', 'projects/lab'], root);
  assert.match(result.stdout, /\n\nprojects\/lab\/\.claude\/agents\/reviewer\.md:4 {2}warning {2}agent\/unknown-field\n/);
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
      'Prunely — 3 files scanned',
      '2 skills · 1 instruction',
      '',
      '.agents/skills/bad/SKILL.md:1  error  skill/description',
      '  No description; agents use it to decide when to load the skill.',
      '',
      '.agents/skills/bad/SKILL.md:2  warning  skill/name',
      '  Invalid name "Bad". Use only lowercase letters, digits, and hyphens.',
      '  fix: use name: bad',
      '',
      '.agents/skills/bad/SKILL.md:4  warning  skill/missing-file',
      '  "missing.md" does not exist in the skill folder.',
      '',
      rule,
      '1 error, 2 warnings in 1 file',
      'No files changed.',
      '',
    ].join('\n'),
  );
  assert.equal(run(['scan'], root).stdout, result.stdout);
});

test('scan of clean skills says no issues were found and exits 0', () => {
  const result = run(['scan'], tree({ '.claude/skills/good/SKILL.md': goodSkill }));
  assert.equal(result.status, 0);
  assert.equal(result.stdout, 'Prunely — 1 file scanned\n1 skill\n\nNo issues found.\nNo files changed.\n');
});

test('scan checks skills, agents, and instruction files together', () => {
  const root = tree({
    '.git/': '',
    '.claude/skills/good/SKILL.md': goodSkill,
    '.claude/agents/reviewer.md': '---\nname: reviewer\n---\nReview code.\n',
    'CLAUDE.md': '# Project\nSee [setup](docs/setup.md).\n',
    'AGENTS.md': '# Shared rules\n',
  });
  const result = run(['scan'], root);
  assert.equal(result.status, 1);
  assert.equal(
    result.stdout,
    [
      'Prunely — 4 files scanned',
      '1 skill · 1 agent · 2 instructions',
      'Skipped: .git/',
      '',
      '.claude/agents/reviewer.md:1  error  agent/description',
      '  No description; Claude Code skips this agent.',
      '',
      'AGENTS.md  warning  instructions/agents-md-unread',
      '  By default, Claude Code reads "CLAUDE.md" instead of this file.',
      '  fix: add @AGENTS.md to "CLAUDE.md"',
      '',
      'CLAUDE.md:2  warning  instructions/missing-file',
      '  "docs/setup.md" does not exist.',
      '',
      rule,
      '1 error, 2 warnings in 3 files',
      'No files changed.',
      '',
    ].join('\n'),
  );
  assert.equal(run(['scan'], root).stdout, result.stdout);
});

test('piped output is plain; FORCE_COLOR colors it without changing text, exit code, or streams; NO_COLOR wins', () => {
  const root = tree({ '.claude/agents/reviewer.md': '---\nname: reviewer\n---\nReview code.\n', 'CLAUDE.md': '# Project\n' });
  const plain = run(['scan'], root);
  const forced = run(['scan'], root, { FORCE_COLOR: '1' });
  const disabled = run(['scan'], root, { FORCE_COLOR: '1', NO_COLOR: '1' });
  assert.doesNotMatch(plain.stdout, /\u001b/);
  assert.match(forced.stdout, /\u001b\[31merror\u001b\[39m/);
  assert.equal(stripVTControlCharacters(forced.stdout), plain.stdout);
  assert.equal(disabled.stdout, plain.stdout);
  assert.equal(disabled.status, 1);
  for (const result of [plain, forced]) {
    assert.equal(result.status, 1);
    assert.equal(result.stderr, '');
  }

  const usage = run(['scan', '--json'], root, { FORCE_COLOR: '1' });
  assert.equal(usage.status, 2);
  assert.equal(usage.stdout, '');
  assert.doesNotMatch(usage.stderr, /\u001b/);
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
