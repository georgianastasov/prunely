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

test('broken or missing frontmatter is an error everywhere', () => {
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
      '.claude/skills/none/SKILL.md:1 error skill/frontmatter',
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
      '.agents/skills/colon/SKILL.md:2 warning skill/name',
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
      'codex/skills/a/SKILL.md:1 error skill/name',
      'codex/skills/b/SKILL.md:4 warning skill/non-portable-field',
      'dual/skills/a/SKILL.md:1 error skill/name',
      'dual/skills/b/SKILL.md:4 warning skill/non-portable-field',
    ],
  );
});

test('a missing name fails only portable clients; refused characters fail only Claude Code; format is a warning', () => {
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
      '.agents/skills/angle/SKILL.md': skill('"a<b"'),
      '.claude/skills/folder/SKILL.md': skill('other'),
    }),
    [
      '.agents/skills/angle/SKILL.md:2 warning skill/name',
      '.agents/skills/café/SKILL.md:2 warning skill/name',
      '.agents/skills/hyphen/SKILL.md:2 warning skill/name',
      '.agents/skills/long/SKILL.md:2 warning skill/name',
      '.agents/skills/missing/SKILL.md:1 error skill/name',
      '.agents/skills/number/SKILL.md:2 warning skill/name',
      '.agents/skills/upper/SKILL.md:2 warning skill/name',
      '.claude/skills/angle/SKILL.md:2 error skill/name',
      '.claude/skills/folder/SKILL.md:2 warning skill/name-mismatch',
      '.claude/skills/upper/SKILL.md:2 warning skill/name',
    ],
  );
});

test('name, frontmatter, and field findings suggest a fix only when one correction is certain', () => {
  const root = tree({
    '.agents/skills/upper/SKILL.md': skill('Upper'),
    '.agents/skills/spaced-out/SKILL.md': skill('"Spaced_Out "'),
    '.agents/skills/hyphen/SKILL.md': skill('-hyphen'),
    '.agents/skills/other/SKILL.md': skill('Different'),
    '.agents/skills/missing/SKILL.md': `---\ndescription: ${description}\n---\n`,
    '.agents/skills/Bad Folder/SKILL.md': `---\ndescription: ${description}\n---\n`,
    '.agents/skills/colon/SKILL.md': `---\nname: colon\ndescription: Use when: the user asks\n---\n`,
    '.agents/skills/late/SKILL.md': `\n\n${skill('late')}`,
    '.agents/skills/typo/SKILL.md': skill('typo', 'dissable-model-invocation: true\nversion: 2\n'),
  });
  const lines = checkSkills(discover(root))
    .filter((f) => f.id !== 'skill/non-portable-field')
    .map((f) => `${relative(root, f.path).split(sep).join('/')}:${f.line} ${f.message}${f.fix ? ` | fix: ${f.fix}` : ''}`)
    .sort();
  assert.deepEqual(lines, [
    '.agents/skills/Bad Folder/SKILL.md:1 No name; the Agent Skills spec and Codex require one',
    '.agents/skills/colon/SKILL.md:3 The "description" value has an unquoted ": "; lenient tools accept it, strict YAML parsers reject it | fix: put the value in quotes',
    '.agents/skills/hyphen/SKILL.md:2 name "-hyphen" must not start or end with a hyphen or contain two in a row | fix: use name: hyphen',
    '.agents/skills/late/SKILL.md:3 Frontmatter must start on line 1 | fix: remove the blank lines above the opening ---',
    '.agents/skills/missing/SKILL.md:1 No name; the Agent Skills spec and Codex require one | fix: add name: missing',
    '.agents/skills/other/SKILL.md:2 Invalid name "Different". Use only lowercase letters, digits, and hyphens',
    '.agents/skills/spaced-out/SKILL.md:2 Invalid name "Spaced_Out ". Use only lowercase letters, digits, and hyphens | fix: use name: spaced-out',
    '.agents/skills/typo/SKILL.md:4 Unknown field "dissable-model-invocation"; the Agent Skills spec does not define it, and stricter tools reject it | fix: did you mean "disable-model-invocation"?',
    '.agents/skills/typo/SKILL.md:5 Unknown field "version"; the Agent Skills spec does not define it, and stricter tools reject it',
    '.agents/skills/upper/SKILL.md:2 Invalid name "Upper". Use only lowercase letters, digits, and hyphens | fix: use name: upper',
  ]);
});

test('a missing or empty description is an error everywhere; an over-long one is a warning', () => {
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
      '.agents/skills/long/SKILL.md:3 warning skill/description',
      '.agents/skills/none/SKILL.md:1 error skill/description',
      '.claude/skills/none/SKILL.md:1 error skill/description',
    ],
  );
});

test('malformed optional fields are warnings; an allowed-tools list matters only to portable clients', () => {
  assert.deepEqual(
    check({
      '.agents/skills/compat/SKILL.md': skill('compat', `compatibility: ${'x'.repeat(501)}\n`),
      '.agents/skills/meta/SKILL.md': skill('meta', 'metadata: [a, b]\n'),
      '.agents/skills/version/SKILL.md': skill('version', 'metadata:\n  version: 1.0\n'),
      '.agents/skills/tools/SKILL.md': skill('tools', 'allowed-tools: [Read, Grep]\n'),
      '.claude/skills/tools/SKILL.md': skill('tools', 'allowed-tools: [Read, Grep]\n'),
    }),
    [
      '.agents/skills/compat/SKILL.md:4 warning skill/field-value',
      '.agents/skills/meta/SKILL.md:4 warning skill/field-value',
      '.agents/skills/tools/SKILL.md:4 warning skill/field-value',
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

test('valid GitHub Copilot skills, with every field Copilot documents, produce no findings', () => {
  assert.deepEqual(
    check({
      '.github/skills/review/SKILL.md': skill(
        'review',
        'argument-hint: "[file]"\nuser-invocable: false\ndisable-model-invocation: true\ncontext: fork\nallowed-tools: shell\nlicense: MIT\ncompatibility: Requires Python 3\nmetadata:\n  version: "1.0"\n',
        'See [the reference](reference.md).\n',
      ),
      '.github/skills/review/reference.md': '',
      'packages/app/.github/skills/lint/SKILL.md': skill('lint'),
    }),
    [],
  );
});

test('Copilot documents four extension fields; each location reports the others in its own terms', () => {
  const extra = 'user-invocable: false\nhooks: {}\nversion: 2\n';
  const root = tree({
    '.github/skills/a/SKILL.md': skill('a', extra),
    '.agents/skills/a/SKILL.md': skill('a', extra),
    '.claude/skills/a/SKILL.md': skill('a', extra),
  });
  const lines = checkSkills(discover(root))
    .map((f) => `${relative(root, f.path).split(sep).join('/')}:${f.line} ${f.id} ${f.message}`)
    .sort();
  assert.deepEqual(lines, [
    '.agents/skills/a/SKILL.md:4 skill/non-portable-field "user-invocable" is a Claude Code and GitHub Copilot field; other tools that load this skill ignore or reject it',
    '.agents/skills/a/SKILL.md:5 skill/non-portable-field "hooks" is a Claude Code field; other tools that load this skill ignore or reject it',
    '.agents/skills/a/SKILL.md:6 skill/unknown-field Unknown field "version"; the Agent Skills spec does not define it, and stricter tools reject it',
    '.claude/skills/a/SKILL.md:6 skill/unknown-field Unknown field "version". Claude Code ignores it and stricter tools reject it',
    '.github/skills/a/SKILL.md:5 skill/non-portable-field "hooks" is a Claude Code field; GitHub Copilot does not document it',
    '.github/skills/a/SKILL.md:6 skill/unknown-field Unknown field "version"; GitHub Copilot does not document it',
  ]);
});

test('a field-name suggestion for a Copilot skill names only fields Copilot documents', () => {
  const typos = 'dissable-model-invocation: true\nwhen-to-use: x\n';
  const root = tree({ '.github/skills/a/SKILL.md': skill('a', typos), '.agents/skills/a/SKILL.md': skill('a', typos) });
  assert.deepEqual(
    checkSkills(discover(root)).map((f) => `${relative(root, f.path).split(sep).join('/')}:${f.line}${f.fix ? ` | fix: ${f.fix}` : ''}`),
    [
      '.agents/skills/a/SKILL.md:4 | fix: did you mean "disable-model-invocation"?',
      '.agents/skills/a/SKILL.md:5 | fix: did you mean "when_to_use"?',
      '.github/skills/a/SKILL.md:4 | fix: did you mean "disable-model-invocation"?',
      '.github/skills/a/SKILL.md:5',
    ],
  );
});

test('Copilot skills get the portable checks, and their messages do not describe Claude Code', () => {
  const root = tree({
    '.github/skills/none/SKILL.md': '# No frontmatter\n',
    '.github/skills/late/SKILL.md': `\n${skill('late')}`,
    '.github/skills/quote/SKILL.md': `---\nname: quote\ndescription: "${description}\n---\n`,
    '.github/skills/missing/SKILL.md': `---\ndescription: ${description}\n---\n`,
    '.github/skills/other/SKILL.md': skill('different'),
    '.github/skills/Upper/SKILL.md': skill('Upper'),
    '.github/skills/angle/SKILL.md': skill('"a<b"'),
    '.github/skills/nodesc/SKILL.md': '---\nname: nodesc\n---\n',
    '.github/skills/tools/SKILL.md': skill('tools', 'allowed-tools: [shell]\n'),
    '.github/skills/long/SKILL.md': skill('long', '', 'line\n'.repeat(496)),
    '.github/skills/refs/SKILL.md': skill('refs', '', '[missing](missing.md) [up](../shared.md)\n'),
    '.github/skills/shared.md': '',
    '.github/skills/x/skill.md': skill('x'),
  });
  const findings = checkSkills(discover(root));
  assert.deepEqual(
    findings
      .map((f) => `${relative(root, f.path).split(sep).join('/')}${f.line ? `:${f.line}` : ''} ${f.label} ${f.id}`)
      .sort(),
    [
      '.github/skills/Upper/SKILL.md:2 warning skill/name',
      '.github/skills/angle/SKILL.md:2 warning skill/name',
      '.github/skills/late/SKILL.md:2 error skill/frontmatter',
      '.github/skills/long/SKILL.md warning skill/length',
      '.github/skills/missing/SKILL.md:1 error skill/name',
      '.github/skills/nodesc/SKILL.md:1 error skill/description',
      '.github/skills/none/SKILL.md:1 error skill/frontmatter',
      '.github/skills/other/SKILL.md:2 warning skill/name-mismatch',
      '.github/skills/quote/SKILL.md:3 error skill/frontmatter',
      '.github/skills/refs/SKILL.md:5 warning skill/missing-file',
      '.github/skills/refs/SKILL.md:5 warning skill/reference-path',
      '.github/skills/tools/SKILL.md:4 warning skill/field-value',
      '.github/skills/x/skill.md error skill/file-name',
    ],
  );
  assert.deepEqual(findings.filter((f) => f.message.includes('Claude Code')), []);
  assert.equal(
    findings.find((f) => f.id === 'skill/name' && f.message.startsWith('No name'))?.message,
    'No name; the Agent Skills spec and GitHub Copilot require one',
  );
});

test('messages describe Claude Code only for skills that Claude Code loads', () => {
  const kinds: Record<string, string> = {
    colon: '---\nname: colon\ndescription: Use when: asked\n---\n',
    late: `\n${skill('late')}`,
    broken: `---\nname: broken\ndescription: "${description}\n---\n`,
    unknown: skill('unknown', 'version: 2\n'),
  };
  const loadedByClaudeCode = { '.claude': true, '.agents': false, '.github': false, claude: true, portable: false, dual: true };
  const files: Record<string, string> = {
    'claude/.claude-plugin/plugin.json': '{"name": "claude"}',
    'portable/plugin.json': '{"name": "portable"}',
    'dual/.claude-plugin/plugin.json': '{"name": "dual"}',
    'dual/plugin.json': '{"name": "dual"}',
  };
  for (const base of Object.keys(loadedByClaudeCode)) {
    for (const [kind, content] of Object.entries(kinds)) files[`${base}/skills/${kind}/SKILL.md`] = content;
  }

  const root = tree(files);
  const findings = checkSkills(discover(root)).filter((f) => f.id !== 'skill/non-portable-field');
  for (const [base, claudeCode] of Object.entries(loadedByClaudeCode)) {
    for (const kind of Object.keys(kinds)) {
      const here = findings.filter((f) => relative(root, f.path).split(sep).join('/').startsWith(`${base}/skills/${kind}/`));
      assert.ok(here.length > 0, `${base} ${kind} has a finding`);
      assert.equal(here.some((f) => f.message.includes('Claude Code')), claudeCode, `${base} ${kind}`);
    }
  }
  assert.equal(
    findings.find((f) => f.path === join(root, '.github/skills/colon/SKILL.md') && f.id === 'skill/frontmatter')?.message,
    'The "description" value has an unquoted ": "; lenient tools accept it, strict YAML parsers reject it',
  );
});

test('a Copilot skill given as a single file is still checked as a Copilot skill', () => {
  assert.deepEqual(
    check({ '.github/skills/x/SKILL.md': skill('y', 'hooks: {}\n') }, '.github/skills/x/SKILL.md'),
    ['.github/skills/x/SKILL.md:2 warning skill/name-mismatch', '.github/skills/x/SKILL.md:4 warning skill/non-portable-field'],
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
  assert.deepEqual(
    findings.map((f) => f.fix),
    [undefined, 'use "reference.md"', undefined, 'use "scripts/run.py"', undefined],
  );
});

test('a case fix in a skill keeps the link anchor or query, and is omitted when an escape makes it uncertain', () => {
  const root = tree({
    '.claude/skills/refs/SKILL.md': skill(
      'refs',
      '',
      ['[anchor](Reference.md#usage)', '[plain](Reference.md)', '[query](Reference.md?raw=1)', '[escaped](Ref\\_x.md#a)', ''].join('\n'),
    ),
    '.claude/skills/refs/reference.md': '',
    '.claude/skills/refs/ref_x.md': '',
  });
  assert.deepEqual(
    checkSkills(discover(root)).map((f) => `${f.line} ${f.id}${f.fix ? ` | fix: ${f.fix}` : ''}`),
    [
      '5 skill/missing-file | fix: use "reference.md#usage"',
      '6 skill/missing-file | fix: use "reference.md"',
      '7 skill/missing-file | fix: use "reference.md?raw=1"',
      '8 skill/missing-file',
    ],
  );
});

test('a backslash reference gets a fix only when the forward-slash path exists inside the skill folder', () => {
  const long = `${'d'.repeat(60)}\\file.md`;
  const root = tree({
    '.claude/skills/refs/SKILL.md': skill(
      'refs',
      '',
      [
        '[ok](docs\\guide.md)',
        '[gone](docs\\gone.md)',
        '[up](..\\shared.md)',
        `[long](${long})`,
        '[anchor](docs\\guide.md#usage)',
        '[query](docs\\guide.md?raw=1)',
        '',
      ].join('\n'),
    ),
    '.claude/skills/refs/docs/guide.md': '',
    [`.claude/skills/refs/${long.replace(/\\/g, '/')}`]: '',
    '.claude/skills/shared.md': '',
  });
  assert.deepEqual(
    checkSkills(discover(root)).map((f) => `${f.line} ${f.id}${f.fix ? ` | fix: ${f.fix}` : ''}`),
    [
      '5 skill/reference-path | fix: use "docs/guide.md"',
      '6 skill/reference-path',
      '7 skill/reference-path',
      '8 skill/reference-path',
      '9 skill/reference-path',
      '10 skill/reference-path',
    ],
  );
  assert.deepEqual(
    checkSkills(discover(join(root, '.claude/skills/refs/SKILL.md'))).map((f) => f.fix),
    [undefined, undefined, undefined, undefined, undefined, undefined],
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
  assert.equal(checkSkills(discover(tree(files)))[0].fix, 'rename it to SKILL.md');
  assert.deepEqual(check(files, '.claude/skills/x/skill.md'), []);

  const root = tree({ '.claude/skills/x/SKILL.md': skill('x') });
  const discovery = discover(root);
  discovery.files.push({ family: 'skill', path: join(root, '.claude/skills/x/skill.md'), location: '.claude', nearMiss: true });
  assert.deepEqual(checkSkills(discovery), []);
});
