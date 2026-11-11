import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { canGoTo, undo, type Item, type StudioState } from '../../state';
import { color, space, type } from '../../theme';
import { when } from '../format';
import { MarkdownText } from '../markdown/Markdown';
import { AgentMessage } from './AgentMessage';
import { Card } from './Card';
import { UndoArrow } from './icons';
import { Tick } from './Tick';

/** A finished change in the chat: title, a short summary, its checkpoint, and Undo if it's the latest. */
export function ChangeCard({ item, s }: { item: Extract<Item, { kind: 'change' }>; s: StudioState }) {
  const { t } = useTranslation();
  const n = s.checkpoints.findIndex((c) => c.id === item.checkpointId);
  const isCurrent = s.currentId === item.checkpointId;
  const undoable = isCurrent && !!s.undoId && canGoTo(s.undoId);
  return (
    <AgentMessage>
      <Card>
        <View style={styles.title}>
          <Tick />
          <MarkdownText text={item.title} style={[type.bodyStrong, styles.flex]} />
        </View>
        {item.details.length ? (
          <View style={styles.details}>
            {item.details.map((d) => (
              <MarkdownText key={d} text={`•  ${d}`} style={type.small} />
            ))}
          </View>
        ) : null}
        <View style={styles.foot}>
          <Text style={type.caption}>
            {t('Checkpoint {{n}} · {{when}}', { n: n + 1, when: when(item.at) })}
          </Text>
          {undoable ? (
            <Pressable onPress={undo} hitSlop={8} style={styles.undo}>
              <UndoArrow size={12} color={color.accent} />
              <Text style={[type.caption, styles.accent]}>{t('Undo')}</Text>
            </Pressable>
          ) : null}
        </View>
      </Card>
    </AgentMessage>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  title: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  details: { gap: 2, paddingLeft: 2 },
  foot: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: color.hairline,
    paddingTop: space.sm,
  },
  undo: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  accent: { color: color.accent },
});
