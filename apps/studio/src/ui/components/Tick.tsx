import React from 'react';
import { StyleSheet, View } from 'react-native';
import { color } from '../../theme';
import { Check } from './icons';

/** A green tick: a finished step or a finished change. */
export function Tick({ size = 16 }: { size?: number }) {
  return (
    <View style={[styles.tick, { width: size, height: size, borderRadius: size / 2 }]}>
      <Check size={size * 0.62} />
    </View>
  );
}

const styles = StyleSheet.create({
  tick: { backgroundColor: color.good, alignItems: 'center', justifyContent: 'center' },
});
