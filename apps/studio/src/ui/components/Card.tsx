import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { color, radius, space } from '../../theme';

/** The white card on the sheet's background: change cards, progress, notices. */
export function Card({ children, tone, style }: { children: React.ReactNode; tone?: 'warn'; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, tone === 'warn' && styles.warn, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  card: { backgroundColor: color.raised, borderRadius: radius.card, padding: space.md, gap: space.sm },
  warn: { borderLeftWidth: 3, borderLeftColor: color.warn },
});
