import { inline, parse } from '../../../packages/host/studio-seed/plugins/@studio/markdown/parse';

describe('inline markdown', () => {
  it('reads bold, italic, code, strike and links', () => {
    expect(inline('a **b** *c* `d` ~~e~~ [f](https://x.dev)')).toEqual([
      { text: 'a ' },
      { text: 'b', bold: true },
      { text: ' ' },
      { text: 'c', italic: true },
      { text: ' ' },
      { text: 'd', code: true },
      { text: ' ' },
      { text: 'e', strike: true },
      { text: ' ' },
      { text: 'f', link: 'https://x.dev' },
    ]);
  });

  it('nests emphasis inside bold and links', () => {
    expect(inline('**a *b* c**')).toEqual([{ text: 'a ', bold: true }, { text: 'b', bold: true, italic: true }, { text: ' c', bold: true }]);
    expect(inline('[**go**](https://x.dev)')).toEqual([{ text: 'go', bold: true, link: 'https://x.dev' }]);
  });

  it('keeps markup inside code as text', () => {
    expect(inline('`**not bold**`')).toEqual([{ text: '**not bold**', code: true }]);
  });

  it('links bare URLs without the trailing full stop', () => {
    expect(inline('See https://x.dev/a.')).toEqual([{ text: 'See ' }, { text: 'https://x.dev/a', link: 'https://x.dev/a' }, { text: '.' }]);
  });

  it('leaves underscores in names alone', () => {
    expect(inline('open my_file_name.ts')).toEqual([{ text: 'open my_file_name.ts' }]);
  });

  it('reads __bold__ as bold, not as italic around underscores', () => {
    expect(inline('__a__')).toEqual([{ text: 'a', bold: true }]);
  });

  it('shows escaped markers as they are', () => {
    expect(inline('a \\*b\\* \\_c\\_')).toEqual([{ text: 'a *b* _c_' }]);
    expect(inline('**x\\*y**')).toEqual([{ text: 'x*y', bold: true }]);
  });

  it('shows an unclosed marker as text while a reply streams in', () => {
    expect(inline('the **colour')).toEqual([{ text: 'the **colour' }]);
    expect(inline('2 * 3 = 6')).toEqual([{ text: '2 * 3 = 6' }]);
  });
});

describe('block markdown', () => {
  it('splits paragraphs and keeps line breaks within one', () => {
    expect(parse('one\ntwo\n\nthree')).toEqual([
      { type: 'paragraph', spans: [{ text: 'one\ntwo' }] },
      { type: 'paragraph', spans: [{ text: 'three' }] },
    ]);
  });

  it('reads headings and rules', () => {
    expect(parse('## What changed\n---')).toEqual([{ type: 'heading', level: 2, spans: [{ text: 'What changed' }] }, { type: 'rule' }]);
  });

  it('reads bullet and numbered lists, nested by indent', () => {
    expect(parse('Changes:\n- one\n  - sub\n- two\n\n1. first\n2. second')).toEqual([
      { type: 'paragraph', spans: [{ text: 'Changes:' }] },
      {
        type: 'list',
        items: [
          { marker: '•', depth: 0, spans: [{ text: 'one' }] },
          { marker: '•', depth: 1, spans: [{ text: 'sub' }] },
          { marker: '•', depth: 0, spans: [{ text: 'two' }] },
        ],
      },
      {
        type: 'list',
        items: [
          { marker: '1.', depth: 0, spans: [{ text: 'first' }] },
          { marker: '2.', depth: 0, spans: [{ text: 'second' }] },
        ],
      },
    ]);
  });

  it('needs a space after # for a heading and three dashes for a rule', () => {
    expect(parse('#hashtag')).toEqual([{ type: 'paragraph', spans: [{ text: '#hashtag' }] }]);
    expect(parse('--')).toEqual([{ type: 'paragraph', spans: [{ text: '--' }] }]);
  });

  it('trims the indent of a paragraph line', () => {
    expect(parse('   indented')).toEqual([{ type: 'paragraph', spans: [{ text: 'indented' }] }]);
  });

  it('nests a list item only when it is indented two spaces or more', () => {
    expect(parse('- a\n - b').map((b) => b.type === 'list' && b.items.map((i) => i.depth))).toEqual([[0, 0]]);
  });

  it('joins a wrapped line to its list item, and ends the list at a plain line', () => {
    expect(parse('- one\n  more\nAfter')).toEqual([
      { type: 'list', items: [{ marker: '•', depth: 0, spans: [{ text: 'one\nmore' }] }] },
      { type: 'paragraph', spans: [{ text: 'After' }] },
    ]);
  });

  it('ends a quote at a line that is not quoted', () => {
    expect(parse('> q\n# Next')).toEqual([
      { type: 'quote', blocks: [{ type: 'paragraph', spans: [{ text: 'q' }] }] },
      { type: 'heading', level: 1, spans: [{ text: 'Next' }] },
    ]);
  });

  it('ends a table at a line without a |', () => {
    expect(parse('| a |\n|---|\n| 1 |\nAfter')).toEqual([
      { type: 'table', head: [[{ text: 'a' }]], rows: [[[{ text: '1' }]]] },
      { type: 'paragraph', spans: [{ text: 'After' }] },
    ]);
  });

  it('keeps code blocks as they are, and runs an unclosed one to the end', () => {
    expect(parse('```ts\nconst a = **1**\n```\nafter')).toEqual([
      { type: 'code', lang: 'ts', text: 'const a = **1**' },
      { type: 'paragraph', spans: [{ text: 'after' }] },
    ]);
    expect(parse('```\nhalf')).toEqual([{ type: 'code', lang: '', text: 'half' }]);
  });

  it('reads quotes and tables', () => {
    expect(parse('> **note**\n> more')).toEqual([{ type: 'quote', blocks: [{ type: 'paragraph', spans: [{ text: 'note', bold: true }, { text: '\nmore' }] }] }]);
    expect(parse('| a | b |\n|---|:-:|\n| 1 | **2** |')).toEqual([
      { type: 'table', head: [[{ text: 'a' }], [{ text: 'b' }]], rows: [[[{ text: '1' }], [{ text: '2', bold: true }]]] },
    ]);
  });
});
