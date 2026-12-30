// A small Markdown parser for the agent's chat replies: the subset agents actually write.
// Blocks: paragraphs, # headings, - and 1. lists (nested by indent), ``` code, > quotes, ---
// rules and | tables. Inline: **bold**, *italic*, `code`, ~~strike~~, [links](url) and bare
// https:// links. Replies stream in, so half-written syntax (an unclosed ** or ```) must not break:
// an unclosed marker stays plain text, an unclosed code block runs to the end.

export interface Span {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  strike?: boolean;
  link?: string;
}

export type Block =
  | { type: 'paragraph'; spans: Span[] }
  | { type: 'heading'; level: number; spans: Span[] }
  | { type: 'list'; items: ListItem[] }
  | { type: 'code'; lang: string; text: string }
  | { type: 'quote'; blocks: Block[] }
  | { type: 'rule' }
  | { type: 'table'; head: Span[][]; rows: Span[][][] };

export interface ListItem {
  /** "1." for a numbered item, "•" otherwise. */
  marker: string;
  /** 0 for a top-level item, 1 for one indented under it, ... */
  depth: number;
  spans: Span[];
}

const FENCE = /^\s*(```|~~~)\s*([\w+-]*)\s*$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const ITEM = /^(\s*)([-*+•]|\d{1,3}[.)])\s+(.*)$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => inline(c.trim()));

export function parse(md: string): Block[] {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ type: 'paragraph', spans: inline(para.join('\n')) });
    para = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = line.match(FENCE);
    if (fence) {
      flush();
      const body: string[] = [];
      while (++i < lines.length && !new RegExp(`^\\s*${fence[1]}\\s*$`).test(lines[i]!)) body.push(lines[i]!);
      blocks.push({ type: 'code', lang: fence[2]!, text: body.join('\n') });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const heading = line.match(HEADING);
    if (heading) {
      flush();
      blocks.push({ type: 'heading', level: heading[1]!.length, spans: inline(heading[2]!) });
      continue;
    }
    if (RULE.test(line)) {
      flush();
      blocks.push({ type: 'rule' });
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]!)) {
      flush();
      const head = cells(line);
      const rows: Span[][][] = [];
      i++;
      while (i + 1 < lines.length && lines[i + 1]!.includes('|') && lines[i + 1]!.trim()) rows.push(cells(lines[++i]!));
      blocks.push({ type: 'table', head, rows });
      continue;
    }
    if (QUOTE.test(line)) {
      flush();
      const body: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i]!)) body.push(lines[i++]!.match(QUOTE)![1]!);
      i--;
      blocks.push({ type: 'quote', blocks: parse(body.join('\n')) });
      continue;
    }
    if (ITEM.test(line)) {
      flush();
      const items: (Omit<ListItem, 'spans'> & { raw: string })[] = [];
      const indents: number[] = [];
      for (; i < lines.length; i++) {
        const m = lines[i]!.match(ITEM);
        if (m) {
          const indent = m[1]!.replace(/\t/g, '    ').length;
          while (indents.length && indent < indents[indents.length - 1]!) indents.pop();
          if (!indents.length || indent > indents[indents.length - 1]! + 1) indents.push(indent);
          const n = m[2]!.match(/^(\d+)/);
          items.push({ marker: n ? `${n[1]}.` : '•', depth: indents.length - 1, raw: m[3]! });
        } else if (lines[i]!.trim() && /^\s+/.test(lines[i]!) && items.length) {
          // A wrapped line of the item above.
          items[items.length - 1]!.raw += '\n' + lines[i]!.trim();
        } else break;
      }
      i--;
      blocks.push({ type: 'list', items: items.map(({ raw, ...it }) => ({ ...it, spans: inline(raw) })) });
      continue;
    }
    para.push(line.trim());
  }
  flush();
  return blocks;
}

type Style = Omit<Span, 'text'>;

// Order matters: an escaped character (\*) and code first (nothing inside them is markup), then
// links, then the emphasis markers.
const INLINE = [
  { re: /\\([\\`*_{}[\]()#+\-.!~|>])/, literal: true },
  { re: /`([^`\n]+)`/, style: { code: true } },
  { re: /\[([^\]\n]+)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/, link: true },
  { re: /<?\b(https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"*_])>?/, bare: true },
  { re: /\*\*(?=\S)([\s\S]*?\S)\*\*/, style: { bold: true } },
  { re: /(?<![\w])__(?=\S)([\s\S]*?\S)__(?![\w])/, style: { bold: true } },
  { re: /~~(?=\S)([\s\S]*?\S)~~/, style: { strike: true } },
  { re: /\*(?=[^\s*])([\s\S]*?[^\s*])\*(?!\*)/, style: { italic: true } },
  { re: /(?<![\w])_(?=\S)([\s\S]*?\S)_(?![\w])/, style: { italic: true } },
] as const;

export function inline(text: string, style: Style = {}): Span[] {
  // The earliest match wins; on a tie the rule listed first.
  let best: { index: number; length: number; spans: Span[] } | null = null;
  for (const rule of INLINE) {
    const m = rule.re.exec(text);
    if (!m || (best && m.index >= best.index)) continue;
    let spans: Span[];
    if ('literal' in rule) spans = [{ ...style, text: m[1]! }];
    else if ('link' in rule) spans = inline(m[1]!, { ...style, link: m[2]! });
    else if ('bare' in rule) spans = [{ ...style, text: m[1]!, link: m[1]! }];
    else if ('code' in rule.style) spans = [{ ...style, code: true, text: m[1]! }];
    else spans = inline(m[1]!, { ...style, ...rule.style });
    best = { index: m.index, length: m[0].length, spans };
  }
  if (!best) return text ? [{ ...style, text }] : [];
  const before = text.slice(0, best.index);
  return merge([...(before ? [{ ...style, text: before }] : []), ...best.spans, ...inline(text.slice(best.index + best.length), style)]);
}

// Neighbours with the same style become one span ("a \* b" is one piece of text, not three).
const sameStyle = (a: Span, b: Span) => a.bold === b.bold && a.italic === b.italic && a.code === b.code && a.strike === b.strike && a.link === b.link;
const merge = (spans: Span[]) =>
  spans.reduce<Span[]>((out, s) => {
    const last = out[out.length - 1];
    if (last && sameStyle(last, s)) out[out.length - 1] = { ...last, text: last.text + s.text };
    else out.push(s);
    return out;
  }, []);

