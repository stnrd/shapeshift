import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeInDown, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import type { Progress } from '../../state';
import { color, radius, space, type } from '../../theme';
import { elapsed } from '../format';
import { AgentMessage } from './AgentMessage';
import { Card } from './Card';

/**
 * Live progress while a change is being made. Only what is actually happening is shown: typing
 * dots until the agent writes code, then "Writing code" with the parts of the app it touches, and
 * "Fixing an error" when a check or the phone found one.
 */
export function ProgressCard({ progress }: { progress: Progress }) {
  const { t } = useTranslation();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const time = <Text style={[type.caption, styles.tabular]}>{elapsed(now - progress.startedAt)}</Text>;

  if (progress.step === 'undoing' || progress.step === 'stopping') {
    return (
      <AgentMessage>
        <Card style={styles.row}>
          <ActivityIndicator size="small" color={color.accent} />
          <Text style={[type.smallStrong, styles.flex]}>{progress.step === 'undoing' ? t('Going back…') : t('Stopping…')}</Text>
        </Card>
      </AgentMessage>
    );
  }

  if (progress.step === 'thinking') {
    return (
      <AgentMessage>
        <View style={styles.thinking}>
          <Dots />
          {time}
        </View>
      </AgentMessage>
    );
  }

  const fixing = progress.step === 'fixing';
  const plugins = progress.plugins ?? [];
  return (
    <AgentMessage>
      <Animated.View key={progress.step} entering={FadeInDown.duration(220)}>
        <Card tone={fixing ? 'warn' : undefined}>
          <View style={styles.row}>
            <ActivityIndicator size="small" color={fixing ? color.warn : color.accent} style={styles.spinner} />
            <Text style={[type.smallStrong, styles.flex]}>{fixing ? t('Fixing an error') : t('Writing code')}</Text>
            {time}
          </View>
          {fixing ? (
            <Text style={type.small}>{t('A check found a problem. Your app stays as it is until it’s fixed.')}</Text>
          ) : plugins.length ? (
            <View style={styles.chips}>
              {plugins.map((p) => (
                <Animated.View key={p} entering={FadeIn.duration(200)} style={styles.chip}>
                  <Text style={type.caption}>{p}</Text>
                </Animated.View>
              ))}
            </View>
          ) : null}
        </Card>
      </Animated.View>
      <Text style={type.caption}>{t('You can keep using your app while I work.')}</Text>
    </AgentMessage>
  );
}

/** Three dots that pulse one after another, like someone typing. */
function Dots() {
  return (
    <View style={styles.dots}>
      {[0, 1, 2].map((i) => (
        <Dot key={i} delay={i * 160} />
      ))}
    </View>
  );
}

function Dot({ delay }: { delay: number }) {
  const o = useSharedValue(0.3);
  useEffect(() => {
    o.value = withDelay(delay, withRepeat(withSequence(withTiming(1, { duration: 320 }), withTiming(0.3, { duration: 320 })), -1));
  }, [delay, o]);
  const style = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.View style={[styles.dot, style]} />;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  spinner: { width: 16, height: 16, transform: [{ scale: 0.8 }] },
  tabular: { fontVariant: ['tabular-nums'] },
  thinking: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: space.sm,
    backgroundColor: color.raised,
    borderRadius: radius.pill,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
  },
  dots: { flexDirection: 'row', gap: 4 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: color.muted },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { backgroundColor: color.tint, borderRadius: radius.pill, paddingVertical: 2, paddingHorizontal: space.sm },
});
