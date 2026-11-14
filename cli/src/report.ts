import { relative, sep } from 'node:path';
import pc from 'picocolors';
import type { Discovery } from './discover.js';
import type { Finding } from './finding.js';

const locations = `Prunely looks for:
  SKILL.md in .claude/skills/<name>/, .agents/skills/<name>/, or a plugin's skills/<name>/
  Markdown files in .claude/agents/ or a Claude Code plugin's agents/
  CLAUDE.md, .claude/CLAUDE.md, and AGENTS.md in any directory`;

const unsafeCharacters = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g;

type Colors = ReturnType<typeof pc.createColors>;

export function colorEnabled(isTTY: boolean, env: NodeJS.ProcessEnv): boolean {
  if (env.NO_COLOR) return false;
  if (env.FORCE_COLOR !== undefined) return env.FORCE_COLOR !== '0' && env.FORCE_COLOR !== 'false';
  return isTTY && env.TERM !== 'dumb';
}

export function formatReport(discovery: Discovery, cwd: string, findings: Finding[], color = false): string {
  const { root, files, skipped, symlinks } = discovery;
  const show = (path: string) => display(path, cwd);
  const c = pc.createColors(color);

  const lines = [files.length === 0 ? `${c.bold('Prunely')} — nothing to scan in ${show(root)}` : header(files, c)];
  if (skipped.length > 0) lines.push(`Skipped: ${skipped.map((path) => `${show(path)}/`).join(', ')}`);
  if (symlinks.length > 0) lines.push(`Symlinks not followed: ${symlinks.map(show).join(', ')}`);
  if (files.length === 0) lines.push(locations);
  if (findings.length > 0) lines.push('', ...formatFindings(findings, cwd, c));
  lines.push('', summary(files.length, findings, c));
  return `${lines.join('\n')}\n`;
}

export function exitCode(findings: Finding[]): number {
  return findings.some((finding) => finding.label === 'error') ? 1 : 0;
}

function formatFindings(findings: Finding[], cwd: string, c: Colors): string[] {
  const rows = findings
    .map((finding) => ({
      path: display(finding.path, cwd),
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

  const location = (row: (typeof rows)[number]) => (row.line > 0 ? `${row.path}:${row.line}` : row.path);
  const locationWidth = Math.max(...rows.map((row) => location(row).length));
  const idWidth = Math.max(...rows.map((row) => row.id.length));
  const label = (text: string) => (text === 'error' ? c.red(text) : c.yellow(text)) + ' '.repeat(7 - text.length);
  return rows.flatMap((row) => [
    [location(row).padEnd(locationWidth), label(row.label), row.id.padEnd(idWidth), row.message].join('  '),
    ...(row.fix === undefined ? [] : [`  ${c.cyan('fix:')} ${row.fix}`]),
  ]);
}

function header(files: Discovery['files'], c: Colors): string {
  const families = [
    count(files.filter((file) => file.family === 'skill').length, 'skill'),
    count(files.filter((file) => file.family === 'agent').length, 'agent'),
    count(files.filter((file) => file.family === 'instructions').length, 'instruction file'),
  ].filter((part) => !part.startsWith('0 '));
  return `${c.bold('Prunely')} — scanned ${count(files.length, 'file')}: ${families.join(', ')}`;
}

function summary(fileCount: number, findings: Finding[], c: Colors): string {
  if (findings.length > 0) {
    const errors = findings.filter((finding) => finding.label === 'error').length;
    const warnings = findings.length - errors;
    const labels = [errors > 0 ? c.red(count(errors, 'error')) : '', warnings > 0 ? c.yellow(count(warnings, 'warning')) : ''];
    const affected = new Set(findings.map((finding) => finding.path)).size;
    return `${labels.filter(Boolean).join(', ')} in ${count(affected, 'file')}. No files changed.`;
  }
  return fileCount === 0 ? 'No files changed.' : `${c.green('No issues found.')} No files changed.`;
}

export function display(path: string, cwd: string): string {
  return sanitize(relative(cwd, path).split(sep).join('/') || '.');
}

export function sanitize(text: string): string {
  return text.replace(unsafeCharacters, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

function count(n: number, noun: string): string {
  return `${n} ${n === 1 ? noun : `${noun}s`}`;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
