#!/usr/bin/env node
import { lstatSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { checkAgents } from './checks/agents.js';
import { checkInstructions } from './checks/instructions.js';
import { checkSkills } from './checks/skills.js';
import { discover, type Discovery } from './discover.js';
import { closest, type Finding } from './finding.js';
import { FileTooLargeError, maxFileBytes } from './read.js';
import { colorEnabled, display, exitCode, formatReport, sanitize } from './report.js';

const help = `Usage: prunely scan [path]

Checks AI skills, agent configurations, and instruction files
for common problems, such as invalid frontmatter and broken
references. Prunely only reads files; it never changes them.

Examples:
  prunely scan                  Scan the current directory
  prunely scan .claude/skills   Scan one folder
  prunely scan CLAUDE.md        Scan one file

Options:
  --help     Show this help
  --version  Show the version

Exit codes:
  0  No errors; warnings alone do not fail
  1  At least one error
  2  Prunely could not run: bad arguments, a missing path,
     an unreadable file or folder, or a file over 4 MiB
`;

function main(args: string[]): number {
  const { values, positionals, tokens } = parseArgs({ args, allowPositionals: true, strict: false, tokens: true });
  for (const token of tokens) {
    if (token.kind !== 'option') continue;
    if (token.name !== 'help' && token.name !== 'version') return usageError(`unknown option '${token.rawName}'`);
    if (token.value !== undefined) return usageError(`option '${token.rawName}' does not take a value`);
  }

  if (values.help || (!values.version && positionals.length === 0)) {
    process.stdout.write(help);
    return 0;
  }
  if (values.version) {
    process.stdout.write(`${packageVersion()}\n`);
    return 0;
  }

  const [command, ...paths] = positionals;
  if (command !== 'scan') return usageError(`unknown command '${command}'`, scanSuggestion(command, paths));
  if (paths.length > 1) return usageError(`scan takes one path, but got ${paths.length}`);
  return scan(paths[0] ?? '.');
}

function scanSuggestion(command: string, paths: string[]): string | undefined {
  const typo = paths.length <= 1 && closest(command, ['scan']) !== undefined;
  const path = paths.length === 0 && exists(command);
  if (typo === path) return undefined;
  return `prunely scan${(typo ? paths : [command]).map((arg) => ` ${/\s/.test(arg) ? `"${arg}"` : arg}`).join('')}`;
}

function exists(path: string): boolean {
  try {
    return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
  } catch {
    return false;
  }
}

function scan(target: string): number {
  let discovery: Discovery;
  let findings: Finding[];
  let rootUnknown: boolean;
  try {
    discovery = discover(target);
    findings = [...checkSkills(discovery), ...checkAgents(discovery)];
    const instructions = checkInstructions(discovery);
    findings.push(...instructions.findings);
    rootUnknown = instructions.rootUnknown;
  } catch (error) {
    return fail(scanError(error));
  }

  process.stdout.write(formatReport(discovery, process.cwd(), findings, colorEnabled(process.stdout.isTTY === true, process.env), rootUnknown));
  return exitCode(findings);
}

function scanError(error: unknown): string {
  if (error instanceof FileTooLargeError) {
    return `${display(error.path, process.cwd())} is larger than ${maxFileBytes / 1024 / 1024} MiB, the most Prunely reads from one file; the scan stopped without results`;
  }
  if (error instanceof Error && 'path' in error && typeof error.path === 'string' && 'code' in error && typeof error.code === 'string') {
    return `cannot read ${display(error.path, process.cwd())} (${error.code}); the scan stopped without results`;
  }
  return error instanceof Error ? error.message : String(error);
}

function usageError(message: string, suggestion?: string): number {
  const didYouMean = suggestion === undefined ? '' : `Did you mean: ${sanitize(suggestion)}\n`;
  return fail(message, `${didYouMean}Run 'prunely --help' for usage.\n`);
}

function fail(message: string, hint = ''): number {
  process.stderr.write(`prunely: ${sanitize(message)}\n${hint}`);
  return 2;
}

function packageVersion(): string {
  const text = readFileSync(new URL('../../package.json', import.meta.url), 'utf8');
  return (JSON.parse(text) as { version: string }).version;
}

process.exitCode = main(process.argv.slice(2));
