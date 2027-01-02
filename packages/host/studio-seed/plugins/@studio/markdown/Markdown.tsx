// Renders the agent's Markdown in the chat with the Pebble theme. Plain JS (no native module), so
// adding it doesn't change the Studio fingerprint.
import React, { useMemo } from 'react';
import { Linking, Platform, ScrollView, StyleSheet, Text, View, type TextStyle } from 'react-native';
import { color, radius, space, type } from '../theme';
import { inline, parse, type Block, type Span } from './parse';

const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

const open = (url: string) => {
  // openURL is a promise on a phone, but a mock (a pre-check, a plain render) may return nothing.
  if (/^(https?:|mailto:)/i.test(url)) void Promise.resolve(Linking.openURL(url)).catch(() => {});
};

/** Inline Markdown in one Text: for a single line such as a change card title. */
export function MarkdownText({ text, style }: { text: string; style?: TextStyle | TextStyle[] }) {
  const spans = useMemo(() => inline(text), [text]);
  return <Text style={style}>{renderSpans(spans)}</Text>;
}

/** A whole reply: paragraphs, headings, lists, code, quotes, tables. */
export function Markdown({ text, style = type.body }: { text: string; style?: TextStyle }) {
  const blocks = useMemo(() => parse(text), [text]);
  return <View style={styles.root}>{blocks.map((b, i) => renderBlock(b, i, style))}</View>;
}

function renderSpans(spans: Span[]) {
  return spans.map((s, i) => {
    const st: TextStyle[] = [];
    if (s.bold) st.push(styles.bold);
    if (s.italic) st.push(styles.italic);
    if (s.strike) st.push(styles.strike);
    if (s.code) st.push(styles.inlineCode);
    if (s.link) st.push(styles.link);
    return (
      <Text key={i} style={st} onPress={s.link ? () => open(s.link!) : undefined} accessibilityRole={s.link ? 'link' : undefined}>
        {s.text}
      </Text>
    );
  });
}

function renderBlock(b: Block, key: number, base: TextStyle): React.ReactNode {
  switch (b.type) {
    case 'paragraph':
      return (
        <Text key={key} style={base}>
          {renderSpans(b.spans)}
        </Text>
      );
    case 'heading':
      return (
        <Text key={key} style={[base, b.level <= 2 ? styles.h1 : styles.h3]}>
          {renderSpans(b.spans)}
        </Text>
      );
    case 'list':
      return (
        <View key={key} style={styles.list}>
          {b.items.map((it, i) => (
            <View key={i} style={[styles.item, { paddingLeft: it.depth * space.lg }]}>
              <Text style={[base, styles.marker]}>{it.marker}</Text>
              <Text style={[base, styles.flex]}>{renderSpans(it.spans)}</Text>
            </View>
          ))}
        </View>
      );
    case 'code':
      return (
        <ScrollView key={key} horizontal style={styles.codeBlock} contentContainerStyle={styles.codeContent} showsHorizontalScrollIndicator={false}>
          <Text style={styles.codeText} selectable>
            {b.text}
          </Text>
        </ScrollView>
      );
    case 'quote':
      return (
        <View key={key} style={styles.quote}>
          {b.blocks.map((q, i) => renderBlock(q, i, { ...base, color: color.muted }))}
        </View>
      );
    case 'rule':
      return <View key={key} style={styles.rule} />;
    case 'table':
      return (
        <ScrollView key={key} horizontal showsHorizontalScrollIndicator={false}>
          <View style={styles.table}>
            {[b.head, ...b.rows].map((row, r) => (
              <View key={r} style={[styles.tr, r > 0 && styles.trLine]}>
                {b.head.map((_, c) => (
                  <Text key={c} style={[type.small, styles.td, r === 0 && styles.th]}>
                    {renderSpans(row[c] ?? [])}
                  </Text>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      );
  }
}

const styles = StyleSheet.create({
  root: { gap: space.sm },
  flex: { flex: 1 },
  bold: { fontWeight: '800' },
  italic: { fontStyle: 'italic' },
  strike: { textDecorationLine: 'line-through' },
  link: { color: color.accent, textDecorationLine: 'underline' },
  inlineCode: { fontFamily: mono, fontSize: 13, backgroundColor: color.tint },
  h1: { fontSize: 17, fontWeight: '800', lineHeight: 23 },
  h3: { fontWeight: '800' },
  list: { gap: 2 },
  item: { flexDirection: 'row', gap: 6 },
  marker: { minWidth: 14, color: color.muted },
  codeBlock: { backgroundColor: color.raised, borderRadius: radius.control - 4 },
  codeContent: { padding: space.sm },
  codeText: { fontFamily: mono, fontSize: 12, lineHeight: 17, color: color.ink },
  quote: { borderLeftWidth: 3, borderLeftColor: color.line, paddingLeft: space.sm, gap: space.xs },
  rule: { height: 1, backgroundColor: color.line },
  table: { borderWidth: 1, borderColor: color.line, borderRadius: 8, backgroundColor: color.raised },
  tr: { flexDirection: 'row' },
  trLine: { borderTopWidth: 1, borderTopColor: color.hairline },
  td: { width: 120, paddingHorizontal: space.sm, paddingVertical: 6, color: color.ink },
  th: { fontWeight: '800' },
});
