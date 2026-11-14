import { readFileSync } from 'node:fs';
import { basename, dirname, relative, resolve, sep } from 'node:path';
import type { DiscoveredFile, Discovery } from '../discover.js';
import { quote, type Finding, type Label } from '../finding.js';
import { parseFrontmatter, scanMarkdown, splitLines, type Field, type Frontmatter } from '../parse.js';

type Skill = Extract<DiscoveredFile, { family: 'skill' }>;
type Report = (label: Label, id: string, message: string, line?: number) => void;

const portableLocations = new Set<Skill['location']>(['.agents', 'portable-plugin', 'dual-plugin']);
const specFields = new Set(['name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools']);
const claudeCodeFields = new Set([
  'when_to_use',
  'argument-hint',
  'arguments',
  'disable-model-invocation',
  'user-invocable',
  'disallowed-tools',
  'model',
  'effort',
  'context',
  'agent',
  'background',
  'hooks',
  'paths',
  'shell',
]);

export function checkSkills(discovery: Discovery): Finding[] {
  return discovery.files.flatMap((file) => (file.family === 'skill' ? checkSkill(file, discovery) : []));
}

function checkSkill(skill: Skill, discovery: Discovery): Finding[] {
  const folder = dirname(skill.path);
  const folderScanned = discovery.paths.has(folder);
  const hasExactFile = discovery.files.some(
    (file) => file.family === 'skill' && !file.nearMiss && dirname(file.path) === folder,
  );
  if (skill.nearMiss && hasExactFile) return [];

  const findings: Finding[] = [];
  const report: Report = (label, id, message, line) => {
    findings.push({ path: skill.path, line, label, id, message });
  };
  const portable = portableLocations.has(skill.location);
  const spec: Label = portable ? 'error' : 'warning';

  if (skill.nearMiss && folderScanned) {
    report('error', 'skill/file-name', `Named ${quote(basename(skill.path))}; tools look for exactly SKILL.md, so case-sensitive systems miss it`);
  }

  const text = readFileSync(skill.path, 'utf8');
  const lineCount = splitLines(text).length;
  if (lineCount >= 500) {
    report('warning', 'skill/length', `${lineCount} lines; the Agent Skills spec recommends keeping SKILL.md under 500`);
  }

  const frontmatter = parseFrontmatter(text);
  if (frontmatter.status === 'ok') {
    if (frontmatter.unquotedColonLine) {
      report('warning', 'skill/frontmatter', 'A value has an unquoted ": "; Claude Code and lenient tools accept it, strict YAML parsers reject it', frontmatter.unquotedColonLine);
    }
    checkName(frontmatter.fields.get('name'), basename(folder), spec, report);
    checkDescription(frontmatter.fields.get('description'), spec, report);
    checkFieldValues(frontmatter.fields, spec, report);
    checkFieldNames(frontmatter.fields, portable, report);
  } else {
    checkFrontmatter(frontmatter, spec, report);
  }

  const bodyLine = 'bodyLine' in frontmatter ? frontmatter.bodyLine : frontmatter.status === 'none' ? 1 : undefined;
  if (bodyLine !== undefined) checkReferences(text, bodyLine, folder, folderScanned, discovery, report);
  return findings;
}

function checkFrontmatter(frontmatter: Exclude<Frontmatter, { status: 'ok' }>, spec: Label, report: Report): void {
  const id = 'skill/frontmatter';
  if (frontmatter.status === 'none' && frontmatter.delimiterLine) {
    report('error', id, 'Frontmatter must start on line 1; Claude Code reads the whole file as skill content', frontmatter.delimiterLine);
  } else if (frontmatter.status === 'none') {
    report(spec, id, 'No YAML frontmatter; the Agent Skills spec requires name and description in it', 1);
  } else if (frontmatter.status === 'unclosed') {
    report('error', id, 'Frontmatter has no closing ---', 1);
  } else if (frontmatter.status === 'invalid') {
    report('error', id, `Frontmatter YAML does not parse (${frontmatter.message}); Claude Code loads the skill with no fields`, frontmatter.line);
  } else {
    report('error', id, 'Frontmatter is not a set of key: value fields', 2);
  }
}

function checkName(field: Field | undefined, folderName: string, spec: Label, report: Report): void {
  const id = 'skill/name';
  if (!field) return report(spec, id, 'No name; the Agent Skills spec requires one (Claude Code falls back to the folder name)', 1);

  const { value, line } = field;
  if (typeof value !== 'string' || value.trim() === '') return report(spec, id, 'name must be a non-empty string', line);
  if (/[<>\p{Cc}\p{Cf}\p{Co}\p{Cn}]/u.test(value) || /^\s|\s$|\s\s|[^\S ]/u.test(value)) {
    return report('error', id, `name ${quote(value)} has characters Claude Code refuses, so the skill does not load`, line);
  }
  const length = [...value].length;
  if (length > 64) return report(spec, id, `name is ${length} characters; the Agent Skills spec allows 64`, line);
  if (!/^[a-z0-9-]+$/.test(value)) {
    return /^[\p{Ll}\p{Nd}-]+$/u.test(value)
      ? report('warning', id, `name ${quote(value)} has non-ASCII letters; some tools accept only a-z, 0-9, and hyphens`, line)
      : report(spec, id, `name ${quote(value)} may use only lowercase letters, digits, and hyphens`, line);
  }
  if (/^-|-$|--/.test(value)) {
    return report(spec, id, `name ${quote(value)} must not start or end with a hyphen or contain two in a row`, line);
  }
  if (value !== folderName) {
    report('warning', 'skill/name-mismatch', `name ${quote(value)} does not match the folder name ${quote(folderName)}`, line);
  }
}

function checkDescription(field: Field | undefined, spec: Label, report: Report): void {
  const id = 'skill/description';
  if (!field) return report(spec, id, 'No description; agents use it to decide when to load the skill', 1);
  if (typeof field.value !== 'string' || field.value.trim() === '') {
    return report(spec, id, 'description must be a non-empty string', field.line);
  }
  const length = [...field.value].length;
  if (length > 1024) report(spec, id, `description is ${length} characters; the Agent Skills spec allows 1024`, field.line);
}

function checkFieldValues(fields: Map<string, Field>, spec: Label, report: Report): void {
  const id = 'skill/field-value';
  const compatibility = fields.get('compatibility');
  const value = compatibility?.value;
  if (compatibility && !(typeof value === 'string' && value.trim() !== '' && [...value].length <= 500)) {
    report(spec, id, 'compatibility must be a string of 1 to 500 characters', compatibility.line);
  }

  const metadata = fields.get('metadata');
  if (metadata && !(metadata.value instanceof Map)) {
    report(spec, id, 'metadata must be a mapping of keys to string values', metadata.line);
  } else if (metadata?.value instanceof Map) {
    const entry = [...metadata.value].find(([key, item]) => typeof key !== 'string' || typeof item !== 'string');
    if (entry) {
      report('warning', id, `metadata entry ${quote(String(entry[0]))} should map a string key to a string value`, metadata.line);
    }
  }

  const tools = fields.get('allowed-tools');
  if (tools && typeof tools.value !== 'string') {
    report(spec, id, 'allowed-tools must be a space-separated string in the Agent Skills spec (Claude Code also accepts a list)', tools.line);
  }
}

function checkFieldNames(fields: Map<string, Field>, portable: boolean, report: Report): void {
  for (const [key, field] of fields) {
    if (specFields.has(key)) continue;
    if (!claudeCodeFields.has(key)) {
      report('warning', 'skill/unknown-field', `${quote(key)} is not an Agent Skills or Claude Code field; Claude Code ignores it and stricter tools reject it`, field.line);
    } else if (portable) {
      report('warning', 'skill/non-portable-field', `${quote(key)} is a Claude Code field; other tools that load this skill ignore or reject it`, field.line);
    }
  }
}

function checkReferences(
  text: string,
  bodyLine: number,
  folder: string,
  folderScanned: boolean,
  discovery: Discovery,
  report: Report,
): void {
  const blocked = [...discovery.skipped, ...discovery.symlinks];
  const id = 'skill/reference-path';

  for (const { target, line } of scanMarkdown(text, bodyLine).links) {
    if (target.startsWith('~')) continue;
    if (target.startsWith('/') || /^[a-z]:/i.test(target)) {
      report('warning', id, `${quote(target)} is an absolute path; use a path relative to the skill folder`, line);
      continue;
    }
    if (target.includes('\\')) {
      report('warning', id, `${quote(target)} uses backslashes; use forward slashes so it works on every system`, line);
      continue;
    }

    const resolved = resolve(folder, target);
    const inside = relative(folder, resolved);
    if (inside === '..' || inside.startsWith(`..${sep}`)) {
      report('warning', id, `${quote(target)} points outside the skill folder, so it breaks when the skill is copied on its own`, line);
      continue;
    }

    const unverifiable = blocked.some((path) => resolved === path || resolved.startsWith(path + sep));
    if (!folderScanned || unverifiable || discovery.paths.has(resolved)) continue;

    const lower = resolved.toLowerCase();
    const caseVariant = [...discovery.paths].find((path) => path.toLowerCase() === lower);
    report(
      'warning',
      'skill/missing-file',
      caseVariant
        ? `${quote(target)} differs in letter case from ${quote(relative(folder, caseVariant).split(sep).join('/'))}; most systems match paths exactly`
        : `${quote(target)} does not exist in the skill folder`,
      line,
    );
  }
}
