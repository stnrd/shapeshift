import React from 'react';
import { Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';
import { color, radius, type } from '../../theme';

type Variant = 'primary' | 'quiet' | 'danger';

export function Button({
  label,
  onPress,
  variant = 'quiet',
  disabled,
  icon,
  wide,
  style,
  testID,
}: {
  label: string;
  onPress?: () => void;
  variant?: Variant;
  disabled?: boolean;
  icon?: React.ReactNode;
  wide?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [
        styles.button,
        variantStyle[variant],
        wide && styles.wide,
        pressed && styles.pressed,
        disabled && styles.disabled,
        style,
      ]}>
      {icon}
      <Text style={[type.smallStrong, { color: variantText[variant] }]}>{label}</Text>
    </Pressable>
  );
}

const variantStyle = StyleSheet.create({
  primary: { backgroundColor: color.accent },
  quiet: { backgroundColor: color.raised },
  danger: { backgroundColor: color.danger },
});
const variantText: Record<Variant, string> = { primary: color.onAccent, quiet: color.ink, danger: '#FFFFFF' };

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
  },
  wide: { alignSelf: 'stretch', paddingVertical: 10 },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.4 },
});
