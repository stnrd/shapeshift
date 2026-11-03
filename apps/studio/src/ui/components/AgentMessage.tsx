import React from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { space } from '../../theme';
import { Mark } from './icons';

/** A message from Shapeshift in the chat: the mark as avatar, the content beside it. */
export function AgentMessage({ children }: { children: React.ReactNode }) {
  return (
    <Animated.View entering={FadeIn.duration(200)} style={styles.row}>
      <View style={styles.avatar}>
        <Mark size={20} />
      </View>
      <View style={styles.body}>{children}</View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
  avatar: { marginTop: 2 },
  body: { flex: 1, gap: 6 },
});
