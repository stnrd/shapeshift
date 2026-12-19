// The swipe-up window. Slides in from the bottom, and is dragged down by its top bar (grab
// handle and tabs) to close, so scrolling inside the chat still works.
import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { interpolate, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t } from '../../i18n';
import { color, radius, shadow } from '../../theme';

const SPRING = { damping: 24, stiffness: 240, mass: 0.9 };

// Space between the chat bar and the keyboard while it's open.
const KEYBOARD_GAP = 16;

export function Sheet({
  open,
  onClose,
  header,
  children,
}: {
  open: boolean;
  onClose: () => void;
  header: React.ReactNode;
  children: React.ReactNode;
}) {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const top = insets.top + 10;
  const sheetHeight = height - top;
  const y = useSharedValue(sheetHeight);
  const [mounted, setMounted] = useState(open);

  useEffect(() => {
    if (open) {
      setMounted(true);
      y.value = withSpring(0, SPRING);
    } else {
      y.value = withTiming(sheetHeight, { duration: 220 }, (finished) => {
        if (finished) scheduleOnRN(setMounted, false);
      });
    }
  }, [open, sheetHeight, y]);

  const pan = usePanGesture({
    activeOffsetY: [-8, 8],
    onUpdate: (e) => {
      'worklet';
      y.value = Math.max(0, e.translationY);
    },
    onDeactivate: (e) => {
      'worklet';
      if (e.translationY > 110 || e.velocityY > 900) scheduleOnRN(onClose);
      else y.value = withSpring(0, SPRING);
    },
  });

  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }));
  const scrimStyle = useAnimatedStyle(() => ({ opacity: interpolate(y.value, [0, sheetHeight], [1, 0]) }));

  if (!mounted) return null;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Animated.View style={[StyleSheet.absoluteFill, styles.scrim, scrimStyle]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={t('Close')} />
      </Animated.View>
      <Animated.View style={[styles.sheet, { top, paddingBottom: Math.max(insets.bottom, 10) }, sheetStyle]} testID="sheet">
        {/* 'padding' on Android too: the app draws edge to edge, so adjustResize no longer
            shrinks the window and the keyboard would cover the chat bar. */}
        <KeyboardAvoidingView style={styles.fill} behavior="padding" keyboardVerticalOffset={top + KEYBOARD_GAP}>
          <GestureDetector gesture={pan}>
            <View style={styles.header}>
              <View style={styles.grab} />
              {header}
            </View>
          </GestureDetector>
          <View style={styles.fill}>{children}</View>
        </KeyboardAvoidingView>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: { backgroundColor: color.scrim },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: color.bg,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    ...shadow.floating,
  },
  fill: { flex: 1 },
  header: { paddingTop: 8, paddingHorizontal: 14, paddingBottom: 10, gap: 10 },
  grab: { width: 36, height: 5, borderRadius: 3, backgroundColor: color.line, alignSelf: 'center' },
});
