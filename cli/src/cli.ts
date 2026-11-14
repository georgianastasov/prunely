#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { checkAgents } from './checks/agents.js';
import { checkInstructions } from './checks/instructions.js';
import { checkSkills } from './checks/skills.js';
import { discover, type Discovery } from './discover.js';
import type { Finding } from './finding.js';
import { display, exitCode, formatReport, sanitize } from './report.js';

const usage = 'Usage: prunely scan [path]';

const help = `${usage}

Audits AI coding-agent skills, subagent definitions, and instruction files
(CLAUDE.md, AGENTS.md) in a directory or a single file. The path defaults
to the current directory. No files are changed.

Options:
  --help     Show this help
  --version  Show the version

Exit codes:
  0  No errors found
  1  At least one error found
  2  Prunely could not run
`;

function main(args: string[]): number {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      options: { help: { type: 'boolean' }, version: { type: 'boolean' } },
    });
  } catch (error) {
    return usageError(error instanceof Error ? error.message : String(error));
  }

  const { values, positionals } = parsed;
  if (values.help || (!values.version && positionals.length === 0)) {
    process.stdout.write(help);
    return 0;
  }
  if (values.version) {
    process.stdout.write(`${packageVersion()}\n`);
    return 0;
  }

  const [command, ...paths] = positionals;
  if (command !== 'scan') return usageError(`unknown command '${command}'`);
  if (paths.length > 1) return usageError('scan takes at most one path');
  return scan(paths[0] ?? '.');
}

function scan(target: string): number {
  let discovery: Discovery;
  let findings: Finding[];
  try {
    discovery = discover(target);
    findings = [...checkSkills(discovery), ...checkAgents(discovery), ...checkInstructions(discovery, process.cwd())];
  } catch (error) {
    return fail(scanError(error));
  }

  process.stdout.write(formatReport(discovery, process.cwd(), findings));
  return exitCode(findings);
}

function scanError(error: unknown): string {
  if (error instanceof Error && 'path' in error && typeof error.path === 'string' && 'code' in error && typeof error.code === 'string') {
    return `cannot read ${display(error.path, process.cwd())} (${error.code}); the scan stopped without results`;
  }
  return error instanceof Error ? error.message : String(error);
}

function usageError(message: string): number {
  return fail(message, `${usage}\n`);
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
