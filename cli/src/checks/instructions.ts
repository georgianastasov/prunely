import { lstatSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { caseVariant, pathStatus, type Discovery } from '../discover.js';
import { closest, quote, shown, type Finding, type Label } from '../finding.js';
import {
  frontmatterProblem,
  parseFrontmatter,
  scanMarkdown,
  setsFrontmatterField,
  splitLines,
  type Field,
  type Frontmatter,
  type Import,
  type Link,
} from '../parse.js';
import { readText } from '../read.js';

type Report = (path: string, label: Label, id: string, message: string, line?: number, fix?: string) => void;

interface Loaded {
  path: string;
  claude: boolean;
  size: number;
  text?: string;
}

const claudeCodeSkipBytes = 4 * 1024 * 1024;
const codexDefaultBytes = 32 * 1024;
const maxImportHops = 4;
const usuallyAbsent = new Set(['node_modules', 'dist', 'build', 'out', 'coverage']);
const copilotFields = new Set(['applyTo', 'excludeAgent', 'name', 'description']);
const excludeAgents = ['code-review', 'cloud-agent'];

export function checkInstructions(discovery: Discovery): { findings: Finding[]; rootUnknown: boolean } {
  const findings: Finding[] = [];
  const report: Report = (path, label, id, message, line, fix) => {
    findings.push({ path, line, label, id, message, fix });
  };
  let rootUnknown = false;
  const skippedForRoot = () => {
    rootUnknown = true;
  };
  const loaded: Loaded[] = [];

  for (const file of discovery.files) {
    if (file.family !== 'instructions') continue;
    const { path } = file;
    if (file.copilot) {
      checkCopilot(path, file.copilot, file.nearMiss, discovery, report, skippedForRoot);
      continue;
    }
    if (file.nearMiss) {
      checkFileName(path, discovery, report);
      continue;
    }

    const claude = basename(path) === 'CLAUDE.md';
    const size = lstatSync(path).size;
    // A finding, not a stop: Claude Code documents this limit, unlike the scanner's own limit in read.ts.
    if (size > claudeCodeSkipBytes) {
      report(path, 'error', 'instructions/file-size', 'Over 4 MiB; Claude Code skips the file and loads none of it');
      loaded.push({ path, claude, size });
      continue;
    }

    const text = readText(path);
    const visible = claude ? stripComments(text) : text;
    if (visible.trim() === '') {
      const message = visible === text ? 'Empty file; it gives no instructions' : 'Only HTML comments, which Claude Code strips; it gives no instructions';
      report(path, 'warning', 'instructions/empty', message);
      loaded.push({ path, claude, size });
      continue;
    }

    loaded.push({ path, claude, size, text });
    if (claude) checkLength(path, text, report);
    const { links, imports } = scanMarkdown(text);
    checkImports(path, imports, discovery, report);
    checkLinks(path, links, discovery, report, skippedForRoot);
  }

  checkCodexSize(loaded.filter((file) => !file.claude && basename(dirname(file.path)) !== '.claude'), discovery, report);
  checkUnreadAgentsMd(loaded, discovery, report, skippedForRoot);
  return { findings, rootUnknown };
}

// Copilot files never enter the Claude Code and Codex cross-file checks: neither tool reads them.
function checkCopilot(
  path: string,
  kind: 'repository' | 'path',
  nearMiss: boolean,
  discovery: Discovery,
  report: Report,
  skippedForRoot: () => void,
): void {
  if (nearMiss) return checkCopilotFileName(path, kind, discovery, report);

  const text = readText(path);
  const frontmatter = kind === 'path' ? parseFrontmatter(text) : undefined;
  if (frontmatter) checkCopilotFrontmatter(path, text, frontmatter, report);

  const bodyLine = frontmatter?.status === 'ok' ? frontmatter.bodyLine : 1;
  if (splitLines(text).slice(bodyLine - 1).join('\n').trim() === '') {
    report(path, 'warning', 'instructions/empty', bodyLine === 1 ? 'Empty file; it gives no instructions' : 'Only frontmatter; it gives no instructions');
    return;
  }
  checkLinks(path, scanMarkdown(text, bodyLine).links, discovery, report, skippedForRoot);
}

function checkCopilotFileName(path: string, kind: 'repository' | 'path', discovery: Discovery, report: Report): void {
  const name = basename(path);
  const dir = dirname(path);
  const expected = kind === 'repository' ? 'copilot-instructions.md' : name.replace(/\.md$/, '.instructions.md');
  const taken = discovery.paths.has(join(dir, expected)) || discovery.symlinks.includes(join(dir, expected));
  if (!discovery.paths.has(dir) || (kind === 'repository' && taken)) return;
  report(
    path,
    'warning',
    'instructions/file-name',
    kind === 'repository'
      ? `Named ${quote(name)}; tools look for exactly ${expected}, so case-sensitive systems do not load it`
      : `Named ${quote(name)}; Copilot reads path-specific instructions only from files whose names end in .instructions.md`,
    undefined,
    taken ? undefined : `rename it to ${expected}`,
  );
}

function checkCopilotFrontmatter(path: string, text: string, frontmatter: Frontmatter, report: Report): void {
  if (frontmatter.status === 'ok') return checkCopilotFields(path, frontmatter.fields, report);
  // Frontmatter is optional, so only a block that sets a documented key counts as an attempt at it.
  if (frontmatter.status === 'none' && frontmatter.delimiterLine === undefined) return;
  if (!setsFrontmatterField(text, copilotFields)) return;
  if (frontmatter.status === 'none') {
    report(path, 'warning', 'instructions/frontmatter', 'Frontmatter must start on line 1', frontmatter.delimiterLine);
    return;
  }
  const { problem, line } = frontmatterProblem(frontmatter);
  report(path, 'warning', 'instructions/frontmatter', `Frontmatter ${problem}`, line);
}

// A missing applyTo is not reported: VS Code documents it as optional, and GitHub's page never says it is required.
function checkCopilotFields(path: string, fields: Map<string, Field>, report: Report): void {
  for (const [key, field] of fields) {
    const suggestion = copilotFields.has(key) ? undefined : closest(key, copilotFields);
    if (!suggestion) continue;
    report(path, 'warning', 'instructions/unknown-field', `Unknown field ${quote(key)}; GitHub Copilot does not document it`, field.line, `did you mean ${quote(suggestion)}?`);
  }

  const applyTo = fields.get('applyTo');
  if (applyTo && !(typeof applyTo.value === 'string' && applyTo.value.trim() !== '')) {
    report(path, 'warning', 'instructions/field-value', `applyTo${shown(applyTo.value)} is not a comma-separated string of glob patterns`, applyTo.line);
  }

  const exclude = fields.get('excludeAgent');
  if (exclude && !(typeof exclude.value === 'string' && excludeAgents.includes(exclude.value))) {
    const suggestion = typeof exclude.value === 'string' ? closest(exclude.value, excludeAgents) : undefined;
    report(
      path,
      'warning',
      'instructions/field-value',
      `excludeAgent${shown(exclude.value)} is not a documented value`,
      exclude.line,
      suggestion ? `did you mean ${quote(suggestion)}?` : `use one of ${excludeAgents.join(', ')}`,
    );
  }
}

function checkFileName(path: string, discovery: Discovery, report: Report): void {
  const name = basename(path);
  const dir = dirname(path);
  const expected = name.toLowerCase() === 'claude.md' ? 'CLAUDE.md' : 'AGENTS.md';
  const sibling = join(dir, expected);
  if (!discovery.paths.has(dir) || discovery.paths.has(sibling) || discovery.symlinks.includes(sibling)) return;
  report(
    path,
    'warning',
    'instructions/file-name',
    name === 'AGENTS.local.md'
      ? 'Neither Claude Code nor Codex reads AGENTS.local.md'
      : name === 'AGENT.md'
        ? 'Tools look for AGENTS.md, so AGENT.md is not read'
        : `Named ${quote(name)}; tools look for exactly ${expected}, so case-sensitive systems do not load it`,
    undefined,
    name === 'AGENTS.local.md' ? undefined : `rename it to ${expected}`,
  );
}

function checkLength(path: string, text: string, report: Report): void {
  let count = 0;
  let comment = false;
  for (const line of splitLines(text)) {
    if (!comment && /^ {0,3}<!--/.test(line)) comment = true;
    if (comment) {
      if (line.includes('-->')) comment = false;
      continue;
    }
    count++;
  }
  if (count > 200) {
    report(path, 'warning', 'instructions/length', `${count} lines, not counting HTML comments; Claude Code recommends under 200 per CLAUDE.md`);
  }
}

// Not a regex: that rescans the rest of the text for each unclosed "<!--". If one has no "-->" after it, no later one does.
function stripComments(text: string): string {
  let visible = '';
  let from = 0;
  for (;;) {
    const start = text.indexOf('<!--', from);
    const end = start === -1 ? -1 : text.indexOf('-->', start + 4);
    if (end === -1) return visible + text.slice(from);
    visible += text.slice(from, start);
    from = end + 3;
  }
}

function checkImports(path: string, imports: Import[], discovery: Discovery, report: Report): void {
  const id = 'instructions/import';
  const dir = dirname(path);
  for (const item of imports) {
    if (!item.pathLike) continue;
    if (item.quoted) {
      const fix = /[^\S ]/.test(item.path) || item.path.length > 60 ? 'remove the quotes and escape spaces with a backslash' : `use ${importToken(item.path)}`;
      report(path, 'warning', id, `Quoted import ${quote(item.path)} is not imported`, item.line, item.path.includes('\\') ? undefined : fix);
      continue;
    }
    const target = localPath(dir, item.path);
    if (!target || usuallyMissing(item.path) || pathStatus(discovery, target) !== 'missing') continue;
    const { message, exact } = missing(`Import ${quote(item.path)}`, target, dir, discovery, ', so nothing is imported');
    report(path, 'warning', id, message, item.line, exact && !/[^\S ]|\\/.test(exact) ? `use ${importToken(exact)}` : undefined);
  }
}

// Only for paths without a backslash: Claude Code documents "\ " for a space, but no way to write a literal backslash.
function importToken(path: string): string {
  return `@${path.split(' ').join('\\ ')}`;
}

function checkLinks(path: string, links: Link[], discovery: Discovery, report: Report, skippedForRoot: () => void): void {
  const dir = dirname(path);
  const project = projectRoot(dir, discovery);
  for (const { target, line, suffix } of links) {
    const fromFile = localPath(dir, target);
    if (!fromFile || usuallyMissing(target) || pathStatus(discovery, fromFile) !== 'missing') continue;
    if (!/^\.\.?\//.test(target)) {
      if (!project) {
        skippedForRoot();
        continue;
      }
      if (pathStatus(discovery, resolve(project, target)) !== 'missing') continue;
    }
    const { message, exact } = missing(quote(target), fromFile, dir, discovery, '');
    const known = exact !== undefined && suffix !== undefined && /^[^\s()<>]{1,60}$/.test(exact + suffix);
    report(path, 'warning', 'instructions/missing-file', message, line, known ? `use ${quote(exact + suffix)}` : undefined);
  }
}

// Known only from a .git folder, or a submodule's .git file, inside the scan; the CLI never looks above it.
function projectRoot(dir: string, discovery: Discovery): string | undefined {
  for (let current = dir; contains(discovery.root, current); current = dirname(current)) {
    const git = join(current, '.git');
    if (discovery.paths.has(git) || discovery.skipped.includes(git)) return current;
    if (current === dirname(current)) break;
  }
}

function checkCodexSize(agentsFiles: Loaded[], discovery: Discovery, report: Report): void {
  const sizes = new Map(agentsFiles.map((file) => [dirname(file.path), file.size]));
  for (const file of agentsFiles) {
    // Without a project root, Codex reads only the folder it starts in, so only a file's own size is certain.
    const top = projectRoot(dirname(file.path), discovery) ?? dirname(file.path);
    let total = 0;
    for (let dir = dirname(file.path); ; dir = dirname(dir)) {
      total += sizes.get(dir) ?? 0;
      if (dir === top || dir === dirname(dir)) break;
    }
    const above = total - file.size;
    if (total <= codexDefaultBytes || above > codexDefaultBytes) continue;
    const kib = (total / 1024).toFixed(1);
    report(
      file.path,
      'warning',
      'instructions/codex-size',
      above > 0
        ? `With the AGENTS.md files above it, Codex's instructions reach ${kib} KiB, over its default 32 KiB limit; Codex stops adding files at the limit`
        : `${kib} KiB, over Codex's default 32 KiB instruction limit; Codex stops adding files at the limit`,
    );
  }
}

function checkUnreadAgentsMd(loaded: Loaded[], discovery: Discovery, report: Report, skippedForRoot: () => void): void {
  const claudeFiles = loaded.filter((file): file is Loaded & { text: string } => file.claude && file.text !== undefined);
  const symlinked = discovery.symlinks.filter((path) => basename(path) === 'CLAUDE.md');
  const reached = new Map<string, Set<string>>();
  const oversized = new Set(loaded.filter((file) => file.size > claudeCodeSkipBytes).map((file) => file.path));

  for (const agents of loaded) {
    if (agents.claude || agents.text === undefined) continue;
    if (!projectRoot(dirname(agents.path), discovery)) {
      skippedForRoot();
      continue;
    }
    const scope = claudeScope(agents.path);
    const covers = (path: string) => contains(claudeScope(path), scope);
    const suppressors = claudeFiles.filter((file) => covers(file.path));
    if (suppressors.length === 0 || symlinked.some(covers)) continue;

    const content = splitLines(agents.text).join('\n');
    const connected = suppressors.some((file) => {
      if (splitLines(file.text).join('\n') === content) return true;
      if (!reached.has(file.path)) reached.set(file.path, importedFiles(file.path, discovery, oversized));
      return reached.get(file.path)?.has(agents.path);
    });
    if (connected) continue;

    const nearest = suppressors.reduce((a, b) => (claudeScope(b.path).length > claudeScope(a.path).length ? b : a));
    const nearestName = quote(posix(relative(dirname(agents.path), nearest.path)));
    // Importing into a CLAUDE.md higher up would apply this folder's rules everywhere below that CLAUDE.md.
    const fix =
      claudeScope(nearest.path) === scope
        ? `add @${posix(relative(dirname(nearest.path), agents.path))} to ${nearestName}`
        : caseVariant(discovery, join(dirname(agents.path), 'CLAUDE.md'))
          ? undefined
          : 'to load it for this folder only, add a CLAUDE.md beside it containing @AGENTS.md';
    report(
      agents.path,
      'warning',
      'instructions/agents-md-unread',
      `By default, Claude Code reads ${nearestName} instead of this file`,
      undefined,
      fix,
    );
  }
}

function importedFiles(start: string, discovery: Discovery, oversized: Set<string>): Set<string> {
  const seen = new Set<string>();
  let frontier = [start];
  for (let hop = 0; hop < maxImportHops && frontier.length > 0; hop++) {
    const next: string[] = [];
    for (const file of frontier) {
      for (const item of scanMarkdown(oversized.has(file) ? '' : readImport(file)).imports) {
        const target = item.quoted ? undefined : localPath(dirname(file), item.path);
        if (!target || seen.has(target) || pathStatus(discovery, target) !== 'found') continue;
        seen.add(target);
        next.push(target);
      }
    }
    frontier = next;
  }
  return seen;
}

function readImport(path: string): string {
  return lstatSync(path).isFile() ? readText(path) : '';
}

function localPath(dir: string, target: string): string | undefined {
  return /^[~/]|^[a-z]:|\\/i.test(target) ? undefined : resolve(dir, target);
}

function usuallyMissing(target: string): boolean {
  const segments = target.split('/');
  return segments.some((segment) => usuallyAbsent.has(segment)) || /^\.env(\.|$)/.test(segments[segments.length - 1]);
}

function missing(subject: string, target: string, dir: string, discovery: Discovery, consequence: string): { message: string; exact?: string } {
  const variant = caseVariant(discovery, target);
  if (!variant) return { message: `${subject} does not exist${consequence}` };
  const exact = posix(relative(dir, variant));
  return { message: `${subject} differs in letter case from ${quote(exact)}; most systems match paths exactly`, exact };
}

function claudeScope(path: string): string {
  const dir = dirname(path);
  return basename(dir) === '.claude' ? dirname(dir) : dir;
}

function contains(ancestor: string, path: string): boolean {
  const rel = relative(ancestor, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function posix(path: string): string {
  return path.split(sep).join('/');
}
