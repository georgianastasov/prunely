import assert from 'node:assert/strict';
import { symlinkSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { test } from 'node:test';
import { checkSkills } from '../src/checks/skills.js';
import { discover } from '../src/discover.js';
import { tree } from './tree.js';

const description = 'Fills PDF forms. Use when the user asks to fill a PDF.';
const skill = (name: string, extra = '', body = '# Skill\n') =>
  `---\nname: ${name}\ndescription: ${description}\n${extra}---\n${body}`;

function check(files: Record<string, string>, target = ''): string[] {
  const root = tree(files);
  return checkSkills(discover(join(root, target)))
    .map((f) => `${relative(root, f.path).split(sep).join('/')}${f.line ? `:${f.line}` : ''} ${f.label} ${f.id}`)
    .sort();
}

test('valid skills in every location produce no findings', () => {
  const findings = check({
    '.claude/skills/pdf/SKILL.md': skill(
      'pdf',
      'disable-model-invocation: true\nallowed-tools: Read Grep\nmetadata:\n  version: "1.0"\ncompatibility: Requires Python 3\nlicense: MIT\n',
      [
        'See [the reference](reference.md), [scripts](scripts/), and [docs](https://example.com).',
        '```',
        '[fenced example](missing.md)',
        '```',
        'Use `[inline example](missing.md)` or [a placeholder](path/to/file.md).',
        '',
      ].join('\n'),
    ),
    '.claude/skills/pdf/reference.md': '',
    '.claude/skills/pdf/scripts/fill.py': '',
    '.agents/skills/lint/SKILL.md': skill('lint'),
    'plugin/.claude-plugin/plugin.json': '{"name": "p"}',
    'plugin/skills/review/SKILL.md': skill('review', 'user-invocable: false\n'),
  });
  assert.deepEqual(findings, []);
});

test('broken frontmatter is an error everywhere; missing frontmatter follows the location', () => {
  assert.deepEqual(
    check({
      '.claude/skills/none/SKILL.md': '# No frontmatter\n',
      '.agents/skills/none/SKILL.md': '# No frontmatter\n',
      '.claude/skills/late/SKILL.md': '\n---\nname: late\n---\n',
      '.claude/skills/open/SKILL.md': '---\nname: open\n',
      '.agents/skills/quote/SKILL.md': `---\nname: quote\ndescription: "${description}\n---\n`,
      '.claude/skills/list/SKILL.md': '---\n- a\n---\n',
    }),
    [
      '.agents/skills/none/SKILL.md:1 error skill/frontmatter',
      '.agents/skills/quote/SKILL.md:3 error skill/frontmatter',
      '.claude/skills/late/SKILL.md:2 error skill/frontmatter',
      '.claude/skills/list/SKILL.md:2 error skill/frontmatter',
      '.claude/skills/none/SKILL.md:1 warning skill/frontmatter',
      '.claude/skills/open/SKILL.md:1 error skill/frontmatter',
    ],
  );
});

test('an unquoted ": " that lenient tools accept is a warning everywhere, and the fields are still checked', () => {
  const colon = (name: string) => `---\nname: ${name}\ndescription: Use when: the user asks\n---\n`;
  assert.deepEqual(
    check({
      '.claude/skills/colon/SKILL.md': colon('colon'),
      '.agents/skills/colon/SKILL.md': colon('Colon'),
    }),
    [
      '.agents/skills/colon/SKILL.md:2 error skill/name',
      '.agents/skills/colon/SKILL.md:3 warning skill/frontmatter',
      '.claude/skills/colon/SKILL.md:3 warning skill/frontmatter',
    ],
  );
});

test('plugin skills follow the platforms their manifests target, with one finding per issue', () => {
  const noName = `---\ndescription: ${description}\n---\n`;
  const extension = skill('b', 'disable-model-invocation: true\n');
  assert.deepEqual(
    check({
      'claude/.claude-plugin/plugin.json': '{"name": "claude"}',
      'claude/skills/a/SKILL.md': noName,
      'claude/skills/b/SKILL.md': extension,
      'codex/plugin.json': '{"name": "codex"}',
      'codex/skills/a/SKILL.md': noName,
      'codex/skills/b/SKILL.md': extension,
      'dual/.claude-plugin/plugin.json': '{"name": "dual"}',
      'dual/plugin.json': '{"name": "dual"}',
      'dual/skills/a/SKILL.md': noName,
      'dual/skills/b/SKILL.md': extension,
    }),
    [
      'claude/skills/a/SKILL.md:1 warning skill/name',
      'codex/skills/a/SKILL.md:1 error skill/name',
      'codex/skills/b/SKILL.md:4 warning skill/non-portable-field',
      'dual/skills/a/SKILL.md:1 error skill/name',
      'dual/skills/b/SKILL.md:4 warning skill/non-portable-field',
    ],
  );
});

test('name rules are errors under .agents, warnings elsewhere, except names Claude Code refuses', () => {
  const noName = `---\ndescription: ${description}\n---\n`;
  assert.deepEqual(
    check({
      '.claude/skills/missing/SKILL.md': noName,
      '.agents/skills/missing/SKILL.md': noName,
      '.agents/skills/upper/SKILL.md': skill('Upper'),
      '.claude/skills/upper/SKILL.md': skill('Upper'),
      '.agents/skills/number/SKILL.md': skill('42'),
      '.agents/skills/hyphen/SKILL.md': skill('-hyphen'),
      '.agents/skills/long/SKILL.md': skill('a'.repeat(65)),
      '.agents/skills/café/SKILL.md': skill('café'),
      '.claude/skills/angle/SKILL.md': skill('"a<b"'),
      '.claude/skills/folder/SKILL.md': skill('other'),
    }),
    [
      '.agents/skills/café/SKILL.md:2 warning skill/name',
      '.agents/skills/hyphen/SKILL.md:2 error skill/name',
      '.agents/skills/long/SKILL.md:2 error skill/name',
      '.agents/skills/missing/SKILL.md:1 error skill/name',
      '.agents/skills/number/SKILL.md:2 error skill/name',
      '.agents/skills/upper/SKILL.md:2 error skill/name',
      '.claude/skills/angle/SKILL.md:2 error skill/name',
      '.claude/skills/folder/SKILL.md:2 warning skill/name-mismatch',
      '.claude/skills/missing/SKILL.md:1 warning skill/name',
      '.claude/skills/upper/SKILL.md:2 warning skill/name',
    ],
  );
});

test('description must be present, a non-empty string, and at most 1024 characters', () => {
  assert.deepEqual(
    check({
      '.agents/skills/none/SKILL.md': '---\nname: none\n---\n',
      '.claude/skills/none/SKILL.md': '---\nname: none\n---\n',
      '.agents/skills/empty/SKILL.md': '---\nname: empty\ndescription: ""\n---\n',
      '.agents/skills/long/SKILL.md': `---\nname: long\ndescription: ${'x'.repeat(1025)}\n---\n`,
      '.agents/skills/exact/SKILL.md': `---\nname: exact\ndescription: ${'x'.repeat(1024)}\n---\n`,
    }),
    [
      '.agents/skills/empty/SKILL.md:3 error skill/description',
      '.agents/skills/long/SKILL.md:3 error skill/description',
      '.agents/skills/none/SKILL.md:1 error skill/description',
      '.claude/skills/none/SKILL.md:1 warning skill/description',
    ],
  );
});

test('optional spec fields must be well formed', () => {
  assert.deepEqual(
    check({
      '.agents/skills/compat/SKILL.md': skill('compat', `compatibility: ${'x'.repeat(501)}\n`),
      '.agents/skills/meta/SKILL.md': skill('meta', 'metadata: [a, b]\n'),
      '.agents/skills/version/SKILL.md': skill('version', 'metadata:\n  version: 1.0\n'),
      '.agents/skills/tools/SKILL.md': skill('tools', 'allowed-tools: [Read, Grep]\n'),
      '.claude/skills/tools/SKILL.md': skill('tools', 'allowed-tools: [Read, Grep]\n'),
    }),
    [
      '.agents/skills/compat/SKILL.md:4 error skill/field-value',
      '.agents/skills/meta/SKILL.md:4 error skill/field-value',
      '.agents/skills/tools/SKILL.md:4 error skill/field-value',
      '.agents/skills/version/SKILL.md:4 warning skill/field-value',
      '.claude/skills/tools/SKILL.md:4 warning skill/field-value',
    ],
  );
});

test('unknown fields are flagged everywhere; Claude Code fields only under .agents', () => {
  assert.deepEqual(
    check({
      '.claude/skills/typo/SKILL.md': skill('typo', 'dissable-model-invocation: true\n'),
      '.agents/skills/typo/SKILL.md': skill('typo', 'dissable-model-invocation: true\n'),
      '.agents/skills/cc/SKILL.md': skill('cc', 'disable-model-invocation: true\n'),
      '.claude/skills/cc/SKILL.md': skill('cc', 'disable-model-invocation: true\n'),
    }),
    [
      '.agents/skills/cc/SKILL.md:4 warning skill/non-portable-field',
      '.agents/skills/typo/SKILL.md:4 warning skill/unknown-field',
      '.claude/skills/typo/SKILL.md:4 warning skill/unknown-field',
    ],
  );
});

test('SKILL.md of 500 lines or more is flagged', () => {
  assert.deepEqual(
    check({
      '.claude/skills/long/SKILL.md': skill('long', '', 'line\n'.repeat(496)),
      '.claude/skills/short/SKILL.md': skill('short', '', 'line\n'.repeat(495)),
    }),
    ['.claude/skills/long/SKILL.md warning skill/length'],
  );
});

test('references must exist inside the skill folder and use portable relative paths', () => {
  const root = tree({
    '.claude/skills/refs/SKILL.md': skill(
      'refs',
      '',
      [
        '[missing](missing.md)',
        '[case](Reference.md)',
        '[absolute](/etc/x.md)',
        '[backslash](scripts\\run.py)',
        '[outside](../shared.md)',
        '[home](~/notes.md)',
        '[anchor](reference.md#usage)',
        '[folder](scripts/)',
        '',
      ].join('\n'),
    ),
    '.claude/skills/refs/reference.md': '',
    '.claude/skills/refs/scripts/run.py': '',
    '.claude/skills/shared.md': '',
  });
  const findings = checkSkills(discover(root));
  assert.deepEqual(
    findings.map((f) => `${f.line} ${f.label} ${f.id}`),
    [
      '5 warning skill/missing-file',
      '6 warning skill/missing-file',
      '7 warning skill/reference-path',
      '8 warning skill/reference-path',
      '9 warning skill/reference-path',
    ],
  );
  assert.equal(findings[0].message, '"missing.md" does not exist in the skill folder');
  assert.equal(
    findings[1].message,
    '"Reference.md" differs in letter case from "reference.md"; most systems match paths exactly',
  );
});

test('does not judge references it cannot verify safely', () => {
  const root = tree({
    '.claude/skills/x/SKILL.md': skill('x', '', '[logo](assets/logo.png) [dependency](node_modules/dep/README.md)\n'),
    '.claude/skills/x/node_modules/dep/README.md': '',
    'shared/logo.png': '',
  });
  symlinkSync(join(root, 'shared'), join(root, '.claude/skills/x/assets'), 'junction');
  assert.deepEqual(checkSkills(discover(root)), []);

  assert.deepEqual(
    check({ '.claude/skills/x/SKILL.md': skill('x', '', '[missing](missing.md) [absolute](/etc/x.md)\n') }, '.claude/skills/x/SKILL.md'),
    ['.claude/skills/x/SKILL.md:5 warning skill/reference-path'],
  );
});

test('a mis-cased SKILL.md is flagged only when its folder was scanned and has no exact SKILL.md', () => {
  const files = { '.claude/skills/x/skill.md': skill('x') };
  assert.deepEqual(check(files), ['.claude/skills/x/skill.md error skill/file-name']);
  assert.deepEqual(check(files, '.claude/skills/x/skill.md'), []);

  const root = tree({ '.claude/skills/x/SKILL.md': skill('x') });
  const discovery = discover(root);
  discovery.files.push({ family: 'skill', path: join(root, '.claude/skills/x/skill.md'), location: '.claude', nearMiss: true });
  assert.deepEqual(checkSkills(discovery), []);
});
