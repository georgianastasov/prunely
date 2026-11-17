import { readFileSync } from 'node:fs';
import { basename, dirname, relative, sep } from 'node:path';
import type { DiscoveredFile, Discovery } from '../discover.js';
import { closest, quote, type Finding, type Label } from '../finding.js';
import { parseFrontmatter, splitLines, type Field, type Frontmatter } from '../parse.js';

type Agent = Extract<DiscoveredFile, { family: 'agent' }>;
type Report = (label: Label, id: string, message: string, line?: number, fix?: string) => void;

interface NamedAgent {
  agent: Agent;
  name: string;
  line: number;
}

const documentedFields = new Set([
  'name',
  'description',
  'tools',
  'disallowedTools',
  'model',
  'permissionMode',
  'maxTurns',
  'autoCompactWindow',
  'skills',
  'mcpServers',
  'hooks',
  'memory',
  'background',
  'omitClaudeMd',
  'effort',
  'isolation',
  'color',
  'initialPrompt',
  'experimental',
]);
const pluginIgnoredFields = new Set(['permissionMode', 'hooks', 'mcpServers', 'initialPrompt']);
const copilotFields = new Set([
  'name',
  'description',
  'target',
  'tools',
  'model',
  'model-policy',
  'reasoning-effort',
  'skills',
  'deferred-tool-loading',
  'strict-tools-list',
  'include-custom-instructions',
  'github',
  'user-invocable',
  'disable-model-invocation',
  'infer',
  'mcp-servers',
  'metadata',
  'argument-hint',
  'handoffs',
  'agents',
  'hooks',
  'advancedOptions',
]);
const copilotValues: [string, string[]][] = [
  ['target', ['vscode', 'github-copilot']],
  ['model-policy', ['preferred', 'required']],
];
const copilotPromptLimit = 30000;
const copilotFileName = /^[A-Za-z0-9._-]+$/;
const allowedValues: [string, string[]][] = [
  ['permissionMode', ['default', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions', 'plan', 'manual']],
  ['memory', ['user', 'project', 'local']],
  ['effort', ['low', 'medium', 'high', 'xhigh', 'max']],
  ['isolation', ['worktree']],
];

export function checkAgents(discovery: Discovery): Finding[] {
  const findings: Finding[] = [];
  const named: NamedAgent[] = [];
  for (const file of discovery.files) {
    if (file.family !== 'agent') continue;
    const report: Report = (label, id, message, line, fix) => {
      findings.push({ path: file.path, line, label, id, message, fix });
    };
    const name = checkAgent(file, report);
    if (name) named.push({ agent: file, ...name });
  }
  return [...findings, ...duplicateNames(named)];
}

function checkAgent(agent: Agent, report: Report): { name: string; line: number } | undefined {
  if (agent.location === '.github' || agent.location === 'copilot-plugin') {
    checkCopilotAgent(agent, report);
    return undefined;
  }
  const plugin = agent.location === 'plugin';
  const text = readFileSync(agent.path, 'utf8');
  const frontmatter = parseFrontmatter(text);
  const broken = frontmatter.status === 'none' ? frontmatter.delimiterLine !== undefined : frontmatter.status !== 'ok';
  if (broken && !plugin && !setsAgentField(text, documentedFields)) return undefined;

  if (frontmatter.status === 'none') {
    const { delimiterLine } = frontmatter;
    if (delimiterLine && !plugin) {
      report('error', 'agent/frontmatter', 'Frontmatter must start on line 1; Claude Code treats the file as documentation and skips it', delimiterLine);
    } else if (delimiterLine) {
      report('warning', 'agent/frontmatter', 'Frontmatter must start on line 1; Claude Code loads this plugin file as an agent named after the file, with no fields', delimiterLine);
    } else if (plugin) {
      report('warning', 'agent/frontmatter', 'No frontmatter; Claude Code still loads this plugin file as an agent named after the file', 1);
    }
    return undefined;
  }

  if (frontmatter.status !== 'ok') {
    const { problem, line } = frontmatterProblem(frontmatter);
    const consequence = plugin ? 'Claude Code loads this plugin agent with every field ignored, including tools' : 'Claude Code skips this agent';
    report('error', 'agent/frontmatter', `Frontmatter ${problem}; ${consequence}`, line);
    return undefined;
  }

  const { fields } = frontmatter;
  const name = fields.get('name');
  if (!name && !plugin) {
    if ([...fields.keys()].some((key) => documentedFields.has(key))) {
      report('error', 'agent/name', 'No name; Claude Code treats the file as documentation and skips it', 1);
    }
    return undefined;
  }

  const label: Label = plugin ? 'warning' : 'error';
  const nameProblem = name && invalidName(name.value);
  if (name && nameProblem) report(label, 'agent/name', plugin ? nameProblem : `${nameProblem}; Claude Code skips this agent`, name.line);

  const description = fields.get('description');
  if (typeof description?.value !== 'string' || description.value.trim() === '') {
    const message = plugin
      ? 'No description; Claude uses it to decide when to delegate to this agent'
      : 'No description; Claude Code skips this agent';
    report(label, 'agent/description', message, description?.line ?? 1);
  }

  checkFields(fields, plugin, report);
  return name && !nameProblem && typeof name.value === 'string' ? { name: name.value, line: name.line } : undefined;
}

function frontmatterProblem(frontmatter: Exclude<Frontmatter, { status: 'none' | 'ok' }>): { problem: string; line: number } {
  if (frontmatter.status === 'invalid') return { problem: `YAML does not parse (${frontmatter.message})`, line: frontmatter.line };
  if (frontmatter.status === 'unclosed') return { problem: 'has no closing ---', line: 1 };
  return { problem: 'is not a set of key: value fields', line: 2 };
}

function setsAgentField(text: string, fields: Set<string>): boolean {
  const lines = splitLines(text);
  const start = lines.findIndex((line) => line.trim() !== '');
  for (let i = start + 1; i < lines.length && !/^---[ \t]*$/.test(lines[i]); i++) {
    if (fields.has(/^([\w-]+)[ \t]*:/.exec(lines[i])?.[1] ?? '')) return true;
  }
  return false;
}

function checkCopilotAgent(agent: Agent, report: Report): void {
  const file = basename(agent.path);
  const text = readFileSync(agent.path, 'utf8');
  const frontmatter = parseFrontmatter(text);
  if (!file.endsWith('.agent.md') && !declaresCopilotAgent(text, frontmatter)) return;

  // Both limits are documented for the Copilot cloud agent, which reads repository agents but not plugin agents.
  const cloudAgent = agent.location === '.github';
  if (cloudAgent && !copilotFileName.test(file)) {
    report('warning', 'agent/file-name', `File name ${quote(file)} uses characters other than . - _ a-z A-Z 0-9; Copilot cloud agent allows only those in agent file names`);
  }

  if (frontmatter.status === 'none') {
    const { delimiterLine } = frontmatter;
    const message = delimiterLine ? 'Frontmatter must start on line 1' : 'No frontmatter; a Copilot custom agent needs YAML frontmatter with a description';
    report('warning', 'agent/frontmatter', message, delimiterLine ?? 1);
    return;
  }
  if (frontmatter.status !== 'ok') {
    const { problem, line } = frontmatterProblem(frontmatter);
    report('warning', 'agent/frontmatter', `Frontmatter ${problem}`, line);
    return;
  }

  const { fields } = frontmatter;
  const description = fields.get('description');
  if (typeof description?.value !== 'string' || description.value.trim() === '') {
    report('warning', 'agent/description', 'No description; GitHub Copilot requires one', description?.line ?? 1);
  }
  checkCopilotFields(fields, report);

  if (cloudAgent) {
    const length = [...splitLines(text).slice(frontmatter.bodyLine - 1).join('\n').trim()].length;
    if (length > copilotPromptLimit) {
      report('warning', 'agent/prompt-length', `The prompt is ${length} characters; Copilot cloud agent allows at most ${copilotPromptLimit}`);
    }
  }
}

function declaresCopilotAgent(text: string, frontmatter: Frontmatter): boolean {
  if (frontmatter.status === 'ok') return [...frontmatter.fields.keys()].some((key) => copilotFields.has(key));
  if (frontmatter.status === 'none' && frontmatter.delimiterLine === undefined) return false;
  return setsAgentField(text, copilotFields);
}

// Copilot's schema changes often and its documentation does not say how unknown keys are handled, so only likely typos are reported.
function checkCopilotFields(fields: Map<string, Field>, report: Report): void {
  for (const [key, field] of fields) {
    const suggestion = copilotFields.has(key) ? undefined : closest(key, copilotFields);
    if (!suggestion) continue;
    const allTools = suggestion === 'tools' && !fields.has('tools');
    report(
      'warning',
      'agent/unknown-field',
      `Unknown field ${quote(key)}; GitHub Copilot does not document it${allTools ? ', so the agent can use every tool' : ''}`,
      field.line,
      `did you mean ${quote(suggestion)}?`,
    );
  }

  const tools = fields.get('tools');
  const list = tools?.value;
  if (tools && !(typeof list === 'string' || (Array.isArray(list) && list.every((item) => typeof item === 'string')))) {
    report('warning', 'agent/field-value', `tools${shown(list)} is not a comma-separated string or a list of tool names`, tools.line);
  }

  for (const [key, allowed] of copilotValues) {
    const field = fields.get(key);
    if (!field || (typeof field.value === 'string' && allowed.includes(field.value))) continue;
    const suggestion = typeof field.value === 'string' ? closest(field.value, allowed) : undefined;
    report(
      'warning',
      'agent/field-value',
      `${key}${shown(field.value)} is not a documented value`,
      field.line,
      suggestion ? `did you mean ${quote(suggestion)}?` : `use one of ${allowed.join(', ')}`,
    );
  }
}

function invalidName(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.trim() === '') return 'name must be a non-empty string';
  const length = [...value].length;
  if (length > 256) return `name is ${length} characters; the limit is 256`;
  if (value.includes(':')) return `name ${quote(value)} contains ":", which is reserved for plugin-scoped names`;
  if (value.startsWith('-')) return `name ${quote(value)} must not start with "-"`;
}

function checkFields(fields: Map<string, Field>, plugin: boolean, report: Report): void {
  for (const [key, field] of fields) {
    if (!documentedFields.has(key)) {
      const suggestion = closest(key, documentedFields);
      const allTools = suggestion === 'tools' && !fields.has('tools') && !fields.has('disallowedTools');
      report(
        'warning',
        'agent/unknown-field',
        `Unknown field ${quote(key)}. Claude Code ignores it${allTools ? ', so the agent can use every tool' : ''}`,
        field.line,
        suggestion && `did you mean ${quote(suggestion)}?`,
      );
    } else if (plugin && pluginIgnoredFields.has(key)) {
      report('warning', 'agent/plugin-ignored-field', `${quote(key)} is ignored in plugin agents`, field.line);
    }
  }

  for (const key of ['tools', 'disallowedTools']) {
    const field = fields.get(key);
    const value = field?.value;
    if (field && !(typeof value === 'string' || (Array.isArray(value) && value.every((item) => typeof item === 'string')))) {
      report('warning', 'agent/field-value', `${key}${shown(value)} is not a comma-separated string or a list of tool names`, field.line);
    }
  }

  for (const [key, allowed] of allowedValues) {
    const field = fields.get(key);
    if (!field || (plugin && pluginIgnoredFields.has(key))) continue;
    const { value } = field;
    if (typeof value === 'string' && allowed.includes(value)) continue;
    const suggestion = typeof value === 'string' ? closest(value, allowed) : undefined;
    report(
      'warning',
      'agent/field-value',
      `${key}${shown(value)} is not a documented value`,
      field.line,
      suggestion ? `did you mean ${quote(suggestion)}?` : `use one of ${allowed.join(', ')}`,
    );
  }

  const window = fields.get('autoCompactWindow');
  const size = window?.value;
  if (window && !(typeof size === 'number' && Number.isInteger(size) && size >= 100_000 && size <= 1_000_000)) {
    report('warning', 'agent/field-value', `autoCompactWindow${shown(size)} is not a whole number from 100000 to 1000000, so Claude Code ignores it`, window.line);
  }

  const disallowed = fields.get('disallowedTools');
  const value = disallowed?.value;
  const entries: unknown[] = typeof value === 'string' ? value.split(',') : Array.isArray(value) ? value : [];
  const specifier = entries.find((entry): entry is string => typeof entry === 'string' && entry.includes('('));
  if (disallowed && specifier) {
    report(
      'warning',
      'agent/disallowed-tools',
      `${quote(specifier.trim())} removes the whole tool, not only matching commands`,
      disallowed.line,
      'to block only matching commands, use a permissions.deny rule instead',
    );
  }
}

function shown(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? ` ${quote(String(value))}` : '';
}

function duplicateNames(named: NamedAgent[]): Finding[] {
  const first = new Map<string, NamedAgent>();
  const findings: Finding[] = [];
  for (const entry of named) {
    const scope = agentScope(entry.agent);
    const key = `${scope}\0${entry.name}`;
    const original = first.get(key);
    if (!original) {
      first.set(key, entry);
      continue;
    }
    const plugin = entry.agent.location === 'plugin';
    const other = quote(relative(scope, original.agent.path).split(sep).join('/'));
    findings.push({
      path: entry.agent.path,
      line: entry.line,
      label: plugin ? 'warning' : 'error',
      id: 'agent/duplicate-name',
      message: `name ${quote(entry.name)} is also declared in ${other}${plugin ? '' : '; Claude Code loads only one of them'}`,
    });
  }
  return findings;
}

function agentScope(agent: Agent): string {
  if (agent.location === 'plugin') return dirname(agent.path);
  for (let dir = dirname(agent.path); dir !== dirname(dir); dir = dirname(dir)) {
    if (basename(dir) === 'agents' && basename(dirname(dir)) === '.claude') return dir;
  }
  return dirname(agent.path);
}
