// Onboarding: "What do you want to make?". Rendered as the fallback of the home screen slot, so
// it shows only while the app is still empty (new users, or after starting fresh). A returning
// user opens straight into their own app.
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { openSheet, sendMessage, useStudio } from '../../state';
import { color, space, type } from '../../theme';
import { Brand, ChevronRight } from '../components';

export function Onboarding() {
  const s = useStudio();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  // In the UI's language, prompts included: a Dutch starter makes a Dutch app.
  const starters: { label: string; prompt?: string }[] = [
    { label: t('A list I can tick off'), prompt: t('Make me a simple list where I can add things and tick them off.') },
    { label: t('A page for my club'), prompt: t('Make a page for my club with a name, a short description and a list of members.') },
    { label: t('A small game'), prompt: t('Make a small, simple game I can play with one thumb.') },
    { label: t('Something else…') },
  ];
  const start = (prompt?: string) => {
    if (prompt) sendMessage(prompt);
    openSheet('chat');
  };

  return (
    <View style={[styles.page, { paddingTop: insets.top + 28 }]} testID="onboarding">
      <Brand />
      <Text style={type.display}>{t('What do you want to make?')}</Text>
      <Text style={type.small}>{t('Tap one to start. You can change everything afterwards.')}</Text>
      <View style={styles.options}>
        {starters.map((o, i) => (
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
