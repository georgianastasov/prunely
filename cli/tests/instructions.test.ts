import assert from 'node:assert/strict';
import { join, relative, sep } from 'node:path';
import { test } from 'node:test';
import { checkInstructions } from '../src/checks/instructions.js';
import { discover } from '../src/discover.js';
import type { Finding } from '../src/finding.js';
import { tree } from './tree.js';

function run(files: Record<string, string>, target = ''): { root: string; findings: Finding[] } {
  const root = tree(files);
  return { root, findings: checkInstructions(discover(join(root, target))).findings };
}

function where(root: string, finding: Finding): string {
  return `${relative(root, finding.path).split(sep).join('/')}${finding.line ? `:${finding.line}` : ''}`;
}

function check(files: Record<string, string>, target = ''): string[] {
  const { root, findings } = run(files, target);
  return findings.map((f) => `${where(root, f)} ${f.label} ${f.id}`).sort();
}

function messages(files: Record<string, string>): string[] {
  const { root, findings } = run(files);
  return findings.map((f) => `${where(root, f)}: ${f.message}${f.fix ? ` | fix: ${f.fix}` : ''}`).sort();
}

test('clean CLAUDE.md and AGENTS.md files produce no findings', () => {
  const findings = check({
    '.git/': '',
    'CLAUDE.md': [
      '@AGENTS.md',
      '',
      '# Commands',
      '- Test: `npm test`',
      'See [setup](docs/setup.md), [the site](https://example.com), and [commands](#commands).',
      'Ask @alice, mail team@example.com, install @types/node, decorate with @Component.',
      '',
    ].join('\n'),
    'AGENTS.md': [
      '# Rules',
      'Read [the guide](docs/guide.md#intro).',
      '```',
      '@missing.md',
      '[example](missing.md)',
      '```',
      'Use `@docs/code.md` or [a placeholder](path/to/file.md).',
      '',
    ].join('\n'),
    'docs/setup.md': '# Setup\n',
    'docs/guide.md': '# Guide\n',
    'packages/app/CLAUDE.md': '@AGENTS.md\nSee [the root guide](docs/guide.md).\n',
    'packages/app/AGENTS.md': '# App rules\n',
  });
  assert.deepEqual(findings, []);
});

test('flags misnamed instruction files only when the correct name is absent', () => {
  const files = {
    'claude.md': '# Rules\n',
    'docs/Agents.md': '# Rules\n',
    'notes/AGENT.md': '# Rules\n',
    'compat/AGENT.md': '# Rules\n',
    'compat/AGENTS.md': '# Rules\n',
    'compat/AGENTS.local.md': '# Mine\n',
    'AGENTS.local.md': '# Mine\n',
  };
  assert.deepEqual(check(files), [
    'AGENTS.local.md warning instructions/file-name',
    'claude.md warning instructions/file-name',
    'docs/Agents.md warning instructions/file-name',
    'notes/AGENT.md warning instructions/file-name',
  ]);
  assert.deepEqual(messages(files), [
    'AGENTS.local.md: Neither Claude Code nor Codex reads AGENTS.local.md',
    'claude.md: Named "claude.md"; tools look for exactly CLAUDE.md, so case-sensitive systems do not load it | fix: rename it to CLAUDE.md',
    'docs/Agents.md: Named "Agents.md"; tools look for exactly AGENTS.md, so case-sensitive systems do not load it | fix: rename it to AGENTS.md',
    'notes/AGENT.md: Tools look for AGENTS.md, so AGENT.md is not read | fix: rename it to AGENTS.md',
  ]);
  assert.deepEqual(check(files, 'claude.md'), []);
  assert.deepEqual(check(files, 'AGENTS.local.md'), []);

  const root = tree({ 'pkg/AGENTS.local.md': '# Mine\n' });
  const discovery = discover(root);
  // Stands in for a symlinked AGENTS.md, which Windows does not let tests create without privileges.
  discovery.symlinks.push(join(root, 'pkg', 'AGENTS.md'));
  assert.deepEqual(checkInstructions(discovery).findings, []);
});

test('flags empty files; HTML comments make a file empty only for CLAUDE.md', () => {
  assert.deepEqual(
    check({
      'CLAUDE.md': '\n  \n',
      'docs/CLAUDE.md': '<!-- notes for maintainers -->\n',
      'docs/AGENTS.md': '<!-- read by Codex -->\n',
      'pkg/AGENTS.md': '',
    }),
    [
      'CLAUDE.md warning instructions/empty',
      'docs/CLAUDE.md warning instructions/empty',
      'pkg/AGENTS.md warning instructions/empty',
    ],
  );
});

test('flags CLAUDE.md over 200 lines, not counting HTML comments, and never AGENTS.md', () => {
  assert.deepEqual(
    check({
      'CLAUDE.md': '- rule\n'.repeat(201),
      'docs/CLAUDE.md': `<!--\n${'note\n'.repeat(50)}-->\n${'- rule\n'.repeat(200)}`,
    }),
    ['CLAUDE.md warning instructions/length'],
  );
  assert.deepEqual(check({ 'AGENTS.md': '- rule\n'.repeat(500) }), []);
});

test('flags quoted and unresolved imports, and skips imports it cannot verify', () => {
  assert.deepEqual(
    messages({
      'CLAUDE.md': [
        '@AGENTS.md',
        '@docs/rules.md',
        '@"docs/style guide.md"',
        '@Design\\ Docs/api.md',
        '@docs/Setup.md',
        '@~/personal.md @/etc/team.md @../outside.md @dist/generated.md',
        '',
      ].join('\n'),
      'AGENTS.md': '# Shared\n',
      'Design Docs/api.md': '# API\n',
      'docs/setup.md': '# Setup\n',
    }),
    [
      'CLAUDE.md:2: Import "docs/rules.md" does not exist, so nothing is imported',
      'CLAUDE.md:3: Quoted import "docs/style guide.md" is not imported | fix: use @docs/style\\ guide.md',
      'CLAUDE.md:5: Import "docs/Setup.md" differs in letter case from "docs/setup.md"; most systems match paths exactly | fix: use @docs/setup.md',
    ],
  );
});

test('case-mismatched links and imports suggest the exact path only when it can be written as is', () => {
  const long = 'x'.repeat(70);
  assert.deepEqual(
    messages({
      '.git/': '',
      'CLAUDE.md': ['[guide](Docs/Guide.md)', '[spaced](<Design docs/API.md>)', `@"${long}.md"`, '@design\\ docs/API.md', ''].join('\n'),
      'docs/guide.md': '',
      'Design Docs/api.md': '',
    }),
    [
      'CLAUDE.md:1: "Docs/Guide.md" differs in letter case from "docs/guide.md"; most systems match paths exactly | fix: use "docs/guide.md"',
      'CLAUDE.md:2: "Design docs/API.md" differs in letter case from "Design Docs/api.md"; most systems match paths exactly',
      `CLAUDE.md:3: Quoted import "${long.slice(0, 57)}..." is not imported | fix: remove the quotes and escape spaces with a backslash`,
      'CLAUDE.md:4: Import "design docs/API.md" differs in letter case from "Design Docs/api.md"; most systems match paths exactly | fix: use @Design\\ Docs/api.md',
    ],
  );
});

test('a case fix keeps the link anchor or query as written, and is omitted when that suffix is uncertain', () => {
  const differs = (written: string, exact: string) => `"${written}" differs in letter case from "${exact}"; most systems match paths exactly`;
  assert.deepEqual(
    messages({
      '.git/': '',
      'CLAUDE.md': [
        '[guide](./Guide.md#top)',
        '[raw](./Guide.md?plain=1)',
        '[both](Docs/Setup.md?x=1#y)',
        '[escaped](./Gui\\_de.md#top)',
        `[long](./Guide.md#${'a'.repeat(60)})`,
        '',
      ].join('\n'),
      'guide.md': '',
      'gui_de.md': '',
      'docs/setup.md': '',
    }),
    [
      `CLAUDE.md:1: ${differs('./Guide.md', 'guide.md')} | fix: use "guide.md#top"`,
      `CLAUDE.md:2: ${differs('./Guide.md', 'guide.md')} | fix: use "guide.md?plain=1"`,
      `CLAUDE.md:3: ${differs('Docs/Setup.md', 'docs/setup.md')} | fix: use "docs/setup.md?x=1#y"`,
      `CLAUDE.md:4: ${differs('./Gui_de.md', 'gui_de.md')}`,
      `CLAUDE.md:5: ${differs('./Guide.md', 'guide.md')}`,
    ],
  );
});

test('flags links missing from both the file folder and the project root, never unverifiable ones', () => {
  assert.deepEqual(
    check({
      '.git/': '',
      'CLAUDE.md': [
        '[missing](docs/missing.md)',
        '[env](.env) [build output](dist/app.js) [dependency](node_modules/pkg/README.md)',
        '[outside](../sibling/README.md) [absolute](/docs/x.md) [home](~/x.md) [windows](docs\\x.md)',
        '[web](https://example.com) [mail](mailto:a@b.co) [anchor](#top) [placeholder](path/to/file.md)',
        '```',
        '[fenced](docs/code.md)',
        '```',
        '',
      ].join('\n'),
      'packages/app/CLAUDE.md': '[root guide](docs/guide.md) [local](notes.md) [gone](gone.md)\n',
      'packages/app/notes.md': '',
      'docs/guide.md': '',
      'node_modules/pkg/README.md': '',
    }),
    ['CLAUDE.md:1 warning instructions/missing-file', 'packages/app/CLAUDE.md:1 warning instructions/missing-file'],
  );
});

test('without .git, as in a downloaded ZIP, the project root is unknown: only explicitly relative links are judged', () => {
  const root = tree({
    'docs/guide.md': '',
    'CLAUDE.md': '[guide](docs/guide.md) [gone](docs/gone.md) [here](./gone.md)\n',
    'packages/app/CLAUDE.md': '[root guide](docs/guide.md)\n',
    'AGENTS.md': '# Shared\n',
  });
  const result = checkInstructions(discover(root));
  assert.deepEqual(
    result.findings.map((f) => `${where(root, f)}: ${f.message}`),
    ['CLAUDE.md:1: "./gone.md" does not exist'],
  );
  assert.equal(result.rootUnknown, true);

  const unaffected = tree({ 'docs/guide.md': '', 'CLAUDE.md': '[guide](docs/guide.md) [gone](./gone.md) [site](https://example.com)\n' });
  assert.equal(checkInstructions(discover(unaffected)).rootUnknown, false);
});

test('a scan below the repository root judges only links that resolve inside it, and no AGENTS.md loading', () => {
  const root = tree({
    '.git/': '',
    'docs/guide.md': '',
    'packages/shared.md': '',
    'packages/app/CLAUDE.md': '[root guide](docs/guide.md) [gone](./gone.md) [up](../shared.md)\n',
    'packages/app/AGENTS.md': '# App\n',
  });
  const partial = checkInstructions(discover(join(root, 'packages', 'app')));
  assert.deepEqual(
    partial.findings.map((f) => f.message),
    ['"./gone.md" does not exist'],
  );
  assert.equal(partial.rootUnknown, true);

  const full = checkInstructions(discover(root));
  assert.deepEqual(full.findings.map((f) => `${where(root, f)} ${f.id}`).sort(), [
    'packages/app/AGENTS.md instructions/agents-md-unread',
    'packages/app/CLAUDE.md:1 instructions/missing-file',
  ]);
  assert.equal(full.rootUnknown, false);
});

test('flags an AGENTS.md that Claude Code skips because a CLAUDE.md in its folder or above takes over', () => {
  assert.deepEqual(
    messages({
      '.git/': '',
      'CLAUDE.md': '# Project\n',
      'AGENTS.md': '# Shared\n',
      'pkg/AGENTS.md': '# Package\n',
      'pkg/deep/AGENTS.md': '# Deep\n',
      'lib/CLAUDE.md': '# Library\n',
      'lib/AGENTS.md': '# Library rules\n',
      'docs/claude.md': '# Docs\n',
      'docs/AGENTS.md': '# Docs rules\n',
    }),
    [
      'AGENTS.md: By default, Claude Code reads "CLAUDE.md" instead of this file | fix: add @AGENTS.md to "CLAUDE.md"',
      'docs/AGENTS.md: By default, Claude Code reads "../CLAUDE.md" instead of this file',
      'docs/claude.md: Named "claude.md"; tools look for exactly CLAUDE.md, so case-sensitive systems do not load it | fix: rename it to CLAUDE.md',
      'lib/AGENTS.md: By default, Claude Code reads "CLAUDE.md" instead of this file | fix: add @AGENTS.md to "CLAUDE.md"',
      'pkg/AGENTS.md: By default, Claude Code reads "../CLAUDE.md" instead of this file | fix: to load it for this folder only, add a CLAUDE.md beside it containing @AGENTS.md',
      'pkg/deep/AGENTS.md: By default, Claude Code reads "../../CLAUDE.md" instead of this file | fix: to load it for this folder only, add a CLAUDE.md beside it containing @AGENTS.md',
    ],
  );
  assert.deepEqual(messages({ '.git/': '', '.claude/CLAUDE.md': '# Project\n', 'AGENTS.md': '# Shared\n' }), [
    'AGENTS.md: By default, Claude Code reads ".claude/CLAUDE.md" instead of this file | fix: add @../AGENTS.md to ".claude/CLAUDE.md"',
  ]);
  assert.deepEqual(
    check({
      '.git/': '',
      'CLAUDE.md': '@a.md\n',
      'a.md': '@b.md\n',
      'b.md': '@c.md\n',
      'c.md': '@d.md\n',
      'd.md': '@AGENTS.md\n',
      'AGENTS.md': '# Five hops away\n',
    }),
    ['AGENTS.md warning instructions/agents-md-unread'],
  );
});

test('does not flag an AGENTS.md that is imported, mirrored, or has no CLAUDE.md in its folder or above', () => {
  assert.deepEqual(
    check({
      '.git/': '',
      'chain/CLAUDE.md': '@docs/a.md\n',
      'chain/docs/a.md': '@b.md\n',
      'chain/docs/b.md': '@../AGENTS.md\n',
      'chain/AGENTS.md': '# Chain\n',
      'mirror/CLAUDE.md': '# Same\r\n',
      'mirror/AGENTS.md': '# Same\n',
      'alone/AGENTS.md': '# Alone\n',
      'below/AGENTS.md': '# Below\n',
      'below/sub/CLAUDE.md': '# Sub\n',
    }),
    [],
  );
});

test('flags the AGENTS.md where Codex instructions first pass 32 KiB', () => {
  assert.deepEqual(
    check({
      '.git/': '',
      'AGENTS.md': 'a'.repeat(20 * 1024),
      'pkg/AGENTS.md': 'b'.repeat(13 * 1024),
      'pkg/deep/AGENTS.md': 'c',
      'other/AGENTS.md': 'd'.repeat(12 * 1024),
      'big/AGENTS.md': 'e'.repeat(33 * 1024),
    }),
    ['big/AGENTS.md warning instructions/codex-size', 'pkg/AGENTS.md warning instructions/codex-size'],
  );
  assert.deepEqual(messages({ 'AGENTS.md': 'x'.repeat(40 * 1024) }), [
    "AGENTS.md: 40.0 KiB, over Codex's default 32 KiB instruction limit; Codex stops adding files at the limit",
  ]);
});

test('without .git, Codex size judges each AGENTS.md alone, since Codex then reads only the folder it starts in', () => {
  const root = tree({
    'AGENTS.md': 'a'.repeat(21 * 1024),
    'sub/AGENTS.md': 'b'.repeat(21 * 1024),
    'big/AGENTS.md': 'c'.repeat(33 * 1024),
  });
  const result = checkInstructions(discover(root));
  assert.deepEqual(
    result.findings.map((f) => `${where(root, f)}: ${f.message}`),
    ["big/AGENTS.md: 33.0 KiB, over Codex's default 32 KiB instruction limit; Codex stops adding files at the limit"],
  );
  assert.equal(result.rootUnknown, true);
});

test('Codex size counts AGENTS.md files from the nearest .git down, and never .claude/AGENTS.md', () => {
  const { root, findings } = run({
    '.git/': '',
    'AGENTS.md': 'a'.repeat(20 * 1024),
    '.claude/AGENTS.md': `@missing.md\n${'b'.repeat(33 * 1024)}`,
    'pkg/AGENTS.md': 'c'.repeat(13 * 1024),
    'vendor/lib/.git/': '',
    'vendor/lib/AGENTS.md': 'd'.repeat(13 * 1024),
    'vendor/lib/big/AGENTS.md': 'e'.repeat(20 * 1024),
    'mod/.git': 'gitdir: ../.git/modules/mod\n',
    'mod/sub/AGENTS.md': 'f'.repeat(13 * 1024),
  });
  assert.deepEqual(findings.map((f) => `${where(root, f)} ${f.id}`).sort(), [
    '.claude/AGENTS.md:1 instructions/import',
    'pkg/AGENTS.md instructions/codex-size',
    'vendor/lib/big/AGENTS.md instructions/codex-size',
  ]);
  assert.match(findings.find((f) => where(root, f) === 'vendor/lib/big/AGENTS.md')?.message ?? '', /reach 33\.0 KiB/);
  assert.deepEqual(check({ 'AGENTS.md': 'a'.repeat(20 * 1024), '.claude/AGENTS.md': 'b'.repeat(13 * 1024) }), []);
});

test('a CLAUDE.md over 4 MiB is an error and is not read further', () => {
  assert.deepEqual(check({ 'CLAUDE.md': `[x](missing.md)\n${'x'.repeat(4 * 1024 * 1024)}` }), [
    'CLAUDE.md error instructions/file-size',
  ]);
});
