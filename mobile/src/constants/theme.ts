/**
 * Design tokens for Smart Pantry. Every color, size and radius used by the UI comes from here,
 * so light and dark mode stay consistent and a rebrand is a one-file change.
 */

import '@/global.css';

import { Platform, type TextStyle, type ViewStyle } from 'react-native';

export const Colors = {
  light: {
    // Surfaces: a cool, low-contrast neutral scale so content (not chrome) carries the color.
    background: '#F5F7FA',
    surface: '#FFFFFF',
    surfaceMuted: '#EFF2F6',
    surfaceHover: '#F8FAFC',
    surfacePressed: '#E6EAF0',
    border: '#E3E8EF',
    borderStrong: '#CBD3DE',
    overlay: 'rgba(13, 20, 30, 0.94)',
    // Text
    text: '#0D1726',
    textSecondary: '#46546A',
    textTertiary: '#7F8BA0',
    onOverlay: '#FFFFFF',
    overlayAction: '#7FE0B3',
    // Brand
    primary: '#0B7A50',
    primaryPressed: '#08603F',
    primarySoft: '#E4F4EC',
    onPrimary: '#FFFFFF',
    onPrimarySoft: '#06553A',
    /** Deep brand surface for hero panels (sign-in) and the brand mark. */
    brand: '#0A3D2B',
    onBrand: '#FFFFFF',
    onBrandMuted: '#A9DCC4',
    /** Keyboard focus ring (web). */
    focus: 'rgba(11, 122, 80, 0.38)',
    // Status
    danger: '#BF3328',
    dangerSoft: '#FCEBE9',
    warning: '#A05600',
    warningSoft: '#FDF2E2',
    success: '#13773C',
    successSoft: '#E3F4E9',
    info: '#2457C5',
    infoSoft: '#E8EEFC',
  },
  dark: {
    background: '#0A0F14',
    surface: '#11181F',
    surfaceMuted: '#18212A',
    surfaceHover: '#151D25',
    surfacePressed: '#202B35',
    border: '#212C36',
    borderStrong: '#34424F',
    overlay: 'rgba(235, 241, 245, 0.96)',
    text: '#ECF1F5',
    textSecondary: '#A6B2BD',
    textTertiary: '#6E7C88',
    onOverlay: '#0A0F14',
    overlayAction: '#0B7A50',
    primary: '#3CCB8E',
    primaryPressed: '#30AE79',
    primarySoft: '#123327',
    onPrimary: '#032115',
    onPrimarySoft: '#86E3B9',
    brand: '#0C2A1F',
    onBrand: '#ECF7F1',
    onBrandMuted: '#8CC7AC',
    focus: 'rgba(60, 203, 142, 0.45)',
    danger: '#FF7B70',
    dangerSoft: '#3A1815',
    warning: '#F3B154',
    warningSoft: '#372712',
    success: '#5DD58F',
    successSoft: '#12301E',
    info: '#86AEFF',
    infoSoft: '#16233D',
  },
} as const;

export type ThemeColor = keyof typeof Colors.light & keyof typeof Colors.dark;
export type Theme = { [K in ThemeColor]: string };

/** Semantic tones shared by badges, banners, stat tiles and icon tiles. */
export type Tone = 'neutral' | 'primary' | 'danger' | 'warning' | 'success' | 'info';

export function toneColors(theme: Theme, tone: Tone): { fg: string; bg: string } {
  switch (tone) {
    case 'primary':
      return { fg: theme.onPrimarySoft, bg: theme.primarySoft };
    case 'danger':
      return { fg: theme.danger, bg: theme.dangerSoft };
    case 'warning':
      return { fg: theme.warning, bg: theme.warningSoft };
    case 'success':
      return { fg: theme.success, bg: theme.successSoft };
    case 'info':
      return { fg: theme.info, bg: theme.infoSoft };
    default:
      return { fg: theme.textSecondary, bg: theme.surfaceMuted };
  }
}

export const Fonts = Platform.select({
  ios: { sans: 'system-ui', serif: 'ui-serif', rounded: 'ui-rounded', mono: 'ui-monospace' },
  default: { sans: 'normal', serif: 'serif', rounded: 'normal', mono: 'monospace' },
  web: {
    sans: 'var(--font-display)',
    serif: 'var(--font-serif)',
    rounded: 'var(--font-rounded)',
    mono: 'var(--font-mono)',
  },
});

/** Type scale: one role per use, never ad-hoc font sizes in screens. */
export const Typography = {
  display: { fontSize: 28, lineHeight: 34, fontWeight: '700', letterSpacing: -0.6 },
  title: { fontSize: 20, lineHeight: 26, fontWeight: '700', letterSpacing: -0.3 },
  headline: { fontSize: 17, lineHeight: 22, fontWeight: '600', letterSpacing: -0.1 },
  body: { fontSize: 15, lineHeight: 22, fontWeight: '400' },
  bodyStrong: { fontSize: 15, lineHeight: 22, fontWeight: '600' },
  caption: { fontSize: 13, lineHeight: 18, fontWeight: '500' },
  captionStrong: { fontSize: 13, lineHeight: 18, fontWeight: '600' },
  overline: { fontSize: 11, lineHeight: 16, fontWeight: '700', letterSpacing: 0.9, textTransform: 'uppercase' },
  metric: { fontSize: 28, lineHeight: 32, fontWeight: '700', letterSpacing: -0.8, fontVariant: ['tabular-nums'] },
} as const satisfies Record<string, TextStyle>;

export type TypographyVariant = keyof typeof Typography;

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

export const Radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 22,
  pill: 999,
} as const;

/** Minimum touch target (WCAG / platform guidelines). */
export const HitTarget = 44;

export const Elevation = {
  card: Platform.select<ViewStyle>({
    web: { boxShadow: '0 1px 2px rgba(16, 24, 40, 0.05)' },
    default: { boxShadow: '0 1px 3px rgba(16, 24, 40, 0.07)' },
  }),
  /** Hovered or lifted cards (web pointer hover). */
  raised: Platform.select<ViewStyle>({
    web: { boxShadow: '0 4px 12px -2px rgba(16, 24, 40, 0.08), 0 2px 4px -2px rgba(16, 24, 40, 0.05)' },
    default: { boxShadow: '0 4px 10px rgba(16, 24, 40, 0.12)' },
  }),
  floating: Platform.select<ViewStyle>({
    web: { boxShadow: '0 12px 32px -8px rgba(16, 24, 40, 0.22), 0 4px 8px -4px rgba(16, 24, 40, 0.08)' },
    default: { boxShadow: '0 6px 18px rgba(16, 24, 40, 0.22)' },
  }),
};

/** Space reserved at the bottom of scroll views so content clears the tab bar. */
export const BottomTabInset = Platform.select({ ios: 50, android: 80, web: 96 }) ?? 0;
export const MaxContentWidth = 720;
