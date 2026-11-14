import { isMap, isScalar, LineCounter, parseDocument } from 'yaml';

export interface Field {
  value: unknown;
  line: number;
}

export type Frontmatter =
  | { status: 'none'; delimiterLine?: number }
  | { status: 'unclosed' }
  | { status: 'invalid'; message: string; line: number; bodyLine: number }
  | { status: 'not-mapping'; bodyLine: number }
  | { status: 'ok'; fields: Map<string, Field>; bodyLine: number; unquotedColonLine?: number };

export interface Link {
  target: string;
  line: number;
}

export interface Import {
  path: string;
  line: number;
  quoted: boolean;
  pathLike: boolean;
}

const delimiter = /^---[ \t]*$/;
const linkStart = /(?<!\\)!?\[(?:[^[\]\\]|\\.|\[[^[\]]*\])*\]\(/g;
const importToken = /(?<=^|[\s(])@(?:"([^"]*)"|'([^']*)'|((?:\\ |\S)+))/g;

export function splitLines(text: string): string[] {
  const normalized = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').replace(/\n$/, '');
  return normalized === '' ? [] : normalized.split('\n');
}

export function parseFrontmatter(text: string): Frontmatter {
  const lines = splitLines(text);
  if (!delimiter.test(lines[0] ?? '')) {
    const first = lines.findIndex((line) => line.trim() !== '');
    return first > 0 && delimiter.test(lines[first]) ? { status: 'none', delimiterLine: first + 1 } : { status: 'none' };
  }

  const end = lines.findIndex((line, index) => index > 0 && delimiter.test(line));
  if (end === -1) return { status: 'unclosed' };
  return parseYaml(lines.slice(1, end).join('\n'), end + 2);
}

function parseYaml(source: string, bodyLine: number): Frontmatter {
  const strict = parseMapping(source, bodyLine);
  if (strict.status !== 'invalid') return strict;

  let unquotedColonLine: number | undefined;
  const repaired = source.split('\n').map((line, index) => {
    const match = /^([\w-]+):[ \t]+([^"'[{|>&*!#\s].*)$/.exec(line);
    if (!match || !match[2].includes(': ')) return line;
    unquotedColonLine ??= index + 2;
    return `${match[1]}: ${JSON.stringify(match[2].trimEnd())}`;
  });
  if (unquotedColonLine === undefined) return strict;

  const lenient = parseMapping(repaired.join('\n'), bodyLine);
  return lenient.status === 'ok' ? { ...lenient, unquotedColonLine } : strict;
}

function parseMapping(source: string, bodyLine: number): Frontmatter {
  const lineCounter = new LineCounter();
  const doc = parseDocument(source, { lineCounter, prettyErrors: false });
  const fileLine = (offset: number) => lineCounter.linePos(offset).line + 1;

  const [error] = doc.errors;
  if (error) return { status: 'invalid', message: shorten(error.message), line: fileLine(error.pos[0]), bodyLine };
  if (doc.contents === null) return { status: 'ok', fields: new Map(), bodyLine };
  if (!isMap(doc.contents)) return { status: 'not-mapping', bodyLine };

  let data: unknown;
  try {
    data = doc.toJS({ mapAsMap: true });
  } catch (error) {
    return { status: 'invalid', message: shorten(error instanceof Error ? error.message : String(error)), line: 2, bodyLine };
  }
  if (!(data instanceof Map)) return { status: 'not-mapping', bodyLine };

  const fields = new Map<string, Field>();
  for (const pair of doc.contents.items) {
    if (isScalar(pair.key) && pair.key.range) {
      fields.set(String(pair.key.value), { value: data.get(pair.key.value), line: fileLine(pair.key.range[0]) });
    }
  }
  return { status: 'ok', fields, bodyLine };
}

function shorten(message: string): string {
  return message.length > 100 ? `${message.slice(0, 97)}...` : message;
}

export function scanMarkdown(text: string, startLine = 1): { links: Link[]; imports: Import[] } {
  const links: Link[] = [];
  const imports: Import[] = [];
  const comment = { open: false };
  let fence: string | undefined;
  let indentedCode = false;
  let previousBlank = true;

  const isCode = (line: string, blank: boolean): boolean => {
    if (fence) {
      const closing = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (closing && closing[1][0] === fence[0] && closing[1].length >= fence.length) fence = undefined;
      return true;
    }
    const opening = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (opening && !(opening[1][0] === '`' && line.slice(opening[0].length).includes('`'))) {
      fence = opening[1];
      return true;
    }
    if (blank) return false;
    indentedCode = /^( {4}|\t)/.test(line) && (indentedCode || previousBlank);
    return indentedCode;
  };

  const lines = splitLines(text);
  for (let index = startLine - 1; index < lines.length; index++) {
    const line = lines[index];
    const blank = line.trim() === '';
    const code = !comment.open && isCode(line, blank);
    previousBlank = blank;
    if (!code) collect(visibleText(line, comment), index + 1, links, imports);
  }
  return { links, imports };
}

function visibleText(line: string, comment: { open: boolean }): string {
  const closingRun = backtickRuns(line);
  let visible = '';
  let i = 0;
  while (i < line.length) {
    if (comment.open) {
      const end = line.indexOf('-->', i);
      if (end === -1) break;
      comment.open = false;
      visible += ' ';
      i = end + 3;
    } else if (line.startsWith('<!--', i)) {
      comment.open = true;
      i += 4;
    } else if (line[i] === '`') {
      let run = 1;
      while (line[i + run] === '`') run++;
      const close = closingRun(i, run);
      visible += close === -1 ? line.slice(i, i + run) : ' ';
      i = close === -1 ? i + run : close + run;
    } else if (line[i] === '\\') {
      visible += line.slice(i, i + 2);
      i += 2;
    } else {
      visible += line[i];
      i++;
    }
  }
  return visible;
}

function backtickRuns(line: string): (after: number, length: number) => number {
  const starts = new Map<number, number[]>();
  for (let i = 0; i < line.length; ) {
    if (line[i] !== '`') {
      i++;
      continue;
    }
    let run = 1;
    while (line[i + run] === '`') run++;
    const positions = starts.get(run);
    if (positions) positions.push(i);
    else starts.set(run, [i]);
    i += run;
  }

  const cursors = new Map<number, number>();
  return (after, length) => {
    const positions = starts.get(length) ?? [];
    let cursor = cursors.get(length) ?? 0;
    while (cursor < positions.length && positions[cursor] <= after) cursor++;
    cursors.set(length, cursor);
    return cursor < positions.length ? positions[cursor] : -1;
  };
}

function collect(line: string, lineNumber: number, links: Link[], imports: Import[]): void {
  for (const match of line.matchAll(linkStart)) {
    const target = destination(line, match.index + match[0].length);
    const path = target === undefined ? undefined : localPath(target);
    if (path !== undefined) links.push({ target: path, line: lineNumber });
  }

  for (const match of line.matchAll(importToken)) {
    const quoted = match[1] ?? match[2];
    const path = quoted ?? match[3].replace(/[.,;:!?)\]}'"]+$/, '').replace(/\\ /g, ' ');
    if (path !== '') imports.push({ path, line: lineNumber, quoted: quoted !== undefined, pathLike: isPathLike(path) });
  }
}

function destination(line: string, start: number): string | undefined {
  let i = start;
  while (line[i] === ' ' || line[i] === '\t') i++;

  let target: string;
  if (line[i] === '<') {
    const end = line.indexOf('>', i + 1);
    if (end === -1) return undefined;
    target = line.slice(i + 1, end);
    i = end + 1;
  } else {
    const begin = i;
    let depth = 0;
    for (; i < line.length; i++) {
      const char = line[i];
      if (char === '\\') i++;
      else if (char === ' ' || char === '\t') break;
      else if (char === '(') depth++;
      else if (char === ')' && depth-- === 0) break;
    }
    target = line.slice(begin, i);
  }

  while (line[i] === ' ' || line[i] === '\t') i++;
  return [')', '"', "'", '('].includes(line[i]) ? target : undefined;
}

function localPath(target: string): string | undefined {
  const path = target.replace(/\\([!-/:-@[-`{-~])/g, '$1').split(/[#?]/)[0];
  const scheme = /^[a-z][a-z0-9+.-]*:/i.test(path) && !/^[a-z]:[\\/]/i.test(path);
  if (path === '' || scheme || path.startsWith('//')) return undefined;

  const decoded = decode(path);
  const placeholder = /[<>{}*$]|\.\.\./.test(decoded) || /^(\.\/)?path\/to\//.test(decoded);
  return placeholder ? undefined : decoded;
}

function decode(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

function isPathLike(path: string): boolean {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return /^\.\.?\//.test(path) || /\.md$/i.test(path) || (path.includes('/') && /\.[a-z0-9]+$/i.test(name));
}
