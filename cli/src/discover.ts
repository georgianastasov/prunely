import { lstatSync, readdirSync, type Dirent } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseFrontmatter } from './parse.js';
import { readText } from './read.js';

type SkillLocation = '.claude' | '.agents' | '.github' | 'plugin' | 'portable-plugin' | 'dual-plugin';
type AgentLocation = '.claude' | 'plugin' | '.github' | 'copilot-plugin';
type PluginKind = 'claude' | 'portable' | 'dual';

export type DiscoveredFile =
  | { family: 'skill'; path: string; location: SkillLocation; nearMiss: boolean }
  | { family: 'agent'; path: string; location: AgentLocation }
  | { family: 'instructions'; path: string; nearMiss: boolean; copilot?: 'repository' | 'path' };

export interface Discovery {
  root: string;
  files: DiscoveredFile[];
  paths: Set<string>;
  skipped: string[];
  symlinks: string[];
}

const skippedDirectories = new Set(['.git', 'node_modules']);
const agentPluginsSchemas = new Set([
  'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
  'https://agent-plugins.org/schemas/1.1.0/plugin.schema.json',
]);
const instructionNearMisses = new Set(['AGENT.md', 'AGENTS.local.md']);

export function discover(target: string): Discovery {
  const root = resolve(target);
  const stat = lstatSync(root, { throwIfNoEntry: false });
  if (!stat) throw new Error(`path not found: ${target}`);

  const discovery: Discovery = { root, files: [], paths: new Set(), skipped: [], symlinks: [] };
  const plugins = new Map<string, PluginKind>();
  if (stat.isSymbolicLink()) {
    discovery.symlinks.push(root);
    return discovery;
  }
  discovery.paths.add(root);
  if (stat.isDirectory()) walk(root, plugins, discovery);
  else if (stat.isFile()) add(root, plugins, discovery);
  return discovery;
}

export function pathStatus(discovery: Discovery, path: string): 'found' | 'missing' | 'unverifiable' {
  const inside = relative(discovery.root, path);
  if (inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) return 'unverifiable';
  const blocked = [...discovery.skipped, ...discovery.symlinks].some((entry) => path === entry || path.startsWith(entry + sep));
  if (blocked) return 'unverifiable';
  return discovery.paths.has(path) ? 'found' : 'missing';
}

// One lookup per scan: discovery.paths does not change after discover(). A lower-case form shared by several paths maps to undefined.
const lowerCasePaths = new WeakMap<Set<string>, Map<string, string | undefined>>();

export function caseVariant(discovery: Discovery, path: string): string | undefined {
  let lookup = lowerCasePaths.get(discovery.paths);
  if (!lookup) {
    lookup = new Map();
    for (const entry of discovery.paths) {
      const key = entry.toLowerCase();
      lookup.set(key, lookup.has(key) ? undefined : entry);
    }
    lowerCasePaths.set(discovery.paths, lookup);
  }
  return lookup.get(path.toLowerCase());
}

function walk(dir: string, plugins: Map<string, PluginKind>, discovery: Discovery): void {
  const entries = readdirSync(dir, { withFileTypes: true }).sort(byName);
  const kind = pluginKind(dir, entries);
  if (kind) plugins.set(dir, kind);

  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      discovery.symlinks.push(path);
    } else if (entry.isDirectory() && skippedDirectories.has(entry.name)) {
      discovery.skipped.push(path);
    } else {
      discovery.paths.add(path);
      if (entry.isDirectory()) walk(path, plugins, discovery);
      else if (entry.isFile()) add(path, plugins, discovery);
    }
  }
}

function add(path: string, plugins: Map<string, PluginKind>, discovery: Discovery): void {
  const file = classify(path, plugins);
  if (file) discovery.files.push(file);
}

function classify(path: string, plugins: Map<string, PluginKind>): DiscoveredFile | undefined {
  const name = basename(path);
  if (name === 'CLAUDE.md' || name === 'AGENTS.md') return { family: 'instructions', path, nearMiss: false };

  const skillsDir = dirname(dirname(path));
  if (name.toLowerCase() === 'skill.md' && basename(skillsDir) === 'skills') {
    const location = skillLocation(dirname(skillsDir), plugins);
    if (location) return { family: 'skill', path, location, nearMiss: name !== 'SKILL.md' };
  }

  if (name.endsWith('.md')) {
    const location = agentLocation(path, plugins);
    if (location) return { family: 'agent', path, location };
  }

  const copilot = copilotInstructions(path, name);
  if (copilot) return copilot;

  const lower = name.toLowerCase();
  if (lower === 'claude.md' || lower === 'agents.md' || instructionNearMisses.has(name)) {
    return { family: 'instructions', path, nearMiss: true };
  }
}

function copilotInstructions(path: string, name: string): DiscoveredFile | undefined {
  if (basename(dirname(path)) === '.github' && name.toLowerCase() === 'copilot-instructions.md') {
    return { family: 'instructions', path, nearMiss: name !== 'copilot-instructions.md', copilot: 'repository' };
  }
  if (!name.endsWith('.md') || !inInstructionsFolder(path)) return undefined;
  if (name.endsWith('.instructions.md')) return { family: 'instructions', path, nearMiss: false, copilot: 'path' };
  // Copilot ignores other names there; a file that sets applyTo is clearly meant as an instruction file, and README.md is not.
  const frontmatter = parseFrontmatter(readText(path));
  return frontmatter.status === 'ok' && frontmatter.fields.has('applyTo')
    ? { family: 'instructions', path, nearMiss: true, copilot: 'path' }
    : undefined;
}

function inInstructionsFolder(path: string): boolean {
  for (let current = dirname(path); current !== dirname(current); current = dirname(current)) {
    if (basename(current) === 'instructions' && basename(dirname(current)) === '.github') return true;
  }
  return false;
}

function skillLocation(base: string, plugins: Map<string, PluginKind>): SkillLocation | undefined {
  const name = basename(base);
  if (name === '.claude' || name === '.agents' || name === '.github') return name;
  const kind = plugins.get(base);
  if (kind === 'claude') return 'plugin';
  if (kind === 'portable') return 'portable-plugin';
  if (kind === 'dual') return 'dual-plugin';
}

function agentLocation(path: string, plugins: Map<string, PluginKind>): AgentLocation | undefined {
  for (let current = dirname(path); current !== dirname(current); current = dirname(current)) {
    if (basename(current) !== 'agents') continue;
    const parent = dirname(current);
    if (basename(parent) === '.claude') return '.claude';
    if (basename(parent) === '.github') return '.github';
    if (basename(parent) === 'com.github.copilot' && path.endsWith('.agent.md') && isAgentPlugin(dirname(parent), plugins)) {
      return 'copilot-plugin';
    }
    const kind = plugins.get(parent);
    if (kind === 'claude' || kind === 'dual') return 'plugin';
  }
}

// Copilot reads com.github.copilot/ only in plugins whose root plugin.json declares an Agent Plugins $schema.
function isAgentPlugin(root: string, plugins: Map<string, PluginKind>): boolean {
  const kind = plugins.get(root);
  if (kind !== 'portable' && kind !== 'dual') return false;
  const text = readText(join(root, 'plugin.json')).replace(/^﻿/, '');
  let manifest: unknown;
  try {
    manifest = JSON.parse(text);
  } catch {
    return false;
  }
  return typeof manifest === 'object' && manifest !== null && '$schema' in manifest && typeof manifest.$schema === 'string' && agentPluginsSchemas.has(manifest.$schema);
}

function pluginKind(dir: string, entries: Dirent[]): PluginKind | undefined {
  const claudeDir = entries.find((entry) => entry.name === '.claude-plugin');
  const portableFile = entries.find((entry) => entry.name === 'plugin.json');
  const claude = Boolean(claudeDir?.isDirectory() && isManifest(join(dir, '.claude-plugin', 'plugin.json')));
  const portable = Boolean(portableFile?.isFile() && isManifest(join(dir, 'plugin.json')));
  if (claude && portable) return 'dual';
  if (claude) return 'claude';
  if (portable) return 'portable';
}

function isManifest(path: string): boolean {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return false;
  const text = readText(path).replace(/^﻿/, '');
  let manifest: unknown;
  try {
    manifest = JSON.parse(text);
  } catch {
    return false;
  }
  return (
    typeof manifest === 'object' &&
    manifest !== null &&
    'name' in manifest &&
    typeof manifest.name === 'string' &&
    manifest.name.trim() !== ''
  );
}

function byName(a: Dirent, b: Dirent): number {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}
