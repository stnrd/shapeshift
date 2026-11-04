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

// In the UI's language, prompts included: a Dutch starter makes a Dutch app.
const STARTERS = [
  { label: 'onboarding.list', prompt: 'onboarding.listPrompt' },
  { label: 'onboarding.club', prompt: 'onboarding.clubPrompt' },
  { label: 'onboarding.game', prompt: 'onboarding.gamePrompt' },
  { label: 'onboarding.other' },
] as const;

export function Onboarding() {
  const s = useStudio();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const start = (prompt?: string) => {
    if (prompt) sendMessage(prompt);
    openSheet('chat');
  };

  return (
    <View style={[styles.page, { paddingTop: insets.top + 28 }]} testID="onboarding">
      <Brand />
      <Text style={type.display}>{t('onboarding.title')}</Text>
      <Text style={type.small}>{t('onboarding.subtitle')}</Text>
      <View style={styles.options}>
        {STARTERS.map((o, i) => (
          <Animated.View key={o.label} entering={FadeInDown.delay(60 * i).duration(260)}>
            <Pressable
              onPress={() => start('prompt' in o ? t(o.prompt) : undefined)}
              disabled={!!s.progress}
              style={({ pressed }) => [styles.option, pressed && styles.pressed, !!s.progress && styles.disabled]}
              accessibilityRole="button">
              <Text style={[type.bodyStrong, styles.flex]}>{t(o.label)}</Text>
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
