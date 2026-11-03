// Onboarding: "What do you want to make?". Rendered as the fallback of the home screen slot, so
// it shows only while the app is still empty (new users, or after starting fresh). A returning
// user opens straight into their own app.
import React, { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { openSheet, sendMessage, setAppEmpty, useStudio } from '../../state';
import { color, space, type } from '../../theme';
import { Brand, ChevronRight } from '../components';

const STARTERS: { label: string; prompt?: string }[] = [
  { label: 'A list I can tick off', prompt: 'Make me a simple list where I can add things and tick them off.' },
  { label: 'A page for my club', prompt: 'Make a page for my club with a name, a short description and a list of members.' },
  { label: 'A small game', prompt: 'Make a small, simple game I can play with one thumb.' },
  { label: 'Something else…' },
];

export function Onboarding() {
  const s = useStudio();
  const insets = useSafeAreaInsets();
  useEffect(() => {
    setAppEmpty(true);
    return () => setAppEmpty(false);
  }, []);

  const start = (prompt?: string) => {
    if (prompt) sendMessage(prompt);
    openSheet('chat');
  };

  return (
    <View style={[styles.page, { paddingTop: insets.top + 28 }]} testID="onboarding">
      <Brand />
      <Text style={type.display}>What do you want to make?</Text>
      <Text style={type.small}>Tap one to start. You can change everything afterwards.</Text>
      <View style={styles.options}>
        {STARTERS.map((o, i) => (
          <Animated.View key={o.label} entering={FadeInDown.delay(60 * i).duration(260)}>
            <Pressable
              onPress={() => start(o.prompt)}
              disabled={!!s.progress}
              style={({ pressed }) => [styles.option, pressed && styles.pressed, !!s.progress && styles.disabled]}
              accessibilityRole="button">
              <Text style={[type.bodyStrong, styles.flex]}>{o.label}</Text>
              <ChevronRight />
            </Pressable>
          </Animated.View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.bg, paddingHorizontal: space.xl, gap: space.lg },
  flex: { flex: 1 },
  options: { gap: space.sm },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: color.raised,
    borderRadius: 18,
    paddingHorizontal: space.lg,
    paddingVertical: 14,
  },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.5 },
});
