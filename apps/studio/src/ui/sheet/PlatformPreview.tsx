import React, { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { closeSheet, previewAppAs, type PreviewPlatform, type StudioState } from '../../state';
import { color, radius, shadow, space, type } from '../../theme';

const OPTIONS: { value: PreviewPlatform; label: string }[] = [
  { value: 'device', label: 'This phone' },
  { value: 'ios', label: 'iOS' },
  { value: 'android', label: 'Android' },
];

export function PlatformPreview({ s }: { s: StudioState }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const disabled = busy || !!s.progress;

  const choose = async (value: PreviewPlatform) => {
    if (disabled) return;
    if (value === s.previewPlatform) {
      closeSheet();
      return;
    }
    setBusy(true);
    const ok = await previewAppAs(value).catch(() => false);
    setBusy(false);
    if (ok) closeSheet();
  };

  return (
    <View style={styles.root}>
      <View style={styles.heading}>
        <Text style={type.label}>{t('Preview styles')}</Text>
        {busy ? <ActivityIndicator size="small" color={color.accent} /> : null}
      </View>
      <View style={styles.options}>
        {OPTIONS.map((option) => {
          const active = s.previewPlatform === option.value;
          const label = option.value === 'device' ? t('This phone') : option.label;
          return (
            <Pressable
              key={option.value}
              onPress={() => void choose(option.value)}
              disabled={disabled}
              style={[styles.option, active && styles.optionOn, disabled && styles.disabled]}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{ selected: active, disabled }}
              testID={`preview-platform-${option.value}`}>
              <Text style={[type.smallStrong, styles.optionLabel, !active && styles.inactive]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={[type.caption, styles.note]}>{t('Platform-based styles only. Native features stay on this phone.')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { paddingHorizontal: 14, paddingBottom: 10, gap: space.sm },
  heading: { minHeight: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  options: { flexDirection: 'row', backgroundColor: color.tint, borderRadius: radius.pill, padding: 3 },
  option: { flex: 1, alignItems: 'center', paddingVertical: 6, borderRadius: radius.pill },
  optionOn: { backgroundColor: color.raised, ...shadow.subtle },
  optionLabel: { fontSize: 12 },
  inactive: { color: color.muted },
  disabled: { opacity: 0.5 },
  note: { lineHeight: 15 },
});
