import { basename, dirname, relative, resolve, sep } from 'node:path';
import { caseVariant, pathStatus, type DiscoveredFile, type Discovery } from '../discover.js';
import { closest, quote, type Finding, type Label } from '../finding.js';
import { parseFrontmatter, scanMarkdown, splitLines, type Field, type Frontmatter } from '../parse.js';
import { readText } from '../read.js';

type Skill = Extract<DiscoveredFile, { family: 'skill' }>;
type Report = (label: Label, id: string, message: string, line?: number, fix?: string) => void;

const validName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const portableLocations = new Set<Skill['location']>(['.agents', '.github', 'portable-plugin', 'dual-plugin']);
const claudeCodeLocations = new Set<Skill['location']>(['.claude', 'plugin', 'dual-plugin']);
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
// The VS Code skills documentation lists these for GitHub Copilot; all four are also Claude Code fields.
const copilotFields = new Set(['argument-hint', 'user-invocable', 'disable-model-invocation', 'context']);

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
  const report: Report = (label, id, message, line, fix) => {
    findings.push({ path: skill.path, line, label, id, message, fix });
  };
  const portable = portableLocations.has(skill.location);
  const claudeCode = claudeCodeLocations.has(skill.location);
  const copilot = skill.location === '.github';

  if (skill.nearMiss && folderScanned) {
    report('error', 'skill/file-name', `Named ${quote(basename(skill.path))}; tools look for exactly SKILL.md, so case-sensitive systems miss it`, undefined, 'rename it to SKILL.md');
  }

  const text = readText(skill.path);
  const lineCount = splitLines(text).length;
  if (lineCount >= 500) {
    report('warning', 'skill/length', `${lineCount} lines; the Agent Skills spec recommends keeping SKILL.md under 500`);
  }

  const frontmatter = parseFrontmatter(text);
  if (frontmatter.status === 'ok') {
    const colonLine = frontmatter.unquotedColonLine;
    if (colonLine) {
      const key = [...frontmatter.fields].find(([, field]) => field.line === colonLine)?.[0];
      const subject = key === undefined ? 'A value' : `The ${quote(key)} value`;
      const accepted = claudeCode ? 'Claude Code and lenient tools accept it' : 'lenient tools accept it';
      report('warning', 'skill/frontmatter', `${subject} has an unquoted ": "; ${accepted}, strict YAML parsers reject it`, colonLine, 'put the value in quotes');
    }
    checkName(frontmatter.fields.get('name'), basename(folder), portable, claudeCode, copilot, report);
    checkDescription(frontmatter.fields.get('description'), report);
    checkFieldValues(frontmatter.fields, portable, report);
    checkFieldNames(frontmatter.fields, portable, claudeCode, copilot, report);
  } else {
    checkFrontmatter(frontmatter, claudeCode, report);
  }

  const bodyLine = 'bodyLine' in frontmatter ? frontmatter.bodyLine : frontmatter.status === 'none' ? 1 : undefined;
  if (bodyLine !== undefined) checkReferences(text, bodyLine, folder, discovery, report);
  return findings;
}

function checkFrontmatter(frontmatter: Exclude<Frontmatter, { status: 'ok' }>, claudeCode: boolean, report: Report): void {
  const id = 'skill/frontmatter';
  if (frontmatter.status === 'none' && frontmatter.delimiterLine) {
    report('error', id, claudeCode ? 'Frontmatter must start on line 1; Claude Code reads the whole file as skill content' : 'Frontmatter must start on line 1', frontmatter.delimiterLine, 'remove the blank lines above the opening ---');
  } else if (frontmatter.status === 'none') {
    report('error', id, 'No YAML frontmatter, so the skill has no name or description fields', 1);
  } else if (frontmatter.status === 'unclosed') {
    report('error', id, 'Frontmatter has no closing ---', 1);
  } else if (frontmatter.status === 'invalid') {
    report('error', id, `Frontmatter YAML does not parse (${frontmatter.message})${claudeCode ? '; Claude Code loads the skill with no fields' : ''}`, frontmatter.line);
  } else {
    report('error', id, 'Frontmatter is not a set of key: value fields', 2);
  }
}

function checkName(
  field: Field | undefined,
  folderName: string,
  portable: boolean,
  claudeCode: boolean,
  copilot: boolean,
  report: Report,
): void {
  const id = 'skill/name';
  const folderIsName = validName.test(folderName) && folderName.length <= 64;
  if (!field || field.value === null || (typeof field.value === 'string' && field.value.trim() === '')) {
    const fix = folderIsName ? `add name: ${folderName}` : undefined;
    if (portable) report('error', id, `No name; the Agent Skills spec and ${copilot ? 'GitHub Copilot' : 'Codex'} require one`, field?.line ?? 1, fix);
    return;
  }

  const { value, line } = field;
  if (typeof value !== 'string') return report('warning', id, 'name must be a string', line);
  const normalized = value.trim().toLowerCase().replace(/[\s_-]+/g, '-').replace(/^-|-$/g, '');
  const fix = folderIsName && normalized === folderName ? `use name: ${folderName}` : undefined;
  if (claudeCode && (/[<>\p{Cc}\p{Cf}\p{Co}\p{Cn}]/u.test(value) || /^\s|\s$|\s\s|[^\S ]/u.test(value))) {
    return report('error', id, `name ${quote(value)} has characters Claude Code refuses, so the skill does not load`, line, fix);
  }
  const length = [...value].length;
  if (length > 64) return report('warning', id, `name is ${length} characters; the Agent Skills spec allows 64`, line);
  if (!/^[a-z0-9-]+$/.test(value)) {
    return /^[\p{Ll}\p{Nd}-]+$/u.test(value)
      ? report('warning', id, `name ${quote(value)} has non-ASCII letters; some tools accept only a-z, 0-9, and hyphens`, line)
      : report('warning', id, `Invalid name ${quote(value)}. Use only lowercase letters, digits, and hyphens`, line, fix);
  }
  if (/^-|-$|--/.test(value)) {
    return report('warning', id, `name ${quote(value)} must not start or end with a hyphen or contain two in a row`, line, fix);
  }
  if (value !== folderName) {
    report('warning', 'skill/name-mismatch', `name ${quote(value)} does not match the folder name ${quote(folderName)}`, line);
  }
}

function checkDescription(field: Field | undefined, report: Report): void {
  const id = 'skill/description';
  if (!field) return report('error', id, 'No description; agents use it to decide when to load the skill', 1);
  if (typeof field.value !== 'string' || field.value.trim() === '') {
    return report('error', id, 'description must be a non-empty string; agents use it to decide when to load the skill', field.line);
  }
  const length = [...field.value].length;
  if (length > 1024) report('warning', id, `description is ${length} characters; the Agent Skills spec allows 1024`, field.line);
}

function checkFieldValues(fields: Map<string, Field>, portable: boolean, report: Report): void {
  const id = 'skill/field-value';
  const compatibility = fields.get('compatibility');
  const value = compatibility?.value;
  if (compatibility && !(typeof value === 'string' && value.trim() !== '' && [...value].length <= 500)) {
    report('warning', id, 'compatibility must be a string of 1 to 500 characters', compatibility.line);
  }

  const metadata = fields.get('metadata');
  if (metadata && !(metadata.value instanceof Map)) {
    report('warning', id, 'metadata must be a mapping of keys to values', metadata.line);
  }

  const tools = fields.get('allowed-tools');
  if (portable && tools && typeof tools.value !== 'string') {
    report('warning', id, 'allowed-tools must be a space-separated string in the Agent Skills spec', tools.line);
  }
}

function checkFieldNames(fields: Map<string, Field>, portable: boolean, claudeCode: boolean, copilot: boolean, report: Report): void {
  const known = copilot ? [...specFields, ...copilotFields] : [...specFields, ...claudeCodeFields];
  for (const [key, field] of fields) {
    if (specFields.has(key)) continue;
    if (!claudeCodeFields.has(key)) {
      const suggestion = closest(key, known);
      report(
        'warning',
        'skill/unknown-field',
        copilot
          ? `Unknown field ${quote(key)}; GitHub Copilot does not document it`
          : claudeCode
            ? `Unknown field ${quote(key)}. Claude Code ignores it and stricter tools reject it`
            : `Unknown field ${quote(key)}; the Agent Skills spec does not define it, and stricter tools reject it`,
        field.line,
        suggestion && `did you mean ${quote(suggestion)}?`,
      );
    } else if (copilot) {
      if (!copilotFields.has(key)) {
        report('warning', 'skill/non-portable-field', `${quote(key)} is a Claude Code field; GitHub Copilot does not document it`, field.line);
      }
    } else if (portable) {
      const readers = copilotFields.has(key) ? 'Claude Code and GitHub Copilot field' : 'Claude Code field';
      report('warning', 'skill/non-portable-field', `${quote(key)} is a ${readers}; other tools that load this skill ignore or reject it`, field.line);
    }
  }
}

function checkReferences(text: string, bodyLine: number, folder: string, discovery: Discovery, report: Report): void {
  const id = 'skill/reference-path';

  for (const { target, line, suffix } of scanMarkdown(text, bodyLine).links) {
    if (target.startsWith('~')) continue;
    if (target.startsWith('/') || /^[a-z]:/i.test(target)) {
      report('warning', id, `${quote(target)} is an absolute path; use a path relative to the skill folder`, line);
      continue;
    }
    if (target.includes('\\')) {
      const converted = target.replace(/\\/g, '/');
      const convertedPath = resolve(folder, converted);
      const convertedInside = relative(folder, convertedPath);
      const leaves = convertedInside === '..' || convertedInside.startsWith(`..${sep}`);
      const known = suffix === '' && converted.length <= 60 && !leaves && pathStatus(discovery, convertedPath) === 'found';
      report('warning', id, `${quote(target)} uses backslashes; use forward slashes so it works on every system`, line, known ? `use ${quote(converted)}` : undefined);
      continue;
    }

    const resolved = resolve(folder, target);
    const inside = relative(folder, resolved);
    if (inside === '..' || inside.startsWith(`..${sep}`)) {
      report('warning', id, `${quote(target)} points outside the skill folder, so it breaks when the skill is copied on its own`, line);
      continue;
    }

    if (pathStatus(discovery, resolved) !== 'missing') continue;

    const variant = caseVariant(discovery, resolved);
    const exact = variant && relative(folder, variant).split(sep).join('/');
    report(
      'warning',
      'skill/missing-file',
      exact
        ? `${quote(target)} differs in letter case from ${quote(exact)}; most systems match paths exactly`
        : `${quote(target)} does not exist in the skill folder`,
      line,
      exact && suffix !== undefined && !exact.startsWith('..') && /^[^\s()<>]{1,60}$/.test(exact + suffix)
        ? `use ${quote(exact + suffix)}`
        : undefined,
    );
  }
}
