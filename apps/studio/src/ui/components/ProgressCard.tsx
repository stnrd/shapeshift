import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import type { Progress } from '../../state';
import { color, space, type } from '../../theme';
import { elapsed } from '../format';
import { AgentMessage } from './AgentMessage';
import { Card } from './Card';
import { Tick } from './Tick';

const STEP_INDEX = { reading: 0, changing: 1, checking: 2, fixing: 2, undoing: 0, waiting: 1 } as const;

/** Live progress while a change is being made: the steps, the current one with a timer. */
export function ProgressCard({ progress }: { progress: Progress }) {
  const { t } = useTranslation();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const time = elapsed(now - progress.startedAt);

  if (progress.step === 'undoing') {
    return (
      <AgentMessage>
        <Card style={styles.row}>
          <ActivityIndicator size="small" color={color.accent} />
          <Text style={[type.smallStrong, styles.flex]}>{t('Going back…')}</Text>
        </Card>
      </AgentMessage>
    );
  }

  const at = STEP_INDEX[progress.step];
  return (
    <AgentMessage>
      <Animated.View entering={FadeInDown.duration(220)}>
        <Card>
          {[t('Reading your request'), t('Making the change'), t('Checking it works'), t('Putting it on your phone')].map((label, i) => (
            <View key={label} style={styles.step}>
              {i < at ? (
                <Tick />
              ) : i === at ? (
                <ActivityIndicator size="small" color={color.accent} style={styles.spinner} />
              ) : (
                <View style={styles.todo} />
              )}
              <Text style={[type.smallStrong, styles.flex, i > at && styles.muted]}>
                {i === at && progress.step === 'fixing' ? t('Fixing a problem it found') : label}
              </Text>
              {i === at ? <Text style={[type.caption, styles.tabular]}>{time}</Text> : null}
            </View>
          ))}
        </Card>
      </Animated.View>
      <Text style={type.caption}>{t('You can keep using your app while I work.')}</Text>
    </AgentMessage>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  step: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 20 },
  spinner: { width: 16, height: 16, transform: [{ scale: 0.8 }] },
  todo: { width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: color.line },
  muted: { color: color.muted },
  tabular: { fontVariant: ['tabular-nums'] },
});
