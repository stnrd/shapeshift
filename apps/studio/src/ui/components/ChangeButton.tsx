import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming, ZoomIn } from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { deviceStore } from '../../platform/storage';
import { openSheet, type StudioState } from '../../state';
import { color, radius, shadow, type } from '../../theme';
import { Spark } from './icons';

// Where the dragged position lives: like the pairing data, device-scoped (not app data).
const POSITION_KEY = 'change-button-position';

const DRAG_AFTER_MS = 280;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** The floating button over the user's app that opens the chat. Shows "Working…" during a change
 *  and an amber dot when the phone isn't connected to the computer. Long-press to drag it
 *  somewhere else; the position is kept across restarts. */
export function ChangeButton({ s }: { s: StudioState }) {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const { width: screenW, height: screenH } = useWindowDimensions();
  const [size, setSize] = useState({ w: 0, h: 0 });
  // Offsets from the resting spot (centred, bottom: insets.bottom + 14): dx sideways, dy up.
  const dx = useSharedValue(0);
  const dy = useSharedValue(0);
  const dragBaseX = useSharedValue(0);
  const dragBaseY = useSharedValue(0);
  const lifting = useSharedValue(0);

  useEffect(() => {
    deviceStore.get(POSITION_KEY).then((raw) => {
      if (!raw) return;
      try {
        const pos = JSON.parse(raw);
        if (typeof pos.dx === 'number' && typeof pos.dy === 'number') {
          dx.value = pos.dx;
          dy.value = pos.dy;
        }
      } catch {
        // A broken entry is ignored: the button just stays in its default spot.
      }
    });
  }, [dx, dy]);

  const save = (x: number, y: number) => {
    deviceStore.set(POSITION_KEY, JSON.stringify({ dx: x, dy: y }));
  };

  // The gesture is rebuilt on re-render, so it sees the current screen size and button size.
  const drag = Gesture.Pan()
    .activateAfterLongPress(DRAG_AFTER_MS)
    .onBegin(() => {
      dragBaseX.value = dx.value;
      dragBaseY.value = dy.value;
    })
    .onStart(() => {
      lifting.value = withTiming(1, { duration: 120 });
    })
    .onUpdate((e) => {
      dx.value = clamp(dragBaseX.value + e.translationX, -(screenW - size.w) / 2, (screenW - size.w) / 2);
      const up = clamp(dragBaseY.value - e.translationY, 0, screenH - insets.top - 14 - size.h - (insets.bottom + 14));
      dy.value = up;
    })
    .onEnd(() => {
      lifting.value = withTiming(0, { duration: 120 });
      scheduleOnRN(save, dx.value, dy.value);
    });

  const pos = useAnimatedStyle(() => ({
    transform: [{ translateX: dx.value }, { translateY: -dy.value }, { scale: 1 + 0.06 * lifting.value }],
  }));

  const offline = s.link !== 'connected';
  const waiting = s.progress?.step === 'waiting';
  const working = !!s.progress && !waiting;
  return (
    <Animated.View
      entering={ZoomIn.duration(220)}
      style={[styles.wrap, { bottom: insets.bottom + 14 }, pos]}
      pointerEvents="box-none">
      <GestureDetector gesture={drag}>
        <Pressable
          onPress={() => openSheet('chat')}
          onLayout={(e) => {
            const { width, height } = e.nativeEvent.layout;
            setSize((prev) => (prev.w === width && prev.h === height ? prev : { w: width, h: height }));
          }}
          style={({ pressed }) => [styles.button, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={t('Change your app')}
          accessibilityHint={t('Long-press to move the button')}
          testID="change-button">
          {working ? <ActivityIndicator size="small" color={color.accent} /> : <Spark size={15} />}
          <Text style={type.smallStrong}>{waiting ? t('Question for you') : working ? t('Working…') : t('Change')}</Text>
          {offline ? <View style={styles.dot} /> : null}
        </Pressable>
      </GestureDetector>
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
