import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseFrontmatter, scanMarkdown, splitLines, type Frontmatter } from '../src/parse.js';

function fields(result: Frontmatter): Record<string, [unknown, number]> {
  assert.equal(result.status, 'ok');
  if (result.status !== 'ok') return {};
  return Object.fromEntries([...result.fields].map(([key, field]) => [key, [field.value, field.line]]));
}

function links(text: string, startLine?: number): string[] {
  return scanMarkdown(text, startLine).links.map((link) => `${link.line}:${link.target}`);
}

test('splitLines handles BOM, CRLF, CR, and a trailing newline', () => {
  assert.deepEqual(splitLines('\uFEFFa\r\nb\rc\n'), ['a', 'b', 'c']);
  assert.deepEqual(splitLines('a\n\n'), ['a', '']);
  assert.deepEqual(splitLines(''), []);
});

test('parses frontmatter with file line numbers, CRLF, and a BOM', () => {
  const result = parseFrontmatter(
    '\uFEFF---\r\nname: pdf\r\ndescription: "Use when: forms"\r\nmetadata:\r\n  version: "1"\r\n--- \r\n# Body\r\n',
  );
  assert.deepEqual(fields(result), {
    name: ['pdf', 2],
    description: ['Use when: forms', 3],
    metadata: [new Map([['version', '1']]), 4],
  });
  assert.equal(result.status === 'ok' && result.bodyLine, 7);
});

test('reports frontmatter that is missing, starts late, or is never closed', () => {
  assert.deepEqual(parseFrontmatter('# Title\n---\n'), { status: 'none' });
  assert.deepEqual(parseFrontmatter('\n---\nname: x\n---\n'), { status: 'none', delimiterLine: 2 });
  assert.deepEqual(parseFrontmatter('---\nname: x\n'), { status: 'unclosed' });
});

test('reports YAML errors with the file line and no source excerpt', () => {
  const quote = parseFrontmatter('---\nname: pdf\ndescription: "Use when asked\n---\n');
  assert.equal(quote.status, 'invalid');
  assert.equal(quote.status === 'invalid' && quote.line, 3);
  assert.equal(quote.status === 'invalid' && quote.message.includes('\n'), false);

  const duplicate = parseFrontmatter('---\nname: a\nname: b\n---\n');
  assert.equal(duplicate.status === 'invalid' && duplicate.line, 3);
});

test('reads an unquoted ": " in a value the way lenient parsers do, and says where', () => {
  const result = parseFrontmatter('---\nname: pdf\ndescription: Use when: forms\n---\n');
  assert.deepEqual(fields(result), { name: ['pdf', 2], description: ['Use when: forms', 3] });
  assert.equal(result.status === 'ok' && result.unquotedColonLine, 3);
  assert.equal(parseFrontmatter('---\nname: a: b\n\tbad: tab\n---\n').status, 'invalid');
});

test('distinguishes empty frontmatter from frontmatter that is not a mapping', () => {
  assert.deepEqual(parseFrontmatter('---\n# only a comment\n---\nbody\n'), { status: 'ok', fields: new Map(), bodyLine: 4 });
  assert.deepEqual(parseFrontmatter('---\n- a\n- b\n---\n'), { status: 'not-mapping', bodyLine: 5 });
  assert.deepEqual(parseFrontmatter('---\njust text\n---\n'), { status: 'not-mapping', bodyLine: 4 });
});

test('reads values with YAML 1.2 core rules', () => {
  assert.deepEqual(fields(parseFrontmatter('---\nenabled: yes\nversion: 1.0\nreleased: 2024-01-01\n---\n')), {
    enabled: ['yes', 2],
    version: [1, 3],
    released: ['2024-01-01', 4],
  });
});

test('keeps untrusted keys and aliases harmless', () => {
  const proto = fields(parseFrontmatter('---\n__proto__:\n  polluted: true\nname: x\n---\n'));
  assert.deepEqual(Object.keys(proto), ['__proto__', 'name']);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);

  const levels = ['a: &a [x, x, x, x, x, x, x, x, x, x]'];
  for (let i = 1; i < 6; i++) levels.push(`l${i}: &l${i} [${Array(10).fill(i === 1 ? '*a' : `*l${i - 1}`).join(', ')}]`);
  const bomb = parseFrontmatter(`---\n${levels.join('\n')}\n---\n`);
  assert.equal(bomb.status, 'invalid');
});

test('caps YAML error messages so file content cannot flood a finding', () => {
  const result = parseFrontmatter(`---\na: *${'x'.repeat(5000)}\n---\n`);
  assert.equal(result.status, 'invalid');
  assert.ok(result.status === 'invalid' && result.message.length <= 100);
});

test('scans a long line of unmatched backtick runs in linear time', () => {
  const line = Array.from({ length: 2500 }, (_, i) => `${'`'.repeat(i + 1)} [x](${i}.md) `).join('');
  const start = Date.now();
  assert.equal(scanMarkdown(line).links.length, 2500);
  assert.ok(Date.now() - start < 2000, `took ${Date.now() - start} ms`);
});

test('scans repeated malformed link destinations in linear time', () => {
  const lines = {
    '[a](': '[a]('.repeat(50_000),
    '[a](<': '[a](<'.repeat(200_000),
    '[a](< then >)': `${'[a](<'.repeat(20_000)}x.md>)`,
    '[a]( nested': `${'[a]('.repeat(10_000)}x.md${')'.repeat(10_000)}`,
  };
  for (const [name, line] of Object.entries(lines)) {
    const start = Date.now();
    scanMarkdown(line);
    assert.ok(Date.now() - start < 2000, `${name} took ${Date.now() - start} ms`);
  }
});

test('still finds valid links beside malformed link destinations', () => {
  assert.deepEqual(links(`${'[a]('.repeat(5000)}[b](ok.md)`), ['1:ok.md']);
  assert.deepEqual(links(`${'[a](<'.repeat(5000)}[b](ok.md)`), ['1:ok.md']);
  assert.deepEqual(links(`${'[a](<'.repeat(5000)}x.md>) [c](y.md)`), ['1:x.md', '1:y.md']);
  assert.deepEqual(links('[a]([b](c.md) [d](e.md)'), ['1:c.md', '1:e.md']);
});

test('reads up to 32 nested parentheses in a link destination and none beyond', () => {
  const nested = (depth: number) => `f${'('.repeat(depth)}${')'.repeat(depth)}.md`;
  assert.deepEqual(links(`[a](${nested(32)})`), [`1:${nested(32)}`]);
  assert.deepEqual(links(`[a](${nested(33)})`), []);
});

test('extracts local link targets with line numbers', () => {
  assert.deepEqual(
    links(
      [
        '[ref](reference.md) and ![logo](assets/logo.png "Logo")',
        '[spaced](<docs/my file.md>) [parens](docs/file(1).md)',
        '[anchor](docs/setup.md#install) [encoded](my%20file.md) [query](a.md?x=1)',
        '[windows](C:\\docs\\a.md) [absolute](/etc/x.md) [backslash](scripts\\run.py)',
      ].join('\n'),
    ),
    [
      '1:reference.md',
      '1:assets/logo.png',
      '2:docs/my file.md',
      '2:docs/file(1).md',
      '3:docs/setup.md',
      '3:my file.md',
      '3:a.md',
      '4:C:\\docs\\a.md',
      '4:/etc/x.md',
      '4:scripts\\run.py',
    ],
  );
});

test('ignores URLs, anchors, placeholders, escaped and unfinished links', () => {
  assert.deepEqual(
    links(
      [
        '[web](https://example.com) [mail](mailto:a@b.c) [cdn](//cdn.example.com/x.js) [top](#usage)',
        '[example](path/to/file.md) [name](docs/<name>.md) [glob](src/*.ts) [env]($HOME/x.md) [more](...)',
        '\\[escaped](a.md) [unfinished](b.md',
      ].join('\n'),
    ),
    [],
  );
});

test('ignores links in code and HTML comments', () => {
  const text = [
    '`[inline](a.md)` and ``code with ` [double](b.md)``',
    '````md',
    '[fenced](c.md)',
    '```',
    '[still fenced](d.md)',
    '````',
    '~~~',
    '[tilde](e.md)',
    '~~~',
    '',
    '    [indented](f.md)',
    '',
    '    [still indented](g.md)',
    '<!-- [comment](h.md) --> [after comment](i.md)',
    '<!-- multi',
    '[inside](j.md)',
    '--> [after multi](k.md)',
    '- item',
    '    [nested list text](l.md)',
    'unclosed ` [literal backtick](m.md)',
  ].join('\n');
  assert.deepEqual(links(text), ['14:i.md', '17:k.md', '19:l.md', '20:m.md']);
});

test('ignores fenced code inside lists and blockquotes, but not list text after it', () => {
  const text = [
    '- Setup',
    '  - Install',
    '    ```bash',
    '    @scripts/setup.md [nested fence](a.md)',
    '    ```',
    '    [after nested fence](b.md)',
    '- ~~~',
    '  [fence on the marker line](c.md)',
    '  ~~~',
    '1. ```md',
    '   [ordered](d.md)',
    '   ```',
    '> ```',
    '> [quoted fence](e.md)',
    '> ```',
    '> > ```',
    '> > [nested quote](f.md)',
    '> > ```',
    '',
    '>     [indented code in a quote](g.md)',
    '',
    '[after](h.md)',
  ].join('\n');
  assert.deepEqual(links(text), ['6:b.md', '22:h.md']);
  assert.deepEqual(scanMarkdown(text).imports, []);
});

test('closes a fence only at its own level', () => {
  const text = [
    '```markdown',
    '- item',
    '    ```',
    '    [example](a.md)',
    '    ```',
    '> ```',
    '> [quoted example](b.md)',
    '```',
    '[after fence](c.md)',
    '> ```',
    '> [unclosed quote fence](d.md)',
    '',
    '[after quote](e.md)',
  ].join('\n');
  assert.deepEqual(links(text), ['9:c.md', '13:e.md']);
});

test('ignores code spans that continue onto the next lines of a paragraph', () => {
  const text = [
    'Run `cat',
    '@docs/a.md [in span](a.md)',
    'more` then [after span](b.md).',
    '- Use `npm',
    '  test [in list span](c.md)` here',
    '',
    '- item `x',
    '- item [next item](d.md) y`',
    '# Heading `x',
    '[below heading](e.md) y`',
    '',
    'unclosed ` [stray](f.md)',
    '[next line](g.md)',
  ].join('\n');
  assert.deepEqual(links(text), ['3:b.md', '8:d.md', '10:e.md', '12:f.md', '13:g.md']);
  assert.deepEqual(scanMarkdown(text).imports, []);
});

test('starts scanning at the given line', () => {
  assert.deepEqual(links('---\nname: x\n---\n[body](a.md)\n', 4), ['4:a.md']);
});

test('recognizes imports and marks which look like paths', () => {
  const { imports } = scanMarkdown(
    [
      '@AGENTS.md',
      'See @docs/rules.md, @./local and (@../up.md).',
      '@"docs/style guide.md" @Design\\ Docs/api.md',
      '@types/node @alice @Component @README user@example.com',
      '`@inline.md`',
      '```',
      '@fenced.md',
      '```',
    ].join('\n'),
  );
  assert.deepEqual(
    imports.map((item) => `${item.line}:${item.path}${item.quoted ? ' quoted' : ''}${item.pathLike ? ' path' : ''}`),
    [
      '1:AGENTS.md path',
      '2:docs/rules.md path',
      '2:./local path',
      '2:../up.md path',
      '3:docs/style guide.md quoted path',
      '3:Design Docs/api.md path',
      '4:types/node',
      '4:alice',
      '4:Component',
      '4:README',
    ],
  );
});
