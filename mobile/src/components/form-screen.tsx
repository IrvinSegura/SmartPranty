import Head from 'expo-router/head';
import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BrandMark } from '@/components/brand-mark';
import { Icon, type IconName } from '@/components/icon';
import { ThemedText } from '@/components/themed-text';
import { Elevation, Radius, Spacing } from '@/constants/theme';
import { useLayout } from '@/hooks/use-layout';
import { useTheme } from '@/hooks/use-theme';

const FORM_WIDTH = 440;

const HIGHLIGHTS: { icon: IconName; title: string; text: string }[] = [
  { icon: 'clock', title: 'Avisos antes de que caduque', text: 'Un resumen diario con lo que hay que usar primero.' },
  { icon: 'recipe', title: 'Qué cocinar hoy', text: 'Recetas y un menú semanal con lo que ya tienes en casa.' },
  { icon: 'people', title: 'Todo el hogar al día', text: 'Despensa y lista de compras compartidas con tu familia.' },
];

/**
 * Full-screen form shown before the tabs exist (sign-in, first household): centered and keyboard-aware.
 * On laptop-width windows a brand panel sits next to the form, like the sign-in page of a business app.
 */
export function FormScreen({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  const theme = useTheme();
  const { wide } = useLayout();
  return (
    <View style={[styles.flex, wide && styles.row, { backgroundColor: theme.background }]}>
      {Platform.OS === 'web' ? (
        <Head>
          <title>{title === 'Smart Pantry' ? 'Smart Pantry' : `${title} · Smart Pantry`}</title>
        </Head>
      ) : null}
      {wide ? <BrandPanel /> : null}
      <SafeAreaView style={styles.flex}>
        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <View style={styles.hero}>
              {wide ? null : <BrandMark size={56} />}
              <ThemedText type="display" accessibilityRole="header" style={!wide && styles.center}>
                {title}
              </ThemedText>
              {subtitle ? (
                <ThemedText type="body" themeColor="textSecondary" style={!wide && styles.center}>
                  {subtitle}
                </ThemedText>
              ) : null}
            </View>
            <View style={[styles.card, Elevation.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              {children}
            </View>
            <ThemedText type="caption" themeColor="textTertiary" style={styles.center}>
              Tus datos solo los ven las personas de tu hogar.
            </ThemedText>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

function BrandPanel() {
  const theme = useTheme();
  return (
    <View style={[styles.panel, { backgroundColor: theme.brand }]}>
      <View style={styles.panelBrand}>
        <BrandMark size={40} onBrand />
        <ThemedText type="title" style={{ color: theme.onBrand }}>
          Smart Pantry
        </ThemedText>
      </View>
      <View style={styles.panelBody}>
        <ThemedText type="display" style={[styles.panelHeadline, { color: theme.onBrand }]}>
          Menos desperdicio, mejores comidas.
        </ThemedText>
        <View style={styles.highlights}>
          {HIGHLIGHTS.map((h) => (
            <View key={h.title} style={styles.highlight}>
              <View style={[styles.highlightIcon, { borderColor: theme.onBrandMuted }]}>
                <Icon name={h.icon} size={18} color={theme.onBrand} />
              </View>
              <View style={styles.flex}>
                <ThemedText type="bodyStrong" style={{ color: theme.onBrand }}>
                  {h.title}
                </ThemedText>
                <ThemedText type="caption" style={{ color: theme.onBrandMuted }}>
                  {h.text}
                </ThemedText>
              </View>
            </View>
          ))}
        </View>
      </View>
      <ThemedText type="caption" style={{ color: theme.onBrandMuted }}>
        Hecho para hogares mexicanos.
      </ThemedText>
    </View>
  );
}

export const formStyles = StyleSheet.create({
  group: { gap: Spacing.two },
  divider: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, marginVertical: Spacing.two },
  dividerLine: { flex: 1, height: StyleSheet.hairlineWidth },
});

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row' },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    gap: Spacing.three,
    padding: Spacing.four,
    width: '100%',
    maxWidth: FORM_WIDTH + Spacing.four * 2,
    alignSelf: 'center',
  },
  hero: { alignItems: 'center', gap: Spacing.two, marginBottom: Spacing.one },
  card: {
    gap: Spacing.three,
    padding: Spacing.four,
    borderRadius: Radius.xl,
    borderWidth: 1,
  },
  center: { textAlign: 'center' },
  panel: {
    width: '42%',
    maxWidth: 560,
    padding: Spacing.five + Spacing.three,
    justifyContent: 'space-between',
  },
  panelBrand: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two + 4 },
  panelBody: { gap: Spacing.five },
  panelHeadline: { fontSize: 36, lineHeight: 42, maxWidth: 420 },
  highlights: { gap: Spacing.four },
  highlight: { flexDirection: 'row', gap: Spacing.three, alignItems: 'flex-start' },
  highlightIcon: {
    width: 36,
    height: 36,
    borderRadius: Radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
