import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { ZoomIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { openSheet, type StudioState } from '../../state';
import { color, radius, shadow, type } from '../../theme';
import { Spark } from './icons';

/** The floating button over the user's app that opens the chat. Shows "Working…" during a change
 *  and an amber dot when the phone isn't connected to the computer. */
export function ChangeButton({ s }: { s: StudioState }) {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const offline = s.link !== 'connected';
  const waiting = s.progress?.step === 'waiting';
  const working = !!s.progress && !waiting;
  return (
    <Animated.View entering={ZoomIn.duration(220)} style={[styles.wrap, { bottom: insets.bottom + 14 }]} pointerEvents="box-none">
      <Pressable
        onPress={() => openSheet('chat')}
        style={({ pressed }) => [styles.button, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel={t('change.buttonLabel')}
        testID="change-button">
        {working ? <ActivityIndicator size="small" color={color.accent} /> : <Spark size={15} />}
        <Text style={type.smallStrong}>{waiting ? t('change.question') : working ? t('change.working') : t('change.button')}</Text>
        {offline ? <View style={styles.dot} /> : null}
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: color.bg,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: radius.pill,
    ...shadow.floating,
  },
  pressed: { opacity: 0.75 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: color.warn, marginLeft: 2 },
});
