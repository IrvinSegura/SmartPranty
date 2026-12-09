import { Platform, Text, type TextProps } from 'react-native';

import { Fonts, Typography, type ThemeColor, type TypographyVariant } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export type ThemedTextProps = TextProps & {
  type?: TypographyVariant;
  themeColor?: ThemeColor;
};

// Native platforms already use the system font; the web build needs the font stack from global.css.
const webFont = Platform.OS === 'web' ? { fontFamily: Fonts?.sans } : null;

export function ThemedText({ style, type = 'body', themeColor, ...rest }: ThemedTextProps) {
  const theme = useTheme();
  return <Text style={[webFont, { color: theme[themeColor ?? 'text'] }, Typography[type], style]} {...rest} />;
}
