import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, { clamp, useAnimatedStyle, useSharedValue, withTiming, ZoomIn } from 'react-native-reanimated';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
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
// Gap between the button and the safe area, at its resting spot and at the top when dragged up.
const MARGIN = 14;

type Point = { x: number; y: number };
type Size = { w: number; h: number };

/** Keeps an offset from the resting spot (centred at the bottom) on screen: `room` is the area the
 *  button may move in, `box` the button's own size. y is 0 at rest and negative going up. */
function fit(p: Point, room: Size, box: Size): Point {
  'worklet';
  const halfX = Math.max(0, (room.w - box.w) / 2);
  const maxUp = Math.max(0, room.h - box.h);
  return { x: clamp(p.x, -halfX, halfX), y: clamp(p.y, -maxUp, 0) };
}

function readPosition(raw: string | null | undefined): Point | null {
  try {
    const p = raw ? JSON.parse(raw) : null;
    return typeof p?.x === 'number' && typeof p?.y === 'number' ? { x: p.x, y: p.y } : null;
  } catch {
    return null; // A broken entry is ignored: the button just stays in its default spot.
  }
}

function savePosition(p: Point) {
  deviceStore.set(POSITION_KEY, JSON.stringify(p)).catch((e: unknown) => {
    console.warn('[shapeshift] saving the Change button position failed', e);
  });
}

/** The floating button over the user's app that opens the chat. Shows "Working…" during a change
 *  and an amber dot when the phone isn't connected to the computer. Long-press to drag it
 *  somewhere else; the position is kept across restarts. */
export function ChangeButton({ s }: { s: StudioState }) {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const { width: screenW, height: screenH } = useWindowDimensions();
  // Rendered only once the saved position is loaded, so it doesn't zoom in at the default spot and jump.
  const [loaded, setLoaded] = useState(false);

  const offset = useSharedValue<Point>({ x: 0, y: 0 });
  const dragStart = useSharedValue<Point>({ x: 0, y: 0 });
  const room = useSharedValue<Size>({ w: screenW, h: 0 });
  const box = useSharedValue<Size>({ w: 0, h: 0 });
  const lift = useSharedValue(0);

  useEffect(() => {
    room.value = { w: screenW, h: screenH - insets.top - insets.bottom - 2 * MARGIN };
  }, [room, screenW, screenH, insets.top, insets.bottom]);

  useEffect(() => {
    deviceStore
      .get(POSITION_KEY)
      .then((raw) => {
        const p = readPosition(raw);
        if (p) offset.value = p;
      })
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, [offset]);

  const drag = usePanGesture({
    activateAfterLongPress: DRAG_AFTER_MS,
    onBegin: () => {
      'worklet';
      // Start from where the button is shown, which may differ from the stored offset (label or screen changed).
      dragStart.value = fit(offset.value, room.value, box.value);
    },
    onActivate: () => {
      'worklet';
      lift.value = withTiming(1, { duration: 120 });
    },
    onUpdate: (e) => {
      'worklet';
      offset.value = fit(
        { x: dragStart.value.x + e.translationX, y: dragStart.value.y + e.translationY },
        room.value,
        box.value,
      );
    },
    onDeactivate: () => {
      'worklet';
      lift.value = withTiming(0, { duration: 120 });
      scheduleOnRN(savePosition, offset.value);
    },
  });

  // Fitted on every frame, so a wider label, a rotation or a position saved on another screen stays on screen.
  const position = useAnimatedStyle(() => {
    const p = fit(offset.value, room.value, box.value);
    return { transform: [{ translateX: p.x }, { translateY: p.y }, { scale: 1 + 0.06 * lift.value }] };
  });

  if (!loaded) return null;

  const offline = s.link !== 'connected';
  const waiting = s.progress?.step === 'waiting';
  const working = !!s.progress && !waiting;
  const previewLabel = s.previewPlatform === 'ios' ? t('iOS preview') : s.previewPlatform === 'android' ? t('Android preview') : null;
  const label = waiting ? t('Question for you') : working ? t('Working…') : (previewLabel ?? t('Change'));
  return (
    <Animated.View
      entering={ZoomIn.duration(220)}
      style={[styles.wrap, { bottom: insets.bottom + MARGIN }, position]}
      pointerEvents="box-none">
      <GestureDetector gesture={drag}>
        <Pressable
          onPress={() => openSheet('chat')}
          onLayout={(e) => {
            const { width, height } = e.nativeEvent.layout;
            box.value = { w: width, h: height };
          }}
          style={({ pressed }) => [styles.button, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={t('Change your app')}
          accessibilityHint={t('Long-press to move the button')}
          testID="change-button">
          {working ? <ActivityIndicator size="small" color={color.accent} /> : <Spark size={15} />}
          <Text style={type.smallStrong}>{label}</Text>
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
