import assert from 'node:assert/strict';
import { relative, sep } from 'node:path';
import { test } from 'node:test';
import { checkAgents } from '../src/checks/agents.js';
import { discover } from '../src/discover.js';
import { tree } from './tree.js';

const agent = (name: string, extra = '') => `---\nname: ${name}\ndescription: Reviews code. Use after edits.\n${extra}---\nYou review code.\n`;
const claudePlugin = { 'p/.claude-plugin/plugin.json': '{"name": "p"}' };

function check(files: Record<string, string>): string[] {
  const root = tree(files);
  return checkAgents(discover(root))
    .map((f) => `${relative(root, f.path).split(sep).join('/')}${f.line ? `:${f.line}` : ''} ${f.label} ${f.id}`)
    .sort();
}

test('valid agents, documentation files, and legitimate overrides produce no findings', () => {
  const findings = check({
    '.claude/agents/reviewer.md': agent(
      'reviewer',
      'tools: Read, Grep\nmodel: some-future-model\npermissionMode: plan\nmemory: project\neffort: high\nisolation: worktree\ncolor: teal\nautoCompactWindow: 200000\nbackground: true\nmaxTurns: 5\nomitClaudeMd: true\nhooks: {}\nexperimental:\n  cacheTtl: 1h\n',
    ),
    '.claude/agents/README.md': '# Notes about our agents\n',
    '.claude/agents/notes.md': '---\ntitle: Notes\n---\n',
    '.claude/agents/divider.md': '---\n# Agent notes\nThese agents review code.\n---\nMore notes.\n',
    '.claude/agents/late-divider.md': '\n---\nNotes below a divider.\n',
    '.claude/agents/open-divider.md': '---\nNotes under a rule that is never closed.\n',
    '.claude/agents/prose.md': '---\nSee: the guide: here\n\tindented\n---\n',
    '.claude/agents/list.md': '---\n- a\n---\n',
    '.claude/agents/colon.md': '---\nname: colon\ndescription: Use when: the user asks\n---\n',
    'packages/app/.claude/agents/reviewer.md': agent('reviewer'),
    ...claudePlugin,
    'p/agents/reviewer.md': agent('reviewer', 'disallowedTools: [Write, Edit]\n'),
    'p/agents/unnamed.md': '---\ndescription: Helps.\n---\n',
    'p/agents/sub/reviewer.md': agent('reviewer'),
  });
  assert.deepEqual(findings, []);
});

test('broken frontmatter skips project agents and strips plugin agents of their fields', () => {
  assert.deepEqual(
    check({
      '.claude/agents/late.md': '\n---\nname: late\n---\n',
      '.claude/agents/quote.md': '---\nname: quote\ndescription: "open\n---\n',
      '.claude/agents/open.md': '---\nname: open\n',
      '.claude/agents/tools.md': '---\ntools: Read\n  bad: indent\n---\n',
      ...claudePlugin,
      'p/agents/late.md': '\n---\nname: late\n---\n',
      'p/agents/quote.md': '---\nname: quote\ndescription: "open\n---\n',
      'p/agents/notes.md': '# Notes kept beside the agents\n',
    }),
    [
      '.claude/agents/late.md:2 error agent/frontmatter',
      '.claude/agents/open.md:1 error agent/frontmatter',
      '.claude/agents/quote.md:3 error agent/frontmatter',
      '.claude/agents/tools.md:2 error agent/frontmatter',
      'p/agents/late.md:2 warning agent/frontmatter',
      'p/agents/notes.md:1 warning agent/frontmatter',
      'p/agents/quote.md:3 error agent/frontmatter',
    ],
  );
});

test('name and description problems are errors for project agents and warnings for plugin agents', () => {
  assert.deepEqual(
    check({
      '.claude/agents/no-name.md': '---\ndescription: Reviews code.\n---\n',
      '.claude/agents/colon.md': agent('team:reviewer'),
      '.claude/agents/dash.md': agent('-reviewer'),
      '.claude/agents/long.md': agent('a'.repeat(257)),
      '.claude/agents/no-description.md': '---\nname: x\n---\n',
      '.claude/agents/empty-description.md': '---\nname: y\ndescription: ""\n---\n',
      ...claudePlugin,
      'p/agents/colon.md': agent('team:reviewer'),
      'p/agents/no-description.md': '---\nname: z\n---\n',
    }),
    [
      '.claude/agents/colon.md:2 error agent/name',
      '.claude/agents/dash.md:2 error agent/name',
      '.claude/agents/empty-description.md:3 error agent/description',
      '.claude/agents/long.md:2 error agent/name',
      '.claude/agents/no-description.md:1 error agent/description',
      '.claude/agents/no-name.md:1 error agent/name',
      'p/agents/colon.md:2 warning agent/name',
      'p/agents/no-description.md:1 warning agent/description',
    ],
  );
});

test('flags undocumented values, unknown fields, and specifiers in disallowedTools', () => {
  assert.deepEqual(
    check({
      '.claude/agents/values.md': agent(
        'values',
        'tools: 5\npermissionMode: yolo\nmemory: team\neffort: extreme\nisolation: container\nautoCompactWindow: 200k\n',
      ),
      '.claude/agents/typo.md': agent('typo', 'tool: Read\ndisallowed-tools: Write\n'),
      '.claude/agents/specifier.md': agent('specifier', 'disallowedTools: Read, Bash(git push *)\n'),
    }),
    [
      '.claude/agents/specifier.md:4 warning agent/disallowed-tools',
      '.claude/agents/typo.md:4 warning agent/unknown-field',
      '.claude/agents/typo.md:5 warning agent/unknown-field',
      '.claude/agents/values.md:4 warning agent/field-value',
      '.claude/agents/values.md:5 warning agent/field-value',
      '.claude/agents/values.md:6 warning agent/field-value',
      '.claude/agents/values.md:7 warning agent/field-value',
      '.claude/agents/values.md:8 warning agent/field-value',
      '.claude/agents/values.md:9 warning agent/field-value',
    ],
  );
});

test('field typos and undocumented values name the value and suggest a fix only when it is unambiguous', () => {
  const root = tree({
    '.claude/agents/typo.md': agent('typo', 'tool: Read\ndisallowed-tools: Write\nversion: 2\n'),
    '.claude/agents/scoped.md': agent('scoped', 'tool: Read\ndisallowedTools: Write\n'),
    '.claude/agents/values.md': agent('values', 'permissionMode: yolo\nmemory: Project\neffort: 3\n'),
  });
  const lines = checkAgents(discover(root))
    .map((f) => `${relative(root, f.path).split(sep).join('/')}:${f.line} ${f.message}${f.fix ? ` | fix: ${f.fix}` : ''}`)
    .sort();
  assert.deepEqual(lines, [
    '.claude/agents/scoped.md:4 "tool" is not a documented subagent field, so Claude Code ignores it | fix: did you mean "tools"?',
    '.claude/agents/typo.md:4 "tool" is not a documented subagent field, so Claude Code ignores it and the agent can use every tool | fix: did you mean "tools"?',
    '.claude/agents/typo.md:5 "disallowed-tools" is not a documented subagent field, so Claude Code ignores it | fix: did you mean "disallowedTools"?',
    '.claude/agents/typo.md:6 "version" is not a documented subagent field, so Claude Code ignores it',
    '.claude/agents/values.md:4 permissionMode "yolo" is not a documented value | fix: use one of default, acceptEdits, auto, dontAsk, bypassPermissions, plan, manual',
    '.claude/agents/values.md:5 memory "Project" is not a documented value | fix: did you mean "project"?',
    '.claude/agents/values.md:6 effort "3" is not a documented value | fix: use one of low, medium, high, xhigh, max',
  ]);
});

test('tool and window values are shown when they are scalars, and disallowedTools specifiers point to permission rules', () => {
  const root = tree({
    '.claude/agents/limits.md': agent('limits', 'tools: 5\ndisallowedTools: Read, Bash(git push *)\nautoCompactWindow: 200k\n'),
    '.claude/agents/map.md': agent('map', 'tools:\n  Read: true\n'),
  });
  const lines = checkAgents(discover(root))
    .map((f) => `${relative(root, f.path).split(sep).join('/')}:${f.line} ${f.message}${f.fix ? ` | fix: ${f.fix}` : ''}`)
    .sort();
  assert.deepEqual(lines, [
    '.claude/agents/limits.md:4 tools "5" is not a comma-separated string or a list of tool names',
    '.claude/agents/limits.md:5 "Bash(git push *)" removes the whole tool, not only matching commands | fix: to block only matching commands, use a permissions.deny rule instead',
    '.claude/agents/limits.md:6 autoCompactWindow "200k" is not a whole number from 100000 to 1000000, so Claude Code ignores it',
    '.claude/agents/map.md:4 tools is not a comma-separated string or a list of tool names',
  ]);
});

test('plugin agents, including dual-manifest plugins, report fields Claude Code ignores there once', () => {
  assert.deepEqual(
    check({
      ...claudePlugin,
      'p/agents/ignored.md': agent('ignored', 'permissionMode: yolo\nhooks: {}\nmcpServers: [x]\ninitialPrompt: Hi\n'),
      'dual/.claude-plugin/plugin.json': '{"name": "dual"}',
      'dual/plugin.json': '{"name": "dual"}',
      'dual/agents/hooked.md': agent('hooked', 'hooks: {}\n'),
    }),
    [
      'dual/agents/hooked.md:4 warning agent/plugin-ignored-field',
      'p/agents/ignored.md:4 warning agent/plugin-ignored-field',
      'p/agents/ignored.md:5 warning agent/plugin-ignored-field',
      'p/agents/ignored.md:6 warning agent/plugin-ignored-field',
      'p/agents/ignored.md:7 warning agent/plugin-ignored-field',
    ],
  );
});

test('duplicate names collide only within one agents tree, or one plugin agents folder', () => {
  const root = tree({
    '.claude/agents/a.md': agent('reviewer'),
    '.claude/agents/team/b.md': agent('reviewer'),
    'packages/app/.claude/agents/c.md': agent('reviewer'),
    ...claudePlugin,
    'p/agents/x.md': agent('helper'),
    'p/agents/y.md': agent('helper'),
    'p/agents/sub/z.md': agent('helper'),
  });
  const findings = checkAgents(discover(root));
  assert.deepEqual(
    findings.map((f) => `${relative(root, f.path).split(sep).join('/')}:${f.line} ${f.label} ${f.id}`),
    ['.claude/agents/team/b.md:2 error agent/duplicate-name', 'p/agents/y.md:2 warning agent/duplicate-name'],
  );
  assert.equal(findings[0].message, 'name "reviewer" is also declared in "a.md"; Claude Code loads only one of them');
});
