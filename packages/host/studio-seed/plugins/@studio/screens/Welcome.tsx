// Welcome: shown until the phone is paired with a computer (and when the user pairs again).
import React, { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from '@shapeshift/runtime';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { useTranslation } from '../i18n';
import { useHost } from '@shapeshift/runtime';
import { openSheet, queueMessage, showPairing, useStudio } from '../state';
import { getHost } from '../link';
import { color, radius, space, type } from '../theme';
import { Brand, Button, Info } from '../components';
import { rejectedText } from '../rejected';
import { Scanner } from './Scanner';

const PRIVACY_URL = 'https://www.getshapeshift.app/privacy';

export function Welcome() {
  const s = useStudio();
  const host = useHost();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const defaultUrl = host.defaultUrl;
  const [manual, setManual] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [url, setUrl] = useState(s.url ?? defaultUrl);
  const [token, setToken] = useState('');
  const [info, setInfo] = useState(false);
  const rejected = s.rejected;
  const connecting = !!s.pairingTo;
  // The demo is a pairing like any other, with a host inside the app. It opens in the chat, which
  // sends the opening message once connected, after asking for consent like any first message. The
  // demo says what this plugin tells it to say, in the user's language (ctx.host.startDemo).
  const startDemo = () => {
    const opening = getHost()?.startDemo(t);
    openSheet('chat');
    if (opening) queueMessage(opening);
  };
  const pair = (to: string, token: string) => getHost()?.pair(to, token);

  return (
    <KeyboardAvoidingView style={styles.full} behavior="padding">
      <ScrollView contentContainerStyle={[styles.page, { paddingTop: insets.top + 28, paddingBottom: insets.bottom + 20 }]} keyboardShouldPersistTaps="handled">
        <View style={styles.top}>
          <Brand />
          <Pressable onPress={() => setInfo(!info)} hitSlop={12} accessibilityRole="button" accessibilityLabel={t('About pairing and the demo')} testID="welcome-info">
            <Info color={info ? color.accent : color.muted} />
          </Pressable>
        </View>
        {info ? (
          <Animated.View entering={FadeInDown.duration(200)} style={styles.info}>
            <Text style={type.small}>{t('Shapeshift lets you make an app just by chatting, right on this phone. The demo shows you how, no setup needed.')}</Text>
            <View style={styles.infoActions}>
              <Button label={t('Try the demo')} onPress={startDemo} disabled={connecting} testID="welcome-demo" />
              <Pressable onPress={() => void Promise.resolve(Linking.openURL(PRIVACY_URL)).catch(() => {})} hitSlop={8} accessibilityRole="link" testID="welcome-privacy">
                <Text style={[type.small, styles.privacy]}>{t('Privacy policy')}</Text>
              </Pressable>
            </View>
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
              placeholder={defaultUrl}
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

        {rejected ? <Text style={[type.small, styles.error]}>{rejectedText(t, rejected)}</Text> : null}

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
  infoActions: { flexDirection: 'row', alignItems: 'center', gap: space.lg },
  privacy: { color: color.muted, textDecorationLine: 'underline' },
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
