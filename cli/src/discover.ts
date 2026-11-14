import { lstatSync, readdirSync, readFileSync, type Dirent } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

type SkillLocation = '.claude' | '.agents' | 'plugin';
type AgentLocation = '.claude' | 'plugin';
type PluginKind = 'claude' | 'portable';

export type DiscoveredFile =
  | { family: 'skill'; path: string; location: SkillLocation; nearMiss: boolean }
  | { family: 'agent'; path: string; location: AgentLocation }
  | { family: 'instructions'; path: string; nearMiss: boolean };

export interface Discovery {
  root: string;
  files: DiscoveredFile[];
  skipped: string[];
  symlinks: string[];
}

const skippedDirectories = new Set(['.git', 'node_modules']);
const instructionNearMisses = new Set(['AGENT.md', 'AGENTS.local.md']);

export function discover(target: string): Discovery {
  const root = resolve(target);
  const stat = lstatSync(root, { throwIfNoEntry: false });
  if (!stat) throw new Error(`path not found: ${target}`);

  const discovery: Discovery = { root, files: [], skipped: [], symlinks: [] };
  const plugins = new Map<string, PluginKind>();
  if (stat.isSymbolicLink()) discovery.symlinks.push(root);
  else if (stat.isDirectory()) walk(root, plugins, discovery);
  else if (stat.isFile()) add(root, plugins, discovery);
  return discovery;
}

function walk(dir: string, plugins: Map<string, PluginKind>, discovery: Discovery): void {
  const entries = readdirSync(dir, { withFileTypes: true }).sort(byName);
  const kind = pluginKind(dir, entries);
  if (kind) plugins.set(dir, kind);

  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink()) discovery.symlinks.push(path);
    else if (entry.isDirectory() && skippedDirectories.has(entry.name)) discovery.skipped.push(path);
    else if (entry.isDirectory()) walk(path, plugins, discovery);
    else if (entry.isFile()) add(path, plugins, discovery);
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
    const location = agentLocation(dirname(path), plugins);
    if (location) return { family: 'agent', path, location };
  }

  const lower = name.toLowerCase();
  if (lower === 'claude.md' || lower === 'agents.md' || instructionNearMisses.has(name)) {
    return { family: 'instructions', path, nearMiss: true };
  }
}

function skillLocation(base: string, plugins: Map<string, PluginKind>): SkillLocation | undefined {
  const name = basename(base);
  if (name === '.claude' || name === '.agents') return name;
  if (plugins.has(base)) return 'plugin';
}

function agentLocation(dir: string, plugins: Map<string, PluginKind>): AgentLocation | undefined {
  for (let current = dir; current !== dirname(current); current = dirname(current)) {
    if (basename(current) !== 'agents') continue;
    const parent = dirname(current);
    if (basename(parent) === '.claude') return '.claude';
    if (plugins.get(parent) === 'claude') return 'plugin';
  }
}

function pluginKind(dir: string, entries: Dirent[]): PluginKind | undefined {
  const claudeDir = entries.find((entry) => entry.name === '.claude-plugin');
  if (claudeDir?.isDirectory() && isManifest(join(dir, '.claude-plugin', 'plugin.json'))) return 'claude';
  const portable = entries.find((entry) => entry.name === 'plugin.json');
  if (portable?.isFile() && isManifest(join(dir, 'plugin.json'))) return 'portable';
}

function isManifest(path: string): boolean {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return false;
  const text = readFileSync(path, 'utf8').replace(/^﻿/, '');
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
