// Welcome: shown until the phone is paired with a computer (and when the user pairs again).
import React, { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { DEFAULT_URL, pair, showPairing, useStudio } from '../../state';
import { color, radius, space, type } from '../../theme';
import { Brand, Button } from '../components';
import { Scanner } from './Scanner';

const REJECT_REASONS = ['auth', 'fingerprint', 'protocol'] as const;
const rejectKey = (reason: string) => (REJECT_REASONS as readonly string[]).includes(reason) ? (reason as (typeof REJECT_REASONS)[number]) : 'other';

export function Welcome() {
  const s = useStudio();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [manual, setManual] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [url, setUrl] = useState(s.url ?? DEFAULT_URL);
  const [token, setToken] = useState('');
  const reason = s.rejected?.reason;
  const connecting = !!s.pairingTo;

  return (
    <KeyboardAvoidingView style={styles.full} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={[styles.page, { paddingTop: insets.top + 28, paddingBottom: insets.bottom + 20 }]} keyboardShouldPersistTaps="handled">
        <Brand />
        <Text style={type.display}>{t('welcome.title')}</Text>

        {!manual ? (
          <Animated.View entering={FadeIn} style={styles.steps}>
            {[t('welcome.step1'), t('welcome.step2'), t('welcome.step3')].map((step, i) => (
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
            <Text style={type.caption}>{t('welcome.address')}</Text>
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
            <Text style={type.caption}>{t('welcome.code')}</Text>
            <TextInput
              style={[type.body, styles.field]}
              value={token}
              onChangeText={(v) => setToken(v.trim())}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder={t('welcome.codePlaceholder')}
              placeholderTextColor={color.muted}
              testID="pair-token"
            />
          </Animated.View>
        )}

        {s.pairingTo ? (
          <View style={styles.status} testID="pair-status">
            <ActivityIndicator size="small" color={color.accent} />
            <Text style={[type.small, styles.flex]} numberOfLines={2}>
              {t('welcome.connectingTo', { url: s.pairingTo })}
            </Text>
          </View>
        ) : null}

        {reason ? <Text style={[type.small, styles.error]}>{t(`welcome.rejected.${rejectKey(reason)}`)}</Text> : null}

        <View style={styles.flex} />

        {manual ? (
          <>
            <Button
              label={connecting ? t('welcome.connecting') : t('welcome.connect')}
              variant="primary"
              wide
              disabled={!(url && token) || connecting}
              onPress={() => pair(url.trim(), token)}
              testID="pair-submit"
            />
            <Pressable onPress={() => setManual(false)} style={styles.link}>
              <Text style={[type.small, styles.center]}>{t('common.back')}</Text>
            </Pressable>
          </>
        ) : (
          <>
            <Button
              label={connecting ? t('welcome.connecting') : t('welcome.scan')}
              variant="primary"
              wide
              disabled={connecting}
              onPress={() => setScanning(true)}
              testID="pair-scan"
            />
            <Pressable onPress={() => setManual(true)} style={styles.link} testID="pair-manual">
              <Text style={[type.small, styles.center]}>{t('welcome.manual')}</Text>
            </Pressable>
            {s.pairing ? (
              <Pressable onPress={() => showPairing(false)} style={styles.link}>
                <Text style={[type.small, styles.center]}>{t('common.cancel')}</Text>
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
