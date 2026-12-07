import { basename, isAbsolute, relative, sep } from 'node:path';
import pc from 'picocolors';
import type { Discovery } from './discover.js';
import type { Finding } from './finding.js';

const locations = `Prunely looks for:
  SKILL.md in .claude/skills/<name>/, .agents/skills/<name>/, .github/skills/<name>/, or a plugin's skills/<name>/
  Markdown files in .claude/agents/ or a Claude Code plugin's agents/
  Markdown files in .github/agents/, and *.agent.md in a plugin's com.github.copilot/agents/
  .github/copilot-instructions.md, and *.instructions.md in .github/instructions/
  CLAUDE.md, .claude/CLAUDE.md, and AGENTS.md in any directory`;

const unsafeCharacters = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const width = 80;
const separator = '─'.repeat(45);

type Colors = ReturnType<typeof pc.createColors>;

export function colorEnabled(isTTY: boolean, env: NodeJS.ProcessEnv): boolean {
  if (env.NO_COLOR) return false;
  if (env.FORCE_COLOR !== undefined) return env.FORCE_COLOR !== '0' && env.FORCE_COLOR !== 'false';
  return isTTY && env.TERM !== 'dumb';
}

export function formatReport(discovery: Discovery, cwd: string, findings: Finding[], color = false, rootUnknown = false): string {
  const { root, files, skipped, symlinks } = discovery;
  const c = pc.createColors(color);
  const show = (path: string) => display(path, cwd);

  const lines =
    files.length === 0
      ? [`${c.bold('Prunely')} — nothing to scan in ${show(root)}`]
      : [`${c.bold('Prunely')} — ${count(files.length, 'file')} scanned`, families(files)];
  if (skipped.length > 0) lines.push(`Skipped: ${skippedSummary(skipped, show)}`);
  if (symlinks.length > 0) lines.push(`Symlinks not followed: ${symlinks.map(show).join(', ')}`);
  if (rootUnknown) lines.push('Project root unknown: project-root links and AGENTS.md loading not verified.');

  if (files.length === 0) lines.push(locations, '', 'No files changed.');
  else if (findings.length === 0) lines.push('', c.green('No issues found.'), 'No files changed.');
  else lines.push('', ...formatFindings(findings, show, c), '', separator, summary(findings, c), 'No files changed.');
  return `${lines.join('\n')}\n`;
}

export function exitCode(findings: Finding[]): number {
  return findings.some((finding) => finding.label === 'error') ? 1 : 0;
}

function formatFindings(findings: Finding[], show: (path: string) => string, c: Colors): string[] {
  const rows = findings
    .map((finding) => ({
      path: show(finding.path),
      line: finding.line ?? 0,
      label: finding.label,
      id: finding.id,
      message: sanitize(finding.message),
      fix: finding.fix === undefined ? undefined : sanitize(finding.fix),
    }))
    .sort(
      (a, b) =>
        Number(b.label === 'error') - Number(a.label === 'error') ||
        compare(a.path, b.path) ||
        a.line - b.line ||
        compare(a.id, b.id) ||
        compare(a.message, b.message),
    );

  return rows.flatMap((row, index) => [
    ...(index > 0 ? [''] : []),
    `${row.line > 0 ? `${row.path}:${row.line}` : row.path}  ${row.label === 'error' ? c.red(row.label) : c.yellow(row.label)}  ${row.id}`,
    ...wrap(/[.?!]$/.test(row.message) ? row.message : `${row.message}.`, '  ', '  '),
    ...(row.fix === undefined
      ? []
      : wrap(row.fix, '  fix: ', '       ').map((line, i) => (i === 0 ? `  ${c.cyan('fix:')}${line.slice(6)}` : line))),
  ]);
}

function wrap(text: string, first: string, rest: string): string[] {
  const lines: string[] = [];
  let line = first;
  let start = true;
  for (const word of text.split(' ')) {
    if (!start && line.length + 1 + word.length > width) {
      lines.push(line);
      line = rest + word;
    } else {
      line += start ? word : ` ${word}`;
    }
    start = false;
  }
  return [...lines, line];
}

function skippedSummary(skipped: string[], show: (path: string) => string): string {
  const groups = new Map<string, string[]>();
  for (const path of skipped) {
    const name = basename(path);
    groups.set(name, [...(groups.get(name) ?? []), path]);
  }
  return [...groups]
    .sort(([a], [b]) => compare(a, b))
    .map(([name, paths]) => (paths.length === 1 ? `${show(paths[0])}/` : `${paths.length} ${sanitize(name)}/ folders`))
    .join(' and ');
}

function families(files: Discovery['files']): string {
  return [
    count(files.filter((file) => file.family === 'skill').length, 'skill'),
    count(files.filter((file) => file.family === 'agent').length, 'agent'),
    count(files.filter((file) => file.family === 'instructions').length, 'instruction'),
  ]
    .filter((part) => !part.startsWith('0 '))
    .join(' · ');
}

function summary(findings: Finding[], c: Colors): string {
  const errors = findings.filter((finding) => finding.label === 'error').length;
  const warnings = findings.length - errors;
  const labels = [errors > 0 ? c.red(count(errors, 'error')) : '', warnings > 0 ? c.yellow(count(warnings, 'warning')) : ''];
  const affected = new Set(findings.map((finding) => finding.path)).size;
  return `${labels.filter(Boolean).join(', ')} in ${count(affected, 'file')}`;
}

export function display(path: string, cwd: string): string {
  const inside = relative(cwd, path);
  const outside = inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside);
  return sanitize((outside ? path : inside || '.').split(sep).join('/'));
}

// A character above U+FFFF, such as a tag character, is escaped as its two UTF-16 units.
export function sanitize(text: string): string {
  return text.replace(unsafeCharacters, (char) => char.split('').map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`).join(''));
}

function count(n: number, noun: string): string {
  return `${n} ${n === 1 ? noun : `${noun}s`}`;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
