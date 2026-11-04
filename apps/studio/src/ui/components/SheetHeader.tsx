import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { setTab, type StudioState } from '../../state';
import { color, radius, shadow, space, type } from '../../theme';
import { ChevronDown } from './icons';

/** The sheet's top bar: Chat / Checkpoints tabs and the close button. */
export function SheetHeader({ s, onClose }: { s: StudioState; onClose: () => void }) {
  const { t } = useTranslation();
  const tab = s.sheet.tab;
  return (
    <View style={styles.bar}>
      <View style={styles.tabs}>
        <TabButton label={t('sheet.chat')} active={tab === 'chat'} onPress={() => setTab('chat')} testID="tab-chat" />
        <TabButton
          label={t('sheet.checkpoints')}
          count={s.checkpoints.length}
          active={tab === 'checkpoints'}
          onPress={() => setTab('checkpoints')}
          testID="tab-checkpoints"
        />
      </View>
      <Pressable onPress={onClose} style={styles.close} accessibilityLabel={t('common.close')} hitSlop={6}>
        <ChevronDown />
      </Pressable>
    </View>
  );
}

function TabButton({
  label,
  count,
  active,
  onPress,
  testID,
}: {
  label: string;
  count?: number;
  active: boolean;
  onPress: () => void;
  testID: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.tab, active && styles.tabOn]}
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      testID={testID}>
      <Text style={[type.smallStrong, styles.label, !active && styles.inactive]}>
        {label}
        {count ? <Text style={styles.count}>{`  ${count}`}</Text> : null}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  tabs: { flex: 1, flexDirection: 'row', backgroundColor: color.tint, borderRadius: radius.pill, padding: 3 },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 6, borderRadius: radius.pill },
  tabOn: { backgroundColor: color.raised, ...shadow.subtle },
  label: { fontSize: 12 },
  inactive: { color: color.muted },
  count: { color: color.muted, fontWeight: '700' },
  close: { width: 28, height: 28, borderRadius: 14, backgroundColor: color.tint, alignItems: 'center', justifyContent: 'center' },
});
