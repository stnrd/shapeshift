import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dismissToast, openSheet, undo, type StudioState } from '../../state';
import { color, radius, shadow, space, type } from '../../theme';
import { UndoArrow } from './icons';

/** The in-app notification after a change: what changed, in one line, with Undo. */
export function Toast({ s }: { s: StudioState }) {
  const insets = useSafeAreaInsets();
  const t = s.toast;
  if (!t) return null;
  const error = t.tone === 'error';
  return (
    <Animated.View
      key={t.id}
      entering={FadeInUp.springify().damping(18)}
      exiting={FadeOutUp.duration(180)}
      style={[styles.toast, error && styles.error, { top: insets.top + 6 }]}
      accessibilityRole={error ? 'alert' : undefined}
      testID="toast">
      <Pressable style={styles.text} onPress={error ? undefined : () => openSheet('chat')}>
        <Text style={[type.smallStrong, error && styles.errorTitle]} numberOfLines={2}>
          {t.title}
        </Text>
        {t.detail ? (
          <Text style={type.caption} numberOfLines={error ? 3 : 1}>
            {t.detail}
          </Text>
        ) : null}
      </Pressable>
      {t.undo ? (
        <Pressable onPress={undo} style={({ pressed }) => [styles.action, pressed && styles.pressed]} accessibilityRole="button" testID="toast-undo">
          <UndoArrow size={12} />
          <Text style={type.smallStrong}>Undo</Text>
        </Pressable>
      ) : (
        <Pressable onPress={dismissToast} hitSlop={10} style={styles.action}>
          <Text style={type.smallStrong}>OK</Text>
        </Pressable>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  toast: {
    position: 'absolute',
    left: space.md,
    right: space.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: color.bg,
    borderRadius: 18,
    paddingVertical: 10,
    paddingLeft: 14,
    paddingRight: 8,
    ...shadow.floating,
    zIndex: 100,
    elevation: 20, // Android: above the sheet's shadow elevation
  },
  error: { backgroundColor: color.dangerSoft, borderLeftWidth: 4, borderLeftColor: color.danger },
  errorTitle: { color: color.danger },
  text: { flex: 1, gap: 1 },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: color.raised,
    borderRadius: radius.pill,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  pressed: { opacity: 0.75 },
});
