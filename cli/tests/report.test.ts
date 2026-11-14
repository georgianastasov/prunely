import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import type { DiscoveredFile, Discovery } from '../src/discover.js';
import type { Finding, Label } from '../src/finding.js';
import { exitCode, formatReport } from '../src/report.js';

const cwd = resolve('/work');
const at = (...segments: string[]) => join(cwd, ...segments);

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

test('lists errors first, then warnings, each sorted by path, line, ID, and message, and counts affected files', () => {
  const findings = [
    finding('b/CLAUDE.md', 'warning', 'instructions/length', 'Too long', 3),
    finding('b/CLAUDE.md', 'error', 'instructions/file-size', 'Over 4 MiB', 1),
    finding('CLAUDE.md', 'error', 'instructions/file-size', 'Over 4 MiB', 42),
    finding('CLAUDE.md', 'warning', 'instructions/import', 'B import', 7),
    finding('CLAUDE.md', 'warning', 'instructions/import', 'A import', 7),
    finding('CLAUDE.md', 'warning', 'instructions/empty', 'Empty'),
  ];
  const expected = [
    'Prunely — scanned 3 files: 3 instruction files',
    '',
    'CLAUDE.md:42   error    instructions/file-size  Over 4 MiB',
    'b/CLAUDE.md:1  error    instructions/file-size  Over 4 MiB',
    'CLAUDE.md      warning  instructions/empty      Empty',
    'CLAUDE.md:7    warning  instructions/import     A import',
    'CLAUDE.md:7    warning  instructions/import     B import',
    'b/CLAUDE.md:3  warning  instructions/length     Too long',
    '',
    '2 errors, 4 warnings in 2 files. No files changed.',
    '',
  ].join('\n');
  const scanned = discovery(['CLAUDE.md', 'b/CLAUDE.md', 'c/CLAUDE.md']);
  assert.equal(formatReport(scanned, cwd, findings), expected);
  assert.equal(formatReport(scanned, cwd, [...findings].reverse()), expected);
  assert.equal(exitCode(findings), 1);
});

test('keeps each fix line under its own finding when errors move ahead of warnings', () => {
  const findings = [
    { ...finding('a/CLAUDE.md', 'warning', 'instructions/import', 'Missing import', 2), fix: 'add @a\u001bb.md' },
    { ...finding('b/CLAUDE.md', 'error', 'instructions/file-size', 'Over 4 MiB', 1), fix: 'split the file' },
    finding('b/CLAUDE.md', 'warning', 'instructions/length', 'Too long', 9),
  ];
  assert.equal(
    formatReport(discovery(['a/CLAUDE.md', 'b/CLAUDE.md']), cwd, findings),
    [
      'Prunely — scanned 2 files: 2 instruction files',
      '',
      'b/CLAUDE.md:1  error    instructions/file-size  Over 4 MiB',
      '  fix: split the file',
      'a/CLAUDE.md:2  warning  instructions/import     Missing import',
      '  fix: add @a\\u001bb.md',
      'b/CLAUDE.md:9  warning  instructions/length     Too long',
      '',
      '1 error, 2 warnings in 2 files. No files changed.',
      '',
    ].join('\n'),
  );
});

test('summaries leave out zero counts, read naturally in the singular, and warnings alone exit 0', () => {
  const warnings = [
    finding('CLAUDE.md', 'warning', 'instructions/length', 'Too long', 1),
    finding('CLAUDE.md', 'warning', 'instructions/import', 'Missing', 2),
  ];
  assert.match(formatReport(discovery(['CLAUDE.md']), cwd, warnings), /\n\n2 warnings in 1 file\. No files changed\.\n$/);
  assert.match(formatReport(discovery(['CLAUDE.md']), cwd, warnings.slice(0, 1)), /\n\n1 warning in 1 file\. No files changed\.\n$/);
  assert.equal(exitCode(warnings), 0);

  const error = [finding('CLAUDE.md', 'error', 'instructions/file-size', 'Over 4 MiB')];
  assert.match(formatReport(discovery(['CLAUDE.md']), cwd, error), /\n\n1 error in 1 file\. No files changed\.\n$/);
  assert.equal(exitCode(error), 1);
});

test('the header counts the discovered files by family and leaves out empty families', () => {
  const files: DiscoveredFile[] = [
    { family: 'skill', path: at('.claude', 'skills', 'a', 'SKILL.md'), location: '.claude', nearMiss: false },
    { family: 'skill', path: at('.agents', 'skills', 'b', 'skill.md'), location: '.agents', nearMiss: true },
    { family: 'agent', path: at('.claude', 'agents', 'a.md'), location: '.claude' },
    { family: 'instructions', path: at('CLAUDE.md'), nearMiss: false },
  ];
  const header = (scanned: DiscoveredFile[]) => formatReport({ ...discovery([]), files: scanned }, cwd, []).split('\n')[0];
  assert.equal(header(files), 'Prunely — scanned 4 files: 2 skills, 1 agent, 1 instruction file');
  assert.equal(header(files.slice(2, 3)), 'Prunely — scanned 1 file: 1 agent');
  assert.equal(header(files.slice(0, 2)), 'Prunely — scanned 2 files: 2 skills');
});

test('a clean scan says no issues were found and exits 0', () => {
  assert.equal(
    formatReport(discovery(['CLAUDE.md']), cwd, []),
    'Prunely — scanned 1 file: 1 instruction file\n\nNo issues found. No files changed.\n',
  );
  assert.equal(exitCode([]), 0);
});

test('an empty scan lists skipped entries and recognized locations', () => {
  const output = formatReport(
    discovery([], { root: at('docs'), skipped: [at('docs', 'node_modules')], symlinks: [at('docs', 'link')] }),
    cwd,
    [],
  );
  assert.match(
    output,
    /^Prunely — nothing to scan in docs\nSkipped: docs\/node_modules\/\nSymlinks not followed: docs\/link\nPrunely looks for:\n/,
  );
  assert.match(output, /\n\nNo files changed\.\n$/);
  assert.match(formatReport(discovery([]), cwd, []), /^Prunely — nothing to scan in \.\n/);
});

test('shows paths relative to the working directory with forward slashes', () => {
  const outside = { ...finding('CLAUDE.md', 'warning', 'instructions/empty', 'Empty'), path: resolve(cwd, '..', 'other', 'CLAUDE.md') };
  assert.match(formatReport(discovery(['CLAUDE.md']), cwd, [outside]), /\n\.\.\/other\/CLAUDE\.md {2}warning/);
});

test('escapes control and bidirectional characters in paths and messages', () => {
  const output = formatReport(
    discovery(['CLAUDE.md'], { symlinks: [at('link\u0007')] }),
    cwd,
    [finding(join('a\u001b[2Jb', 'CLAUDE.md'), 'error', 'instructions/empty', 'bad\nline‮', 1)],
  );
  assert.ok(output.includes('Symlinks not followed: link\\u0007\n'));
  assert.ok(output.includes('a\\u001b[2Jb/CLAUDE.md:1  error    instructions/empty  bad\\u000aline\\u202e\n'));
  assert.doesNotMatch(output, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f‪-‮⁦-⁩]/);
});
