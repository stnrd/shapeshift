import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { space, type } from '../../theme';
import { Mark } from './icons';

/** The Shapeshift mark and name, at the top of the full-screen wrapper screens. */
export function Brand() {
  return (
    <View style={styles.brand}>
      <Mark />
      <Text style={type.bodyStrong}>Shapeshift</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  brand: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
});
