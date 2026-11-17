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
    '.claude/agents/scoped.md:4 Unknown field "tool". Claude Code ignores it | fix: did you mean "tools"?',
    '.claude/agents/typo.md:4 Unknown field "tool". Claude Code ignores it, so the agent can use every tool | fix: did you mean "tools"?',
    '.claude/agents/typo.md:5 Unknown field "disallowed-tools". Claude Code ignores it | fix: did you mean "disallowedTools"?',
    '.claude/agents/typo.md:6 Unknown field "version". Claude Code ignores it',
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

const copilot = (name = 'Reviewer', extra = '', body = 'You review code.\n') =>
  `---\nname: ${name}\ndescription: Reviews code. Use after edits.\n${extra}---\n${body}`;
const agentPlugin = { 'ap/plugin.json': '{"$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json", "name": "ap"}' };
const exactPrompt = [...Array(299).fill('x'.repeat(99)), 'x'.repeat(100)].join('\n');

test('valid Copilot agents, with every documented field and names Claude Code would reject, produce no findings', () => {
  const everything = [
    'tools: ["read", "search", "github/*"]',
    'target: github-copilot',
    'model: gpt-5',
    'model-policy: preferred',
    'reasoning-effort: high',
    'skills: [review]',
    'deferred-tool-loading: true',
    'strict-tools-list: true',
    'include-custom-instructions: false',
    'user-invocable: true',
    'disable-model-invocation: false',
    'mcp-servers:\n  docs:\n    type: local\n    command: docs-server',
    'metadata:\n  team: platform',
    'argument-hint: a file',
    'agents: ["*"]',
    'handoffs: []',
    'hooks: {}',
    'github:\n  toolsets: [issues]',
    'advancedOptions: {}',
    'future-field: 1',
  ].join('\n');
  assert.deepEqual(
    check({
      '.github/agents/reviewer.agent.md': copilot('Reviewer', `${everything}\n`),
      '.github/agents/claude-tools.agent.md': copilot('Tools', 'tools: Read, Grep, Bash\n'),
      '.github/agents/colon.agent.md': copilot('team:reviewer'),
      '.github/agents/dash.agent.md': copilot('-reviewer'),
      '.github/agents/long.agent.md': copilot('a'.repeat(300)),
      '.github/agents/same-1.agent.md': copilot('Same'),
      '.github/agents/same-2.agent.md': copilot('Same'),
      '.github/agents/no-name.agent.md': '---\ndescription: Helps.\n---\n',
      '.github/agents/plain.md': copilot('Plain'),
      '.github/agents/team/nested.agent.md': copilot('Nested', 'tools: []\n'),
      '.github/agents/README.md': '# Notes about our agents\n',
      '.github/agents/notes.md': '---\ntitle: Notes\n---\n',
      '.github/agents/divider.md': '---\n# Agent notes\nThese agents review code.\n---\nMore notes.\n',
      '.github/agents/late-divider.md': '\n---\nNotes below a divider.\n',
      '.github/agents/prose.md': '---\nSee: the guide: here\n\tindented\n---\n',
      ...agentPlugin,
      'ap/com.github.copilot/agents/auditor.agent.md': copilot('auditor', 'tools: ["read", "search"]\nstrict-tools-list: true\ninclude-custom-instructions: false\n'),
      'ap/com.github.copilot/agents/notes.md': '# Not an agent file\n',
    }),
    [],
  );
});

test('Claude Code name, duplicate-name, tool, and plugin rules do not apply to Copilot agents, and still apply to Claude agents', () => {
  assert.deepEqual(
    check({
      '.github/agents/a.agent.md': copilot('reviewer', 'disallowedTools: Read, Bash(git push *)\nmaxTurns: 5\nmemory: project\npermissionMode: plan\ninitialPrompt: Hi\n'),
      '.github/agents/b.agent.md': copilot('reviewer'),
      ...agentPlugin,
      'ap/com.github.copilot/agents/c.agent.md': copilot('reviewer', 'permissionMode: plan\nhooks: {}\ninitialPrompt: Hi\n'),
      'ap/com.github.copilot/agents/d.agent.md': copilot('reviewer'),
      '.claude/agents/x.md': agent('reviewer'),
      '.claude/agents/y.md': agent('reviewer'),
    }),
    ['.claude/agents/y.md:2 error agent/duplicate-name'],
  );
});

test('broken Copilot frontmatter and missing descriptions are warnings; Markdown notes in the folder stay unchecked', () => {
  assert.deepEqual(
    check({
      '.github/agents/late.agent.md': '\n---\nname: late\ndescription: Reviews code.\n---\n',
      '.github/agents/quote.agent.md': '---\nname: quote\ndescription: "open\n---\n',
      '.github/agents/open.agent.md': '---\nname: open\n',
      '.github/agents/list.agent.md': '---\n- a\n---\n',
      '.github/agents/none.agent.md': '# No frontmatter\n',
      '.github/agents/no-description.agent.md': '---\nname: x\n---\nBody\n',
      '.github/agents/empty-description.agent.md': '---\nname: y\ndescription: ""\n---\n',
      '.github/agents/number-description.agent.md': '---\nname: z\ndescription: 5\n---\n',
      '.github/agents/broken.md': '---\nname: broken\ndescription: "open\n---\n',
      '.github/agents/late-notes.md': '\n---\nname: late\n---\n',
      '.github/agents/prose.md': '---\nSee: the guide: here\n\tindented\n---\n',
      ...agentPlugin,
      'ap/com.github.copilot/agents/quote.agent.md': '---\nname: quote\ndescription: "open\n---\n',
      'ap/com.github.copilot/agents/no-description.agent.md': '---\nname: x\n---\n',
    }),
    [
      '.github/agents/broken.md:3 warning agent/frontmatter',
      '.github/agents/empty-description.agent.md:3 warning agent/description',
      '.github/agents/late-notes.md:2 warning agent/frontmatter',
      '.github/agents/late.agent.md:2 warning agent/frontmatter',
      '.github/agents/list.agent.md:2 warning agent/frontmatter',
      '.github/agents/no-description.agent.md:1 warning agent/description',
      '.github/agents/none.agent.md:1 warning agent/frontmatter',
      '.github/agents/number-description.agent.md:3 warning agent/description',
      '.github/agents/open.agent.md:1 warning agent/frontmatter',
      '.github/agents/quote.agent.md:3 warning agent/frontmatter',
      'ap/com.github.copilot/agents/no-description.agent.md:1 warning agent/description',
      'ap/com.github.copilot/agents/quote.agent.md:3 warning agent/frontmatter',
    ],
  );
});

test('Copilot unknown fields are reported only when they look like typos; documented values are checked', () => {
  const root = tree({
    '.github/agents/typo.agent.md': copilot('Typo', 'tool: read\nuser-invokable: false\nfuture-field: 1\nversion: 2\nmcpServers: {}\n'),
    '.github/agents/scoped.agent.md': copilot('Scoped', 'tools: read\ntool: x\n'),
    '.github/agents/values.agent.md': copilot('Values', 'tools: 5\ntarget: github-copilots\nmodel-policy: demanded\n'),
    '.github/agents/map.agent.md': copilot('Map', 'tools:\n  read: true\n'),
  });
  const lines = checkAgents(discover(root))
    .map((f) => `${relative(root, f.path).split(sep).join('/')}:${f.line} ${f.message}${f.fix ? ` | fix: ${f.fix}` : ''}`)
    .sort();
  assert.deepEqual(lines, [
    '.github/agents/map.agent.md:4 tools is not a comma-separated string or a list of tool names',
    '.github/agents/scoped.agent.md:5 Unknown field "tool"; GitHub Copilot does not document it | fix: did you mean "tools"?',
    '.github/agents/typo.agent.md:4 Unknown field "tool"; GitHub Copilot does not document it, so the agent can use every tool | fix: did you mean "tools"?',
    '.github/agents/typo.agent.md:5 Unknown field "user-invokable"; GitHub Copilot does not document it | fix: did you mean "user-invocable"?',
    '.github/agents/typo.agent.md:8 Unknown field "mcpServers"; GitHub Copilot does not document it | fix: did you mean "mcp-servers"?',
    '.github/agents/values.agent.md:4 tools "5" is not a comma-separated string or a list of tool names',
    '.github/agents/values.agent.md:5 target "github-copilots" is not a documented value | fix: did you mean "github-copilot"?',
    '.github/agents/values.agent.md:6 model-policy "demanded" is not a documented value | fix: use one of preferred, required',
  ]);
});

test('the cloud agent file-name and prompt limits apply to .github/agents only, and count characters, not UTF-16 units', () => {
  assert.deepEqual(
    check({
      '.github/agents/big.agent.md': copilot('Big', '', `${exactPrompt}x`),
      '.github/agents/exact.agent.md': copilot('Exact', '', exactPrompt),
      '.github/agents/emoji.agent.md': copilot('Emoji', '', '😀'.repeat(30000)),
      '.github/agents/my agent.agent.md': copilot('Spaced'),
      '.github/agents/café.agent.md': copilot('Cafe'),
      '.github/agents/plus+sign.md': copilot('Plus'),
      '.github/agents/ok_Name-1.2.agent.md': copilot('Ok'),
      '.github/agents/README notes.md': '# Notes\n',
      ...agentPlugin,
      'ap/com.github.copilot/agents/big agent.agent.md': copilot('Big', '', `${exactPrompt}x`),
    }),
    [
      '.github/agents/big.agent.md warning agent/prompt-length',
      '.github/agents/café.agent.md warning agent/file-name',
      '.github/agents/my agent.agent.md warning agent/file-name',
      '.github/agents/plus+sign.md warning agent/file-name',
    ],
  );
});

test('line endings and a byte-order mark change neither Copilot findings nor the prompt length', () => {
  const files = {
    '.github/agents/a.agent.md': copilot('A', 'tool: read\ntarget: nowhere\n', exactPrompt),
    '.github/agents/b.agent.md': copilot('B', '', `${exactPrompt}x`),
    '.github/agents/c.agent.md': '---\nname: c\n---\n',
  };
  const windows = Object.fromEntries(Object.entries(files).map(([path, text]) => [path, `﻿${text.replace(/\n/g, '\r\n')}`]));
  const expected = [
    '.github/agents/a.agent.md:4 warning agent/unknown-field',
    '.github/agents/a.agent.md:5 warning agent/field-value',
    '.github/agents/b.agent.md warning agent/prompt-length',
    '.github/agents/c.agent.md:1 warning agent/description',
  ];
  assert.deepEqual(check(files), expected);
  assert.deepEqual(check(windows), expected);
});
