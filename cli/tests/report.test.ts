import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import type { DiscoveredFile, Discovery, Family } from '../src/discover.js';
import type { Finding, Label } from '../src/finding.js';
import { exitCode, formatReport } from '../src/report.js';

const cwd = resolve('/work');
const at = (...segments: string[]) => join(cwd, ...segments);
const all = new Set<Family>(['skill', 'agent', 'instructions']);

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

test('sorts findings by path, line, ID, and message, aligns columns, and counts labels', () => {
  const findings = [
    finding('b/CLAUDE.md', 'warning', 'instructions/length', 'Too long', 3),
    finding('CLAUDE.md', 'error', 'instructions/file-size', 'Over 4 MiB', 42),
    finding('CLAUDE.md', 'warning', 'instructions/import', 'B import', 7),
    finding('CLAUDE.md', 'warning', 'instructions/import', 'A import', 7),
    finding('CLAUDE.md', 'warning', 'instructions/empty', 'Empty'),
  ];
  assert.equal(
    formatReport(discovery(['CLAUDE.md', 'b/CLAUDE.md']), cwd, findings, all),
    [
      'Prunely — scanned 2 files',
      '',
      'CLAUDE.md      warning  instructions/empty      Empty',
      'CLAUDE.md:7    warning  instructions/import     A import',
      'CLAUDE.md:7    warning  instructions/import     B import',
      'CLAUDE.md:42   error    instructions/file-size  Over 4 MiB',
      'b/CLAUDE.md:3  warning  instructions/length     Too long',
      '',
      '1 error, 4 warnings. No files changed.',
      '',
    ].join('\n'),
  );
  assert.equal(exitCode(findings), 1);
});

test('warnings alone exit 0 and singular counts read naturally', () => {
  const warnings = [finding('CLAUDE.md', 'warning', 'instructions/length', 'Too long', 1)];
  assert.match(formatReport(discovery(['CLAUDE.md']), cwd, warnings, all), /\n0 errors, 1 warning\. No files changed\.\n$/);
  assert.equal(exitCode(warnings), 0);
});

test('a clean scan says no issues were found and exits 0', () => {
  assert.equal(
    formatReport(discovery(['CLAUDE.md']), cwd, [], all),
    'Prunely — scanned 1 file\n\nNo issues found. No files changed.\n',
  );
  assert.equal(exitCode([]), 0);
});

test('lists unchecked families and never calls them clean', () => {
  const mixed = discovery([], {
    files: [
      { family: 'skill', path: at('.claude/skills/a/SKILL.md'), location: '.claude', nearMiss: false },
      { family: 'agent', path: at('.claude/agents/a.md'), location: '.claude' },
      { family: 'agent', path: at('.claude/agents/b.md'), location: '.claude' },
      { family: 'instructions', path: at('CLAUDE.md'), nearMiss: false },
    ],
  });
  assert.equal(
    formatReport(mixed, cwd, [], new Set(['skill'])),
    'Prunely — scanned 4 files\n\nNot checked yet: 2 agent definitions, 1 instruction file\nNo issues found in the checked files. No files changed.\n',
  );
  assert.equal(
    formatReport(discovery(['CLAUDE.md']), cwd, [], new Set(['skill'])),
    'Prunely — scanned 1 file\n\nNot checked yet: 1 instruction file\nNo files changed.\n',
  );
});

test('an empty scan lists skipped entries and recognized locations', () => {
  const output = formatReport(
    discovery([], { root: at('docs'), skipped: [at('docs', 'node_modules')], symlinks: [at('docs', 'link')] }),
    cwd,
    [],
    all,
  );
  assert.match(
    output,
    /^Prunely — nothing to scan in docs\nSkipped: docs\/node_modules\/\nSymlinks not followed: docs\/link\nPrunely looks for:\n/,
  );
  assert.match(output, /\n\nNo files changed\.\n$/);
  assert.match(formatReport(discovery([]), cwd, [], all), /^Prunely — nothing to scan in \.\n/);
});

test('shows paths relative to the working directory with forward slashes', () => {
  const outside = { ...finding('CLAUDE.md', 'warning', 'instructions/empty', 'Empty'), path: resolve(cwd, '..', 'other', 'CLAUDE.md') };
  assert.match(formatReport(discovery(['CLAUDE.md']), cwd, [outside], all), /\n\.\.\/other\/CLAUDE\.md {2}warning/);
});

test('escapes control and bidirectional characters in paths and messages', () => {
  const output = formatReport(
    discovery(['CLAUDE.md'], { symlinks: [at('link\u0007')] }),
    cwd,
    [finding(join('a\u001b[2Jb', 'CLAUDE.md'), 'error', 'instructions/empty', 'bad\nline‮', 1)],
    all,
  );
  assert.ok(output.includes('Symlinks not followed: link\\u0007\n'));
  assert.ok(output.includes('a\\u001b[2Jb/CLAUDE.md:1  error    instructions/empty  bad\\u000aline\\u202e\n'));
  assert.doesNotMatch(output, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f‪-‮⁦-⁩]/);
});
