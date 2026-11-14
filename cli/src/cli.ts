#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { discover, type Discovery } from './discover.js';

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

const locations = `Prunely looks for:
  SKILL.md in .claude/skills/<name>/, .agents/skills/<name>/, or a plugin's skills/<name>/
  Markdown files in .claude/agents/ or a Claude Code plugin's agents/
  CLAUDE.md, .claude/CLAUDE.md, and AGENTS.md in any directory`;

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
  try {
    discovery = discover(target);
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }

  const { files, skipped, symlinks } = discovery;
  const lines = [
    files.length === 0
      ? `Prunely — nothing to scan in ${display(resolve(target))}`
      : `Prunely — scanned ${files.length} ${files.length === 1 ? 'file' : 'files'}`,
  ];
  if (skipped.length > 0) lines.push(`Skipped: ${skipped.map((path) => `${display(path)}/`).join(', ')}`);
  if (symlinks.length > 0) lines.push(`Symlinks not followed: ${symlinks.map(display).join(', ')}`);
  if (files.length === 0) lines.push(locations);
  process.stdout.write(`${lines.join('\n')}\n`);
  return 0;
}

function display(path: string): string {
  return relative(process.cwd(), path).split(sep).join('/') || '.';
}

function usageError(message: string): number {
  return fail(`${message}\n${usage}`);
}

function fail(message: string): number {
  process.stderr.write(`prunely: ${message}\n`);
  return 2;
}

function packageVersion(): string {
  const text = readFileSync(new URL('../../package.json', import.meta.url), 'utf8');
  return (JSON.parse(text) as { version: string }).version;
}

process.exitCode = main(process.argv.slice(2));
