import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { color, radius } from '../../theme';

/** A small uppercase label, e.g. "Now" on the current checkpoint. Ghost = grey. */
export function Pill({ label, ghost }: { label: string; ghost?: boolean }) {
  return (
    <View style={[styles.pill, ghost && styles.ghost]}>
      <Text style={[styles.text, ghost && styles.ghostText]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { backgroundColor: color.accent, borderRadius: radius.pill, paddingHorizontal: 7, paddingVertical: 2 },
  ghost: { backgroundColor: color.tint },
  text: { fontSize: 9, fontWeight: '800', color: '#FFFFFF', letterSpacing: 0.5, textTransform: 'uppercase' },
  ghostText: { color: color.muted },
});
