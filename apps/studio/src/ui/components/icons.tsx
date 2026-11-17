// The wrapper's icons, drawn with react-native-svg so they stay sharp and take the theme colour.
import React from 'react';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { color as palette } from '../../theme';

interface IconProps {
  size?: number;
  color?: string;
}

export function Spark({ size = 16, color = palette.accent }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
      <Path d="M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8z" />
      <Path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
    </Svg>
  );
}

export function ArrowUp({ size = 16, color = palette.onAccent }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M12 19V5M5.5 11.5L12 5l6.5 6.5" />
    </Svg>
  );
}

export function Stop({ size = 12, color = palette.onAccent }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
      <Rect x={4} y={4} width={16} height={16} rx={3} />
    </Svg>
  );
}

export function ChevronDown({ size = 14, color = palette.muted }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M6 9l6 6 6-6" />
    </Svg>
  );
}

export function ChevronRight({ size = 14, color = palette.muted }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M9 6l6 6-6 6" />
    </Svg>
  );
}

export function Check({ size = 10, color = '#FFFFFF' }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={3.6} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M5 12.5l4.5 4.5L19 7.5" />
    </Svg>
  );
}

export function UndoArrow({ size = 13, color = palette.ink }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M9 14L4 9l5-5" />
      <Path d="M4 9h10.5a5.5 5.5 0 010 11H11" />
    </Svg>
  );
}

export function Info({ size = 22, color = palette.muted }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
      <Circle cx={12} cy={12} r={9.5} />
      <Path d="M12 11v5.5M12 7.5v.01" />
    </Svg>
  );
}

export function Mark({ size = 22, color = palette.accent }: IconProps) {
  // The Shapeshift mark: a pebble with one sharp corner, the shape mid-change.
  return (
    <Svg width={size} height={size} viewBox="0 0 22 22">
      <Rect x={0} y={0} width={22} height={22} rx={0} fill="none" />
      <Path d="M11 0a11 11 0 0111 11 11 11 0 01-11 11H6a6 6 0 01-6-6V11A11 11 0 0111 0z" fill={color} />
    </Svg>
  );
}

export function Plus({ size = 16, color = palette.ink }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.6} strokeLinecap="round">
      <Path d="M12 5v14M5 12h14" />
    </Svg>
  );
}

export function Cross({ size = 10, color = '#FFFFFF' }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={3.4} strokeLinecap="round">
      <Path d="M6 6l12 12M18 6L6 18" />
    </Svg>
  );
}

export function Picture({ size = 18, color = palette.muted }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Rect x={3} y={4} width={18} height={16} rx={3} />
      <Circle cx={9} cy={10} r={1.8} />
      <Path d="M21 16l-5-5-8 9" />
    </Svg>
  );
}
