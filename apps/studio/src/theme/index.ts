// Pebble: the Studio wrapper's house style. Only the wrapper uses it (welcome, onboarding, the
// Change button, the sheet, the notification); the user's app underneath is styled freely.
// Mock-up: docs/design/shell-pebble.html (buttons here are a bit smaller, per feedback).
import { Platform, type TextStyle } from 'react-native';

export const color = {
  bg: '#EDE9E2', // sheet, full-screen wrapper screens
  raised: '#FFFFFF', // cards, chips, input, quiet buttons
  ink: '#24221F',
  muted: '#7A746B',
  line: '#D9D2C7',
  hairline: '#EFEAE2',
  accent: '#3A3FE4',
  accentSoft: '#E3E4FB',
  onAccent: '#FFFFFF',
  good: '#1F8A5B',
  danger: '#C8412F',
  dangerSoft: '#F7E2DD', // error notification background
  warn: '#C98A12',
  scrim: 'rgba(0,0,0,0.22)',
  tint: 'rgba(36,34,31,0.07)', // segmented control track, icon buttons
} as const;

export const radius = { sheet: 30, card: 16, control: 14, pill: 999 } as const;
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 28 } as const;

// iOS has a rounded system font (SF Pro Rounded) behind `ui-rounded`. Android falls back to the
// default sans for now; bundling Nunito is the plan there.
const rounded = Platform.select({ ios: 'ui-rounded', default: undefined });

const t = (fontSize: number, fontWeight: TextStyle['fontWeight'], extra: TextStyle = {}): TextStyle => ({
  fontFamily: rounded,
  fontSize,
  fontWeight,
  color: color.ink,
  ...extra,
});

export const type = {
  display: t(28, '800', { lineHeight: 32, letterSpacing: -0.3 }),
  title: t(18, '800'),
  body: t(15, '600', { lineHeight: 21 }),
  bodyStrong: t(15, '800', { lineHeight: 21 }),
  small: t(13, '600', { lineHeight: 18, color: color.muted }),
  smallStrong: t(13, '800', { lineHeight: 18 }),
  caption: t(11, '700', { color: color.muted }),
  label: t(10, '800', { color: color.muted, letterSpacing: 0.8, textTransform: 'uppercase' }),
} as const;

export const shadow = {
  floating: {
    shadowColor: '#24221F',
    shadowOpacity: 0.22,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 10,
  },
  subtle: {
    shadowColor: '#24221F',
    shadowOpacity: 0.12,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
} as const;
