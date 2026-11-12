// Welcome: shown until the phone is paired with a computer (and when the user pairs again).
import React, { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { DEMO_TOKEN, DEMO_URL } from '../../demo';
import { DEFAULT_URL, openSheet, pair, showPairing, useStudio } from '../../state';
import { color, radius, space, type } from '../../theme';
import { Brand, Button, Info } from '../components';
import { Scanner } from './Scanner';


// Why the computer refused this phone, in words; unknown reasons get the generic text.
function rejectedText(t: TFunction, reason: string) {
  switch (reason) {
    case 'auth':
      return t('Your computer didn’t accept this phone. The code may be used or expired. Get a new code with `2` (pair) in the menu on your computer.');
    case 'fingerprint':
      return t('This Shapeshift app doesn’t match the project on your computer. Update one of them.');
    case 'protocol':
      return t('This Shapeshift app and your computer speak different versions. Update one of them.');
    default:
      return t('Your computer didn’t accept this phone.');
  }
}

export function Welcome() {
  const s = useStudio();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [manual, setManual] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [url, setUrl] = useState(s.url ?? DEFAULT_URL);
  const [token, setToken] = useState('');
  const [info, setInfo] = useState(false);
  const reason = s.rejected?.reason;
  const connecting = !!s.pairingTo;
  // The demo is a pairing like any other, with a host inside the app. It opens in the chat, where
  // that host sends the first message by itself.
  const startDemo = () => {
    openSheet('chat');
    pair(DEMO_URL, DEMO_TOKEN);
  };

  return (
    <KeyboardAvoidingView style={styles.full} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={[styles.page, { paddingTop: insets.top + 28, paddingBottom: insets.bottom + 20 }]} keyboardShouldPersistTaps="handled">
        <View style={styles.top}>
          <Brand />
          <Pressable onPress={() => setInfo(!info)} hitSlop={12} accessibilityRole="button" accessibilityLabel={t('About pairing and the demo')} testID="welcome-info">
            <Info color={info ? color.accent : color.muted} />
          </Pressable>
        </View>
        {info ? (
          <Animated.View entering={FadeInDown.duration(200)} style={styles.info}>
            <Text style={type.small}>{t('Shapeshift builds your app on your own computer and shows it on this phone. No computer at hand? The demo shows how it works with a built-in example.')}</Text>
            <Button label={t('Try the demo')} onPress={startDemo} disabled={connecting} testID="welcome-demo" />
          </Animated.View>
        ) : null}
        <Text style={type.display}>{t('Describe an app. Watch it appear on this phone.')}</Text>

        {!manual ? (
          <Animated.View entering={FadeIn} style={styles.steps}>
            {[t('Open Shapeshift on your computer'), t('Tap Scan and point your phone at the code it shows'), t('Say what you want to make')].map((step, i) => (
              <View key={i} style={styles.stepRow}>
                <View style={styles.stepNum}>
                  <Text style={[type.caption, styles.stepNumText]}>{i + 1}</Text>
                </View>
                <Text style={[type.body, styles.flex]}>{step}</Text>
              </View>
            ))}
          </Animated.View>
        ) : (
          <Animated.View entering={FadeInDown.duration(200)} style={styles.form}>
            <Text style={type.caption}>{t('Computer address')}</Text>
            <TextInput
              style={[type.body, styles.field]}
              value={url}
              onChangeText={setUrl}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              placeholder={DEFAULT_URL}
              placeholderTextColor={color.muted}
              testID="pair-url"
            />
            <Text style={type.caption}>{t('Code')}</Text>
            <TextInput
              style={[type.body, styles.field]}
              value={token}
              onChangeText={(v) => setToken(v.trim())}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder={t('The code your computer shows')}
              placeholderTextColor={color.muted}
              testID="pair-token"
            />
          </Animated.View>
        )}

        {s.pairingTo ? (
          <View style={styles.status} testID="pair-status">
            <ActivityIndicator size="small" color={color.accent} />
            <Text style={[type.small, styles.flex]} numberOfLines={2}>
              {t('Connecting to {{url}}…', { url: s.pairingTo })}
            </Text>
          </View>
        ) : null}

        {reason ? <Text style={[type.small, styles.error]}>{rejectedText(t, reason)}</Text> : null}

        <View style={styles.flex} />

        {manual ? (
          <>
            <Button
              label={connecting ? t('Connecting…') : t('Connect')}
              variant="primary"
              wide
              disabled={!(url && token) || connecting}
              onPress={() => pair(url.trim(), token)}
              testID="pair-submit"
            />
            <Pressable onPress={() => setManual(false)} style={styles.link}>
              <Text style={[type.small, styles.center]}>{t('Back')}</Text>
            </Pressable>
          </>
        ) : (
          <>
            <Button
              label={connecting ? t('Connecting…') : t('Scan the code')}
              variant="primary"
              wide
              disabled={connecting}
              onPress={() => setScanning(true)}
              testID="pair-scan"
            />
            <Pressable onPress={() => setManual(true)} style={styles.link} testID="pair-manual">
              <Text style={[type.small, styles.center]}>{t('Can’t scan? Enter the code by hand')}</Text>
            </Pressable>
            {s.pairing ? (
              <Pressable onPress={() => showPairing(false)} style={styles.link}>
                <Text style={[type.small, styles.center]}>{t('Cancel')}</Text>
              </Pressable>
            ) : null}
          </>
        )}
      </ScrollView>
      <Scanner
        visible={scanning}
        onClose={() => setScanning(false)}
        onManual={() => {
          setScanning(false);
          setManual(true);
        }}
        onScanned={(link) => {
          setScanning(false);
          setUrl(link.url);
          pair(link.url, link.token);
        }}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  full: { flex: 1, backgroundColor: color.bg },
  page: { flexGrow: 1, paddingHorizontal: space.xl, gap: space.lg },
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  info: { backgroundColor: color.raised, borderRadius: radius.card, padding: space.lg, gap: space.md, alignItems: 'flex-start' },
  steps: { gap: space.md },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  stepNum: { width: 24, height: 24, borderRadius: 12, backgroundColor: color.raised, alignItems: 'center', justifyContent: 'center' },
  stepNumText: { color: color.ink },
  error: { color: color.danger },
  form: { gap: 6 },
  field: { backgroundColor: color.raised, borderRadius: radius.control, paddingHorizontal: 14, paddingVertical: 11, marginBottom: 6 },
  link: { paddingVertical: space.sm },
  status: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
});
