import { relative, sep } from 'node:path';
import type { Discovery } from './discover.js';
import type { Finding } from './finding.js';

const locations = `Prunely looks for:
  SKILL.md in .claude/skills/<name>/, .agents/skills/<name>/, or a plugin's skills/<name>/
  Markdown files in .claude/agents/ or a Claude Code plugin's agents/
  CLAUDE.md, .claude/CLAUDE.md, and AGENTS.md in any directory`;

const unsafeCharacters = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g;

export function formatReport(discovery: Discovery, cwd: string, findings: Finding[]): string {
  const { root, files, skipped, symlinks } = discovery;
  const show = (path: string) => display(path, cwd);

  const lines = [files.length === 0 ? `Prunely — nothing to scan in ${show(root)}` : header(files)];
  if (skipped.length > 0) lines.push(`Skipped: ${skipped.map((path) => `${show(path)}/`).join(', ')}`);
  if (symlinks.length > 0) lines.push(`Symlinks not followed: ${symlinks.map(show).join(', ')}`);
  if (files.length === 0) lines.push(locations);
  if (findings.length > 0) lines.push('', ...formatFindings(findings, cwd));
  lines.push('', summary(files.length, findings));
  return `${lines.join('\n')}\n`;
}

export function exitCode(findings: Finding[]): number {
  return findings.some((finding) => finding.label === 'error') ? 1 : 0;
}

function formatFindings(findings: Finding[], cwd: string): string[] {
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
  return rows.flatMap((row) => [
    [location(row).padEnd(locationWidth), row.label.padEnd(7), row.id.padEnd(idWidth), row.message].join('  '),
    ...(row.fix === undefined ? [] : [`  fix: ${row.fix}`]),
  ]);
}

function header(files: Discovery['files']): string {
  const families = [
    count(files.filter((file) => file.family === 'skill').length, 'skill'),
    count(files.filter((file) => file.family === 'agent').length, 'agent'),
    count(files.filter((file) => file.family === 'instructions').length, 'instruction file'),
  ].filter((part) => !part.startsWith('0 '));
  return `Prunely — scanned ${count(files.length, 'file')}: ${families.join(', ')}`;
}

function summary(fileCount: number, findings: Finding[]): string {
  if (findings.length > 0) {
    const errors = findings.filter((finding) => finding.label === 'error').length;
    const labels = [count(errors, 'error'), count(findings.length - errors, 'warning')].filter((part) => !part.startsWith('0 '));
    const affected = new Set(findings.map((finding) => finding.path)).size;
    return `${labels.join(', ')} in ${count(affected, 'file')}. No files changed.`;
  }
  return fileCount === 0 ? 'No files changed.' : 'No issues found. No files changed.';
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
