import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { color, shadow, space, type } from '../../theme';
import { Button } from './Button';
import { Tick } from './Tick';

/** Confirmation before starting fresh: what happens, and what is kept. */
export function StartFreshDialog({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }) {
  const { t } = useTranslation();
  return (
    <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(150)} style={styles.scrim}>
      <View style={styles.dialog}>
        <Text style={type.title}>{t('startFresh.title')}</Text>
        <Text style={type.body}>{t('startFresh.body')}</Text>
        <View style={styles.keep}>
          <Kept text={t('startFresh.keepsCheckpoints')} />
          <Kept text={t('startFresh.keepsData')} />
        </View>
        <View style={styles.buttons}>
          <Button label={t('common.cancel')} onPress={onCancel} style={styles.flex} />
          <Button label={t('startFresh.confirm')} variant="danger" onPress={onConfirm} style={styles.flex} />
        </View>
      </View>
    </Animated.View>
  );
}

function Kept({ text }: { text: string }) {
  return (
    <View style={styles.keptRow}>
      <Tick size={14} />
      <Text style={[type.small, styles.flex]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(36,34,31,0.35)',
    justifyContent: 'center',
    padding: space.xl,
  },
  dialog: { backgroundColor: color.bg, borderRadius: 24, padding: space.xl, gap: space.md, ...shadow.floating },
  keep: { gap: 6 },
  keptRow: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
  buttons: { flexDirection: 'row', gap: space.sm },
});
