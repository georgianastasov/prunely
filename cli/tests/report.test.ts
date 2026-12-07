import assert from 'node:assert/strict';
import { join, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { stripVTControlCharacters } from 'node:util';
import type { DiscoveredFile, Discovery } from '../src/discover.js';
import type { Finding, Label } from '../src/finding.js';
import { colorEnabled, display, exitCode, formatReport } from '../src/report.js';

const cwd = resolve('/work');
const at = (...segments: string[]) => join(cwd, ...segments);
const rule = '─'.repeat(45);

function discovery(files: string[], extra: Partial<Discovery> = {}): Discovery {
  return {
    root: cwd,
    files: files.map((path): DiscoveredFile => ({ family: 'instructions', path: at(path), nearMiss: false })),
    paths: new Set(),
    skipped: [],
    symlinks: [],
    ...extra,
  };
}

function finding(path: string, label: Label, id: string, message: string, line?: number): Finding {
  return { path: at(path), line, label, id, message };
}

test('lists errors first, then warnings, each sorted by path, line, ID, and message, one block per finding', () => {
  const findings = [
    finding('b/CLAUDE.md', 'warning', 'instructions/length', 'Too long', 3),
    finding('b/CLAUDE.md', 'error', 'instructions/file-size', 'Over 4 MiB', 1),
    finding('CLAUDE.md', 'error', 'instructions/file-size', 'Over 4 MiB', 42),
    finding('CLAUDE.md', 'warning', 'instructions/import', 'B import', 7),
    finding('CLAUDE.md', 'warning', 'instructions/import', 'A import.', 7),
    finding('CLAUDE.md', 'warning', 'instructions/empty', 'Empty'),
  ];
  const expected = [
    'Prunely — 3 files scanned',
    '3 instructions',
    '',
    'CLAUDE.md:42  error  instructions/file-size',
    '  Over 4 MiB.',
    '',
    'b/CLAUDE.md:1  error  instructions/file-size',
    '  Over 4 MiB.',
    '',
    'CLAUDE.md  warning  instructions/empty',
    '  Empty.',
    '',
    'CLAUDE.md:7  warning  instructions/import',
    '  A import.',
    '',
    'CLAUDE.md:7  warning  instructions/import',
    '  B import.',
    '',
    'b/CLAUDE.md:3  warning  instructions/length',
    '  Too long.',
    '',
    rule,
    '2 errors, 4 warnings in 2 files',
    'No files changed.',
    '',
  ].join('\n');
  const scanned = discovery(['CLAUDE.md', 'b/CLAUDE.md', 'c/CLAUDE.md']);
  assert.equal(formatReport(scanned, cwd, findings), expected);
  assert.equal(formatReport(scanned, cwd, [...findings].reverse()), expected);
  assert.equal(exitCode(findings), 1);
});

test('keeps each fix line under its own finding, including after errors move ahead of warnings', () => {
  const findings = [
    { ...finding('a/CLAUDE.md', 'warning', 'instructions/import', 'Missing import', 2), fix: 'add @a.md' },
    { ...finding('b/CLAUDE.md', 'error', 'instructions/file-size', 'Over 4 MiB', 1), fix: 'split the file' },
    finding('b/CLAUDE.md', 'warning', 'instructions/length', 'Too long', 9),
  ];
  assert.equal(
    formatReport(discovery(['a/CLAUDE.md', 'b/CLAUDE.md']), cwd, findings),
    [
      'Prunely — 2 files scanned',
      '2 instructions',
      '',
      'b/CLAUDE.md:1  error  instructions/file-size',
      '  Over 4 MiB.',
      '  fix: split the file',
      '',
      'a/CLAUDE.md:2  warning  instructions/import',
      '  Missing import.',
      '  fix: add @a.md',
      '',
      'b/CLAUDE.md:9  warning  instructions/length',
      '  Too long.',
      '',
      rule,
      '1 error, 2 warnings in 2 files',
      'No files changed.',
      '',
    ].join('\n'),
  );
});

test('long messages and fixes wrap at 80 columns on word boundaries; the location line stays whole', () => {
  const longPath = `${'deep/'.repeat(20)}CLAUDE.md`;
  const message = `${'word '.repeat(30)}end`;
  const fix = `use one of ${'option, '.repeat(12)}last`;
  const lines = formatReport(discovery([longPath]), cwd, [{ ...finding(longPath, 'warning', 'x/y', message, 1), fix }]).split('\n');
  assert.equal(lines[3], `${longPath}:1  warning  x/y`);
  const body = lines.slice(4, lines.indexOf('', 4));
  assert.deepEqual(body, [
    `  ${'word '.repeat(15).trimEnd()}`,
    `  ${'word '.repeat(15).trimEnd()}`,
    '  end.',
    `  fix: use one of ${'option, '.repeat(7).trimEnd()}`,
    `       ${'option, '.repeat(5)}last`,
  ]);
  assert.ok(body.every((line) => line.length <= 80));
  assert.equal(body.join(' ').replace(/\s+/g, ' ').includes(message), true);
});

test('summaries leave out zero counts, read naturally in the singular, and warnings alone exit 0', () => {
  const warnings = [
    finding('CLAUDE.md', 'warning', 'instructions/length', 'Too long', 1),
    finding('CLAUDE.md', 'warning', 'instructions/import', 'Missing', 2),
  ];
  const ending = (findings: Finding[]) => formatReport(discovery(['CLAUDE.md']), cwd, findings).split('\n').slice(-4, -1);
  assert.deepEqual(ending(warnings), [rule, '2 warnings in 1 file', 'No files changed.']);
  assert.deepEqual(ending(warnings.slice(0, 1)), [rule, '1 warning in 1 file', 'No files changed.']);
  assert.equal(exitCode(warnings), 0);

  const error = [finding('CLAUDE.md', 'error', 'instructions/file-size', 'Over 4 MiB')];
  assert.deepEqual(ending(error), [rule, '1 error in 1 file', 'No files changed.']);
  assert.equal(exitCode(error), 1);
});

test('the header counts the discovered files by family and leaves out empty families', () => {
  const files: DiscoveredFile[] = [
    { family: 'skill', path: at('.claude', 'skills', 'a', 'SKILL.md'), location: '.claude', nearMiss: false },
    { family: 'skill', path: at('.agents', 'skills', 'b', 'skill.md'), location: '.agents', nearMiss: true },
    { family: 'agent', path: at('.claude', 'agents', 'a.md'), location: '.claude' },
    { family: 'instructions', path: at('CLAUDE.md'), nearMiss: false },
  ];
  const header = (scanned: DiscoveredFile[]) => formatReport({ ...discovery([]), files: scanned }, cwd, []).split('\n').slice(0, 2);
  assert.deepEqual(header(files), ['Prunely — 4 files scanned', '2 skills · 1 agent · 1 instruction']);
  assert.deepEqual(header(files.slice(2, 3)), ['Prunely — 1 file scanned', '1 agent']);
  assert.deepEqual(header(files.slice(0, 2)), ['Prunely — 2 files scanned', '2 skills']);
});

test('colors are used on a terminal unless NO_COLOR is set; FORCE_COLOR forces them elsewhere; TERM=dumb turns them off', () => {
  assert.equal(colorEnabled(true, {}), true);
  assert.equal(colorEnabled(false, {}), false);
  assert.equal(colorEnabled(false, { CI: 'true' }), false);
  assert.equal(colorEnabled(true, { NO_COLOR: '1' }), false);
  assert.equal(colorEnabled(true, { NO_COLOR: '' }), true);
  assert.equal(colorEnabled(true, { TERM: 'dumb' }), false);
  assert.equal(colorEnabled(false, { FORCE_COLOR: '1' }), true);
  assert.equal(colorEnabled(false, { FORCE_COLOR: '' }), true);
  assert.equal(colorEnabled(true, { FORCE_COLOR: '0' }), false);
  assert.equal(colorEnabled(true, { FORCE_COLOR: 'false' }), false);
  assert.equal(colorEnabled(false, { FORCE_COLOR: '1', NO_COLOR: '1' }), false);
});

test('colored output styles only labels, fix:, counts, the clean result, and the header name, and keeps the plain text', () => {
  const findings = [
    { ...finding('CLAUDE.md', 'warning', 'instructions/import', 'Missing import', 2), fix: 'add @a.md' },
    finding('b/CLAUDE.md', 'error', 'instructions/file-size', `Over 4 MiB ${'x '.repeat(40)}end`, 1),
  ];
  const scanned = discovery(['CLAUDE.md', 'b/CLAUDE.md']);
  const plain = formatReport(scanned, cwd, findings);
  const colored = formatReport(scanned, cwd, findings, true);
  assert.doesNotMatch(plain, /\u001b/);
  assert.equal(stripVTControlCharacters(colored), plain);
  const lines = colored.split('\n');
  assert.equal(lines[0], '\u001b[1mPrunely\u001b[22m — 2 files scanned');
  assert.equal(lines[3], 'b/CLAUDE.md:1  \u001b[31merror\u001b[39m  instructions/file-size');
  assert.ok(lines.includes('CLAUDE.md:2  \u001b[33mwarning\u001b[39m  instructions/import'));
  assert.ok(lines.includes('  \u001b[36mfix:\u001b[39m add @a.md'));
  assert.equal(lines.at(-3), '\u001b[31m1 error\u001b[39m, \u001b[33m1 warning\u001b[39m in 2 files');

  const clean = formatReport(discovery(['CLAUDE.md']), cwd, [], true);
  assert.equal(clean, '\u001b[1mPrunely\u001b[22m — 1 file scanned\n1 instruction\n\n\u001b[32mNo issues found.\u001b[39m\nNo files changed.\n');
  const empty = formatReport(discovery([]), cwd, [], true);
  assert.equal(stripVTControlCharacters(empty), formatReport(discovery([]), cwd, []));
});

test('a clean scan is minimal and exits 0', () => {
  assert.equal(
    formatReport(discovery(['CLAUDE.md']), cwd, []),
    'Prunely — 1 file scanned\n1 instruction\n\nNo issues found.\nNo files changed.\n',
  );
  assert.equal(exitCode([]), 0);
});

test('an empty scan lists skipped entries and recognized locations', () => {
  const output = formatReport(
    discovery([], { root: at('docs'), skipped: [at('docs', 'node_modules')], symlinks: [at('docs', 'link')] }),
    cwd,
    [],
  );
  assert.match(output, /^Prunely — nothing to scan in docs\nSkipped: docs\/node_modules\/\nSymlinks not followed: docs\/link\nPrunely looks for:\n/);
  assert.match(output, /\n\nNo files changed\.\n$/);
  assert.doesNotMatch(output, /─/);
  assert.match(formatReport(discovery([]), cwd, []), /^Prunely — nothing to scan in \.\n/);
});

test('skipped folders are listed by path when their name occurs once and counted when it repeats', () => {
  const line = (...skipped: string[][]) =>
    formatReport(discovery(['CLAUDE.md'], { skipped: skipped.map((segments) => at(...segments)) }), cwd, []).split('\n')[2];
  const packages = (n: number) => Array.from({ length: n }, (_, i) => ['packages', `p${i}`, 'node_modules']);

  assert.equal(line(), '');
  assert.equal(line(['node_modules']), 'Skipped: node_modules/');
  assert.equal(line(['packages', 'app', '.git']), 'Skipped: packages/app/.git/');
  assert.equal(line(['node_modules'], ...packages(2)), 'Skipped: 3 node_modules/ folders');
  assert.equal(line(['.git'], ['node_modules'], ...packages(3)), 'Skipped: .git/ and 4 node_modules/ folders');
  assert.equal(line(...packages(1), ['vendor', 'lib', '.git']), 'Skipped: vendor/lib/.git/ and packages/p0/node_modules/');
  assert.equal(line(['.git'], ['vendor', 'lib', '.git'], ['node_modules']), 'Skipped: 2 .git/ folders and node_modules/');
  assert.equal(line(['.git'], ...packages(500)), 'Skipped: .git/ and 500 node_modules/ folders');
  assert.equal(line(['a\u001b[2Jb', 'node_modules']), 'Skipped: a\\u001b[2Jb/node_modules/');
});

test('an unknown project root adds one plain header line and changes no counts', () => {
  const findings = [finding('CLAUDE.md', 'warning', 'x/y', 'Bad', 1)];
  const lines = formatReport(discovery(['CLAUDE.md'], { skipped: [at('node_modules')] }), cwd, findings, true, true).split('\n');
  assert.deepEqual(lines.slice(2, 5), ['Skipped: node_modules/', 'Project root unknown: project-root links and AGENTS.md loading not verified.', '']);
  assert.equal(stripVTControlCharacters(lines.at(-3) ?? ''), '1 warning in 1 file');
  assert.doesNotMatch(formatReport(discovery(['CLAUDE.md']), cwd, findings), /Project root/);
});

test('locations are relative to the working directory, so terminals and editors can open them', () => {
  const location = (root: string, file: string) =>
    formatReport(discovery([file], { root: at(root) }), cwd, [finding(file, 'warning', 'x/y', 'Bad', 3)]).split('\n')[3];
  assert.equal(location('', join('.claude', 'agents', 'a.md')), '.claude/agents/a.md:3  warning  x/y');
  assert.equal(location(join('packages', 'app'), join('packages', 'app', 'CLAUDE.md')), 'packages/app/CLAUDE.md:3  warning  x/y');
  assert.equal(location(join('pkg', 'AGENTS.md'), join('pkg', 'AGENTS.md')), 'pkg/AGENTS.md:3  warning  x/y');

  const skipped = formatReport(discovery([join('packages', 'app', 'CLAUDE.md')], { root: at('packages', 'app'), skipped: [at('packages', 'app', '.git')] }), cwd, []);
  assert.match(skipped, /\nSkipped: packages\/app\/\.git\/\n/);
});

test('locations outside the working directory are shown as absolute paths, never as misleading short ones', (t) => {
  const outside = resolve(cwd, '..', 'other', 'CLAUDE.md');
  assert.equal(display(outside, cwd), outside.split(sep).join('/'));
  assert.equal(display(resolve(cwd, '..'), cwd), resolve(cwd, '..').split(sep).join('/'));
  assert.equal(display(at('..dots', 'CLAUDE.md'), cwd), '..dots/CLAUDE.md');
  assert.equal(display(cwd, cwd), '.');
  if (process.platform !== 'win32') return t.skip('drive letters exist only on Windows');
  assert.equal(display('Z:\\repo\\CLAUDE.md', 'C:\\work'), 'Z:/repo/CLAUDE.md');
});

test('escapes control and bidirectional characters in paths and messages', () => {
  const output = formatReport(
    discovery(['CLAUDE.md'], { symlinks: [at('link\u0007')] }),
    cwd,
    [{ ...finding(join('a\u001b[2Jb', 'CLAUDE.md'), 'error', 'instructions/empty', 'bad\nline‮', 1), fix: 'x\u001by' }],
  );
  assert.ok(output.includes('Symlinks not followed: link\\u0007\n'));
  assert.ok(output.includes('a\\u001b[2Jb/CLAUDE.md:1  error  instructions/empty\n  bad\\u000aline\\u202e.\n  fix: x\\u001by\n'));
  assert.doesNotMatch(output, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f‪-‮⁦-⁩]/);
});

test('escapes invisible and line-separator characters everywhere, and leaves other Unicode as written', () => {
  for (const char of ['\u200f', '\u061c', '\u200b', '\u2028', '\u2029']) {
    const escaped = `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`;
    const output = formatReport(
      discovery(['CLAUDE.md'], { symlinks: [at(`link${char}`)], skipped: [at(`skip${char}`, 'node_modules')] }),
      cwd,
      [{ ...finding(join(`dir${char}`, 'CLAUDE.md'), 'warning', 'agent/unknown-field', `Unknown field "k${char}k"`, 4), fix: `did you mean "t${char}"?` }],
    );
    assert.ok(output.includes(`Skipped: skip${escaped}/node_modules/\nSymlinks not followed: link${escaped}\n`), escaped);
    assert.ok(output.includes(`dir${escaped}/CLAUDE.md:4  warning  agent/unknown-field\n  Unknown field "k${escaped}k".\n  fix: did you mean "t${escaped}"?\n`), escaped);
    assert.ok(!output.includes(char), escaped);
  }

  const legitimate = 'Café 日本語 العربية שלום 🙂 👍🏽 cafe\u0301 “quoted” → ─';
  const tagged = formatReport(discovery(['CLAUDE.md']), cwd, [finding('CLAUDE.md', 'warning', 'x/y', `${legitimate} tag\u{E0041}`)]);
  assert.ok(tagged.includes(`\n  ${legitimate} tag\\udb40\\udc41.\n`));
});
