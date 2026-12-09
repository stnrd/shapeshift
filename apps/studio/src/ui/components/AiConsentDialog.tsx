import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { color, shadow, space, type } from '../../theme';
import { Button } from './Button';
import { Tick } from './Tick';

/**
 * Asked once, before the first message: where messages and images go (App Store guideline 5.1.2,
 * sharing with a third-party AI). The agent runs on the user's computer, under their own account.
 */
export function AiConsentDialog({ onCancel, onAllow }: { onCancel: () => void; onAllow: () => void }) {
  const { t } = useTranslation();
  return (
    <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(150)} style={styles.scrim} testID="ai-consent">
      <View style={styles.dialog}>
        <Text style={type.title}>{t('Your messages go to your AI agent')}</Text>
        <Text style={type.body}>
          {t(
            'What you type here, and the images you add, go to your computer. The AI agent you run there (Claude Code, Codex, pi or Mistral Vibe) sends them to the AI service it uses, such as Anthropic, OpenAI or Mistral, to make your app.',
          )}
        </Text>
        <View style={styles.points}>
          <Point text={t('The agent uses your own account with that service, under its terms.')} />
          <Point text={t('Shapeshift has no servers: nothing is sent to us.')} />
        </View>
        <View style={styles.buttons}>
          <Button label={t('Not now')} onPress={onCancel} style={styles.flex} testID="ai-consent-cancel" />
          <Button label={t('Allow')} variant="primary" onPress={onAllow} style={styles.flex} testID="ai-consent-allow" />
        </View>
      </View>
    </Animated.View>
  );
}

function Point({ text }: { text: string }) {
  return (
    <View style={styles.pointRow}>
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
  points: { gap: 6 },
  pointRow: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
  buttons: { flexDirection: 'row', gap: space.sm },
});
