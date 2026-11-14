import { relative, sep } from 'node:path';
import type { DiscoveredFile, Discovery, Family } from './discover.js';
import type { Finding } from './finding.js';

const locations = `Prunely looks for:
  SKILL.md in .claude/skills/<name>/, .agents/skills/<name>/, or a plugin's skills/<name>/
  Markdown files in .claude/agents/ or a Claude Code plugin's agents/
  CLAUDE.md, .claude/CLAUDE.md, and AGENTS.md in any directory`;

const unsafeCharacters = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g;

const familyNouns: Record<Family, string> = {
  skill: 'skill',
  agent: 'agent definition',
  instructions: 'instruction file',
};

export function formatReport(
  discovery: Discovery,
  cwd: string,
  findings: Finding[],
  checked: ReadonlySet<Family>,
): string {
  const { root, files, skipped, symlinks } = discovery;
  const show = (path: string) => display(path, cwd);

  const lines = [
    files.length === 0 ? `Prunely — nothing to scan in ${show(root)}` : `Prunely — scanned ${count(files.length, 'file')}`,
  ];
  if (skipped.length > 0) lines.push(`Skipped: ${skipped.map((path) => `${show(path)}/`).join(', ')}`);
  if (symlinks.length > 0) lines.push(`Symlinks not followed: ${symlinks.map(show).join(', ')}`);
  if (files.length === 0) lines.push(locations);
  if (findings.length > 0) lines.push('', ...formatFindings(findings, cwd));

  const unchecked = files.filter((file) => !checked.has(file.family));
  lines.push('');
  if (unchecked.length > 0) lines.push(`Not checked yet: ${uncheckedSummary(unchecked)}`);
  lines.push(summary(files.length - unchecked.length, unchecked.length, findings));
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
    }))
    .sort(
      (a, b) =>
        compare(a.path, b.path) || a.line - b.line || compare(a.id, b.id) || compare(a.message, b.message),
    );

  const location = (row: (typeof rows)[number]) => (row.line > 0 ? `${row.path}:${row.line}` : row.path);
  const locationWidth = Math.max(...rows.map((row) => location(row).length));
  const idWidth = Math.max(...rows.map((row) => row.id.length));
  return rows.map((row) =>
    [location(row).padEnd(locationWidth), row.label.padEnd(7), row.id.padEnd(idWidth), row.message].join('  '),
  );
}

function summary(checkedCount: number, uncheckedCount: number, findings: Finding[]): string {
  if (findings.length > 0) {
    const errors = findings.filter((finding) => finding.label === 'error').length;
    return `${count(errors, 'error')}, ${count(findings.length - errors, 'warning')}. No files changed.`;
  }
  if (checkedCount === 0) return 'No files changed.';
  if (uncheckedCount > 0) return 'No issues found in the checked files. No files changed.';
  return 'No issues found. No files changed.';
}

function uncheckedSummary(files: DiscoveredFile[]): string {
  return (Object.keys(familyNouns) as Family[])
    .map((family) => [family, files.filter((file) => file.family === family).length] as const)
    .filter(([, n]) => n > 0)
    .map(([family, n]) => count(n, familyNouns[family]))
    .join(', ');
}

function display(path: string, cwd: string): string {
  return sanitize(relative(cwd, path).split(sep).join('/') || '.');
}

function sanitize(text: string): string {
  return text.replace(unsafeCharacters, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

function count(n: number, noun: string): string {
  return `${n} ${n === 1 ? noun : `${noun}s`}`;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
