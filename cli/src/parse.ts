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
  // The "#..." or "?..." part as written, "" if none; undefined when a Markdown escape makes it uncertain.
  suffix?: string;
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
const quotePrefix = /^(?: {0,3}> ?)*/;
const markdownEscape = /\\([!-/:-@[-`{-~])/g;
const fenceOpening = /^([ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?)(`{3,}|~{3,})(.*)$/;
const fenceClosing = /^([ \t]*)(`{3,}|~{3,})[ \t]*$/;
// Anything that might start a new block ends a paragraph, so a stray backtick cannot hide the next block.
const blockStart = /^[ \t]*(?:[-*+#|<=_]|`{3}|~{3}|\d{1,9}[.)])/;
const maxParenDepth = 32;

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

export function frontmatterProblem(frontmatter: Exclude<Frontmatter, { status: 'none' | 'ok' }>): { problem: string; line: number } {
  if (frontmatter.status === 'invalid') return { problem: `YAML does not parse (${frontmatter.message})`, line: frontmatter.line };
  if (frontmatter.status === 'unclosed') return { problem: 'has no closing ---', line: 1 };
  return { problem: 'is not a set of key: value fields', line: 2 };
}

// For a file whose frontmatter does not parse: does the block that opens it set one of these keys?
export function setsFrontmatterField(text: string, fields: Set<string>): boolean {
  const lines = splitLines(text);
  const start = lines.findIndex((line) => line.trim() !== '');
  for (let i = start + 1; i < lines.length && !/^---[ \t]*$/.test(lines[i]); i++) {
    if (fields.has(/^([\w-]+)[ \t]*:/.exec(lines[i])?.[1] ?? '')) return true;
  }
  return false;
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
  let fence: { marker: string; indent: number; depth: number } | undefined;
  let indentedCode = false;
  let previousBlank = true;

  const isCode = (content: string, depth: number, blank: boolean): boolean => {
    if (fence && depth < fence.depth) fence = undefined;
    if (fence) {
      const closing = fenceClosing.exec(content);
      if (
        closing &&
        depth === fence.depth &&
        closing[2][0] === fence.marker[0] &&
        closing[2].length >= fence.marker.length &&
        width(closing[1]) <= fence.indent + 3
      ) {
        fence = undefined;
      }
      return true;
    }
    if (blank) return false;
    indentedCode = /^( {4}|\t)/.test(content) && (indentedCode || previousBlank);
    if (indentedCode) return true;
    const opening = fenceOpening.exec(content);
    if (!opening || (opening[2][0] === '`' && opening[3].includes('`'))) return false;
    fence = { marker: opening[2], indent: width(opening[1]), depth };
    return true;
  };

  const lines = splitLines(text);
  for (let index = startLine - 1; index < lines.length; index++) {
    const { depth, content } = unquote(lines[index]);
    const blank = content.trim() === '';
    const code = !comment.open && isCode(content, depth, blank);
    previousBlank = blank;
    if (code) continue;

    let end = index + 1;
    if (!blank && !/^[ \t]*[#|]/.test(content)) {
      for (; end < lines.length; end++) {
        const next = unquote(lines[end]);
        if (next.depth !== depth || next.content.trim() === '' || blockStart.test(next.content)) break;
      }
    }
    const visible = visibleText(lines.slice(index, end).join('\n'), comment).split('\n');
    visible.forEach((line, offset) => collect(line, index + offset + 1, links, imports));
    index = end - 1;
  }
  return { links, imports };
}

function unquote(line: string): { depth: number; content: string } {
  const prefix = quotePrefix.exec(line)?.[0] ?? '';
  return { depth: prefix.split('>').length - 1, content: line.slice(prefix.length) };
}

function width(indent: string): number {
  return indent.replace(/\t/g, '    ').length;
}

function visibleText(text: string, comment: { open: boolean }): string {
  const closingRun = backtickRuns(text);
  const hidden = (from: number, to: number) => ` ${text.slice(from, to).replace(/[^\n]/g, '')}`;
  let visible = '';
  let i = 0;
  while (i < text.length) {
    if (comment.open) {
      const end = text.indexOf('-->', i);
      if (end === -1) break;
      comment.open = false;
      visible += hidden(i, end);
      i = end + 3;
    } else if (text.startsWith('<!--', i)) {
      comment.open = true;
      i += 4;
    } else if (text[i] === '`') {
      let run = 1;
      while (text[i + run] === '`') run++;
      const close = closingRun(i, run);
      visible += close === -1 ? text.slice(i, i + run) : hidden(i, close);
      i = close === -1 ? i + run : close + run;
    } else if (text[i] === '\\') {
      visible += text.slice(i, i + 2);
      i += 2;
    } else {
      visible += text[i];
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
    if (target === undefined) continue;
    const path = localPath(target);
    const suffix = target.replace(markdownEscape, '$1') === target ? target.slice(target.search(/[#?]|$/)) : undefined;
    if (path !== undefined) links.push({ target: path, line: lineNumber, suffix });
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

  // Each scan stops at the next "<" or ">", or after maxParenDepth open parentheses, so a line of repeated
  // "[a](" or "[a](<" is read in linear time. CommonMark allows both limits.
  let target: string;
  if (line[i] === '<') {
    let end = i + 1;
    while (end < line.length && line[end] !== '>' && line[end] !== '<') end++;
    if (line[end] !== '>') return undefined;
    target = line.slice(i + 1, end);
    i = end + 1;
  } else {
    const begin = i;
    let depth = 0;
    for (; i < line.length; i++) {
      const char = line[i];
      if (char === '\\') i++;
      else if (char === ' ' || char === '\t') break;
      else if (char === '(') {
        if (++depth > maxParenDepth) return undefined;
      } else if (char === ')' && depth-- === 0) break;
    }
    target = line.slice(begin, i);
  }

  while (line[i] === ' ' || line[i] === '\t') i++;
  return [')', '"', "'", '('].includes(line[i]) ? target : undefined;
}

function localPath(target: string): string | undefined {
  const path = target.replace(markdownEscape, '$1').split(/[#?]/)[0];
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
