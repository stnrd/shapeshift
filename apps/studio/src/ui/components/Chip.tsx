import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { color, radius, type } from '../../theme';

export function Chip({ label, onPress, icon }: { label: string; onPress?: () => void; icon?: React.ReactNode }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.chip, pressed && styles.pressed]}>
      {icon}
      <Text style={[type.smallStrong, styles.text]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: color.raised,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: radius.pill,
  },
  text: { fontSize: 12, color: color.accent },
  pressed: { opacity: 0.7 },
});
