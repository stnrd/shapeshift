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
        <Text style={type.title}>{t('Start fresh?')}</Text>
        <Text style={type.body}>{t('Your app goes back to empty, so you can make something new.')}</Text>
        <View style={styles.keep}>
          <Kept text={t('Your checkpoints stay, so you can come back to this app.')} />
          <Kept text={t('Data you entered stays saved.')} />
        </View>
        <View style={styles.buttons}>
          <Button label={t('Cancel')} onPress={onCancel} style={styles.flex} />
          <Button label={t('Start fresh')} variant="danger" onPress={onConfirm} style={styles.flex} />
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
