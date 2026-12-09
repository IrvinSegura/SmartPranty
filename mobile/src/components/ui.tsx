import Head from 'expo-router/head';
import { useEffect, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import Animated, {
  FadeInDown,
  FadeOutDown,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Icon, type IconName } from '@/components/icon';
import { ThemedText } from '@/components/themed-text';
import {
  BottomTabInset,
  Elevation,
  Fonts,
  HitTarget,
  Radius,
  Spacing,
  toneColors,
  Typography,
  type Tone,
} from '@/constants/theme';
import { useLayout } from '@/hooks/use-layout';
import { useTheme } from '@/hooks/use-theme';

/* ───────────────────────────── Layout ───────────────────────────── */

const isWeb = Platform.OS === 'web';

/**
 * Pointer hover for web (Pressable reports it through onHoverIn/onHoverOut, not its style callback).
 * On touch devices it never fires, so the hovered style simply never shows.
 */
export function useHover() {
  const [hovered, setHovered] = useState(false);
  return {
    hovered,
    hoverProps: { onHoverIn: () => setHovered(true), onHoverOut: () => setHovered(false) },
  };
}

type ScreenProps = {
  title: string;
  subtitle?: string;
  /** Small label above the title (e.g. the household name). */
  eyebrow?: string;
  /** Optional element on the right of the title (e.g. an icon button). */
  action?: ReactNode;
  children: ReactNode;
};

export function Screen({ title, subtitle, eyebrow, action, children }: ScreenProps) {
  const theme = useTheme();
  const { maxContentWidth, wide } = useLayout();
  return (
    <View style={[styles.screen, { backgroundColor: theme.background }]}>
      {isWeb ? (
        <Head>
          <title>{`${title} · Smart Pantry`}</title>
        </Head>
      ) : null}
      <SafeAreaView style={[styles.safeArea, { maxWidth: maxContentWidth }, wide && styles.safeAreaWide]} edges={['top']}>
        <View style={[styles.header, wide && [styles.headerWide, { borderBottomColor: theme.border }]]}>
          <View style={styles.flex}>
            {eyebrow ? (
              <ThemedText type="overline" themeColor="primary" numberOfLines={1} style={styles.eyebrow}>
                {eyebrow}
              </ThemedText>
            ) : null}
            <ThemedText type="display" accessibilityRole="header">
              {title}
            </ThemedText>
            {subtitle ? (
              <ThemedText type="body" themeColor="textSecondary" style={styles.headerSubtitle}>
                {subtitle}
              </ThemedText>
            ) : null}
          </View>
          {action}
        </View>
        {children}
      </SafeAreaView>
    </View>
  );
}

export function Card({
  children,
  style,
  onPress,
  accessibilityLabel,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  accessibilityLabel?: string;
}) {
  const theme = useTheme();
  const { hovered, hoverProps } = useHover();
  const base = [styles.card, Elevation.card, { backgroundColor: theme.surface, borderColor: theme.border }];
  if (!onPress) return <View style={[base, style]}>{children}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      {...hoverProps}
      style={({ pressed }) => [
        base,
        hovered && [Elevation.raised, { borderColor: theme.borderStrong }],
        pressed && { backgroundColor: theme.surfacePressed },
        style,
      ]}>
      {children}
    </Pressable>
  );
}

export function SectionHeader({ title, count, right }: { title: string; count?: number; right?: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={styles.sectionHeader} accessibilityRole="header">
      <ThemedText type="overline" themeColor="textSecondary">
        {title}
      </ThemedText>
      {count !== undefined ? (
        <View style={[styles.sectionCount, { backgroundColor: theme.surfaceMuted }]}>
          <ThemedText type="overline" themeColor="textSecondary" style={styles.sectionCountText}>
            {count}
          </ThemedText>
        </View>
      ) : null}
      <View style={[styles.sectionRule, { backgroundColor: theme.border }]} />
      {right}
    </View>
  );
}

/* ───────────────────────────── Actions ───────────────────────────── */

type ButtonVariant = 'primary' | 'secondary' | 'tonal' | 'ghost' | 'danger';

type ButtonProps = {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  size?: 'md' | 'sm';
  icon?: IconName;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
};

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  icon,
  disabled,
  loading,
  style,
  accessibilityLabel,
}: ButtonProps) {
  const theme = useTheme();
  const { hovered, hoverProps } = useHover();
  const palette: Record<ButtonVariant, { bg: string; hover: string; pressed: string; fg: string; border?: string }> = {
    primary: { bg: theme.primary, hover: theme.primaryPressed, pressed: theme.primaryPressed, fg: theme.onPrimary },
    secondary: {
      bg: theme.surface,
      hover: theme.surfaceHover,
      pressed: theme.surfacePressed,
      fg: theme.text,
      border: theme.borderStrong,
    },
    tonal: { bg: theme.primarySoft, hover: theme.primarySoft, pressed: theme.surfacePressed, fg: theme.onPrimarySoft },
    ghost: { bg: 'transparent', hover: theme.surfaceMuted, pressed: theme.surfacePressed, fg: theme.textSecondary },
    danger: { bg: theme.dangerSoft, hover: theme.dangerSoft, pressed: theme.surfacePressed, fg: theme.danger },
  };
  const c = palette[variant];
  const inactive = disabled || loading;
  const hover = hovered && !inactive;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      onPress={onPress}
      disabled={inactive}
      {...hoverProps}
      style={({ pressed }) => [
        styles.button,
        size === 'sm' && styles.buttonSm,
        variant === 'primary' && Elevation.card,
        // Every variant keeps a 1px border (transparent when unused) so hover never shifts the layout.
        { backgroundColor: pressed ? c.pressed : hover ? c.hover : c.bg, borderColor: c.border ?? 'transparent' },
        hover && c.border && { borderColor: theme.textTertiary },
        hover && (variant === 'tonal' || variant === 'danger') && { borderColor: c.fg },
        disabled && !loading && styles.disabled,
        style,
      ]}>
      {loading ? (
        <ActivityIndicator color={c.fg} size="small" />
      ) : (
        <>
          {icon ? <Icon name={icon} size={size === 'sm' ? 16 : 18} color={c.fg} /> : null}
          <ThemedText type={size === 'sm' ? 'captionStrong' : 'bodyStrong'} style={{ color: c.fg }} numberOfLines={1}>
            {label}
          </ThemedText>
        </>
      )}
    </Pressable>
  );
}

export function IconButton({
  icon,
  onPress,
  accessibilityLabel,
  tone = 'neutral',
  filled = false,
  disabled,
  size = 40,
}: {
  icon: IconName;
  onPress: () => void;
  accessibilityLabel: string;
  tone?: Tone;
  filled?: boolean;
  disabled?: boolean;
  size?: number;
}) {
  const theme = useTheme();
  const { hovered, hoverProps } = useHover();
  const { fg, bg } = toneColors(theme, tone);
  const solid = filled && tone === 'primary';
  const hover = hovered && !disabled;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: !!disabled }}
      onPress={onPress}
      disabled={disabled}
      hitSlop={Math.max(0, (HitTarget - size) / 2)}
      {...hoverProps}
      style={({ pressed }) => [
        styles.iconButton,
        { width: size, height: size, borderRadius: size / 2, borderColor: 'transparent' },
        {
          backgroundColor: solid
            ? hover
              ? theme.primaryPressed
              : theme.primary
            : filled
              ? bg
              : hover
                ? theme.surfaceMuted
                : 'transparent',
        },
        hover && filled && !solid && { borderColor: fg },
        pressed && { backgroundColor: solid ? theme.primaryPressed : theme.surfacePressed },
        disabled && styles.disabled,
      ]}>
      <Icon name={icon} size={Math.round(size * 0.5)} color={solid ? theme.onPrimary : fg} />
    </Pressable>
  );
}

/* ───────────────────────────── Selection ───────────────────────────── */

export function ChipRow({ children }: { children: ReactNode }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.chipRow}
      style={styles.chipRowContainer}>
      {children}
    </ScrollView>
  );
}

export function Chip({
  label,
  selected,
  onPress,
  icon,
  count,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  icon?: IconName;
  count?: number;
}) {
  const theme = useTheme();
  const { hovered, hoverProps } = useHover();
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected }}
      accessibilityLabel={count !== undefined ? `${label}, ${count}` : label}
      onPress={onPress}
      {...hoverProps}
      style={({ pressed }) => [
        styles.chip,
        selected
          ? { backgroundColor: theme.text, borderColor: theme.text }
          : {
              backgroundColor: pressed ? theme.surfacePressed : hovered ? theme.surfaceHover : theme.surface,
              borderColor: hovered ? theme.borderStrong : theme.border,
            },
      ]}>
      {icon ? <Icon name={icon} size={16} color={selected ? theme.background : theme.textSecondary} /> : null}
      <ThemedText type="captionStrong" style={{ color: selected ? theme.background : theme.text }}>
        {label}
      </ThemedText>
      {count !== undefined ? (
        <View style={[styles.chipCount, { backgroundColor: selected ? theme.textSecondary : theme.surfaceMuted }]}>
          <ThemedText type="captionStrong" style={{ color: selected ? theme.background : theme.textSecondary, fontSize: 11, lineHeight: 14 }}>
            {count}
          </ThemedText>
        </View>
      ) : null}
    </Pressable>
  );
}

/** Compact segmented selector for 2–4 mutually exclusive options. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string; icon?: IconName }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const theme = useTheme();
  return (
    <View style={[styles.segmented, { backgroundColor: theme.surfaceMuted }]} accessibilityRole="radiogroup">
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            accessibilityLabel={o.label}
            onPress={() => onChange(o.value)}
            style={[styles.segment, selected && [{ backgroundColor: theme.surface }, Elevation.card]]}>
            {o.icon ? <Icon name={o.icon} size={15} color={selected ? theme.primary : theme.textTertiary} /> : null}
            <ThemedText type="captionStrong" themeColor={selected ? 'text' : 'textSecondary'} numberOfLines={1}>
              {o.label}
            </ThemedText>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Checkbox({ checked }: { checked: boolean }) {
  const theme = useTheme();
  return (
    <View
      style={[
        styles.checkbox,
        checked ? { backgroundColor: theme.primary, borderColor: theme.primary } : { borderColor: theme.borderStrong },
      ]}>
      {checked ? <Icon name="check" size={16} color={theme.onPrimary} /> : null}
    </View>
  );
}

/* ───────────────────────────── Data display ───────────────────────────── */

export function Badge({ label, tone = 'neutral', icon }: { label: string; tone?: Tone; icon?: IconName }) {
  const theme = useTheme();
  const { fg, bg } = toneColors(theme, tone);
  return (
    <View style={[styles.badge, { backgroundColor: bg }]}>
      {icon ? <Icon name={icon} size={12} color={fg} /> : null}
      <ThemedText type="captionStrong" style={[styles.badgeText, { color: fg }]} numberOfLines={1}>
        {label}
      </ThemedText>
    </View>
  );
}

export function IconTile({ icon, tone = 'neutral', size = 40 }: { icon: IconName; tone?: Tone; size?: number }) {
  const theme = useTheme();
  const { fg, bg } = toneColors(theme, tone);
  return (
    <View style={[styles.iconTile, { width: size, height: size, borderRadius: size * 0.3, backgroundColor: bg }]}>
      <Icon name={icon} size={Math.round(size * 0.5)} color={fg} />
    </View>
  );
}

/** Initials on a tinted circle: household members, the signed-in account. */
export function Avatar({ name, size = 36 }: { name: string; size?: number }) {
  const theme = useTheme();
  const initials =
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || '?';
  return (
    <View
      accessible={false}
      style={[styles.avatar, { width: size, height: size, borderRadius: size / 2, backgroundColor: theme.primarySoft }]}>
      <ThemedText type="captionStrong" style={{ color: theme.onPrimarySoft, fontSize: Math.round(size * 0.38), lineHeight: size }}>
        {initials}
      </ThemedText>
    </View>
  );
}

export function StatTile({
  label,
  value,
  tone,
  icon,
  selected,
  onPress,
}: {
  label: string;
  value: number | string;
  tone: Tone;
  icon: IconName;
  selected?: boolean;
  onPress?: () => void;
}) {
  const theme = useTheme();
  const { hovered, hoverProps } = useHover();
  const { fg, bg } = toneColors(theme, tone);
  const hover = hovered && !!onPress;
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${label}: ${value}`}
      accessibilityState={onPress ? { selected: !!selected } : undefined}
      disabled={!onPress}
      onPress={onPress}
      {...hoverProps}
      style={({ pressed }) => [
        styles.statTile,
        hover ? Elevation.raised : Elevation.card,
        {
          backgroundColor: pressed ? theme.surfacePressed : selected ? bg : theme.surface,
          borderColor: selected ? fg : hover ? theme.borderStrong : theme.border,
        },
      ]}>
      <View style={styles.statTop}>
        <View style={[styles.statIcon, { backgroundColor: selected ? theme.surface : bg }]}>
          <Icon name={icon} size={14} color={fg} />
        </View>
        <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1} style={styles.flex}>
          {label}
        </ThemedText>
      </View>
      <ThemedText type="metric" style={{ color: theme.text }}>
        {value}
      </ThemedText>
    </Pressable>
  );
}

export function ProgressBar({ value, tone = 'primary' }: { value: number; tone?: Tone }) {
  const theme = useTheme();
  const color = tone === 'primary' ? theme.primary : toneColors(theme, tone).fg;
  const pct = Math.max(0, Math.min(1, value)) * 100;
  return (
    <View
      style={[styles.progressTrack, { backgroundColor: theme.surfaceMuted }]}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(pct) }}>
      <View style={[styles.progressFill, { width: `${pct}%`, backgroundColor: color }]} />
    </View>
  );
}

/* ───────────────────────────── Feedback ───────────────────────────── */

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: IconName;
  title: string;
  description?: string;
  action?: { label: string; onPress: () => void; icon?: IconName };
}) {
  const theme = useTheme();
  return (
    <View style={[styles.empty, { borderColor: theme.borderStrong }]}>
      <IconTile icon={icon} tone="primary" size={64} />
      <ThemedText type="headline" style={styles.center}>
        {title}
      </ThemedText>
      {description ? (
        <ThemedText type="body" themeColor="textSecondary" style={[styles.center, styles.emptyText]}>
          {description}
        </ThemedText>
      ) : null}
      {action ? <Button label={action.label} icon={action.icon} onPress={action.onPress} style={styles.emptyAction} /> : null}
    </View>
  );
}

/** Inline alert for errors and notices; never blocks the rest of the screen. */
export function Banner({
  tone = 'danger',
  title,
  message,
  actionLabel,
  onAction,
  onDismiss,
}: {
  tone?: Tone;
  title?: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss?: () => void;
}) {
  const theme = useTheme();
  const { fg, bg } = toneColors(theme, tone);
  const icon: IconName = tone === 'danger' ? 'error' : tone === 'warning' ? 'warning' : 'info';
  return (
    <View style={[styles.banner, { backgroundColor: bg, borderLeftColor: fg }]} accessibilityRole="alert">
      <Icon name={icon} size={20} color={fg} style={styles.bannerIcon} />
      <View style={styles.flex}>
        {title ? (
          <ThemedText type="bodyStrong" style={{ color: fg }}>
            {title}
          </ThemedText>
        ) : null}
        <ThemedText type="caption" themeColor="text">
          {message}
        </ThemedText>
        {actionLabel && onAction ? (
          <Pressable accessibilityRole="button" onPress={onAction} hitSlop={8} style={styles.bannerAction}>
            <ThemedText type="captionStrong" style={{ color: fg }}>
              {actionLabel}
            </ThemedText>
          </Pressable>
        ) : null}
      </View>
      {onDismiss ? <IconButton icon="close" size={28} accessibilityLabel="Cerrar aviso" onPress={onDismiss} /> : null}
    </View>
  );
}

/** Connection-aware error banner: offline errors get a friendlier title and a retry. */
export function ErrorBanner({ error, onRetry, onDismiss }: { error: string | null; onRetry?: () => void; onDismiss?: () => void }) {
  if (!error) return null;
  const offline = error.startsWith('No se pudo conectar');
  return (
    <Banner
      tone="danger"
      title={offline ? 'Sin conexión con el servidor' : 'Algo salió mal'}
      message={error}
      actionLabel={onRetry ? 'Reintentar' : undefined}
      onAction={onRetry}
      onDismiss={onDismiss}
    />
  );
}

export function Snackbar({
  message,
  actionLabel,
  onAction,
}: {
  message: string | null;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const theme = useTheme();
  if (!message) return null;
  return (
    <Animated.View
      entering={FadeInDown.duration(180)}
      exiting={FadeOutDown.duration(150)}
      style={[styles.snackbar, Elevation.floating, { backgroundColor: theme.overlay }]}
      accessibilityLiveRegion="polite"
      accessibilityRole="alert">
      <ThemedText type="body" style={[styles.flex, { color: theme.onOverlay }]}>
        {message}
      </ThemedText>
      {actionLabel && onAction ? (
        <Pressable accessibilityRole="button" onPress={onAction} hitSlop={10}>
          <ThemedText type="bodyStrong" style={{ color: theme.overlayAction }}>
            {actionLabel}
          </ThemedText>
        </Pressable>
      ) : null}
    </Animated.View>
  );
}

/** Shows `message` for a few seconds; returns [message, show]. */
export function useTransientMessage(durationMs = 4000) {
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(null), durationMs);
    return () => clearTimeout(t);
  }, [message, durationMs]);
  return [message, setMessage] as const;
}

export function SkeletonList({ rows = 4, height = 76 }: { rows?: number; height?: number }) {
  const theme = useTheme();
  const opacity = useSharedValue(0.5);
  useEffect(() => {
    opacity.value = withRepeat(withTiming(1, { duration: 700 }), -1, true);
  }, [opacity]);
  const pulse = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <View style={styles.skeletonList} accessibilityLabel="Cargando" accessibilityRole="progressbar">
      {Array.from({ length: rows }, (_, i) => (
        <Animated.View key={i} style={[styles.skeleton, { height, backgroundColor: theme.surfaceMuted }, pulse]} />
      ))}
    </View>
  );
}

/* ───────────────────────────── Inputs ───────────────────────────── */

export function TextField({
  icon,
  style,
  trailing,
  ...props
}: TextInputProps & { icon?: IconName; trailing?: ReactNode }) {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View
      style={[
        styles.field,
        props.multiline && styles.fieldMultiline,
        { backgroundColor: theme.surface, borderColor: focused ? theme.primary : theme.borderStrong },
        // A soft ring instead of a thicker border, so focusing a field never shifts the layout.
        focused && isWeb && { boxShadow: `0 0 0 3px ${theme.focus}` },
        style,
      ]}>
      {icon ? <Icon name={icon} size={20} color={focused ? theme.primary : theme.textTertiary} style={props.multiline && styles.fieldIconTop} /> : null}
      <TextInput
        placeholderTextColor={theme.textTertiary}
        {...props}
        onFocus={(e) => {
          setFocused(true);
          props.onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          props.onBlur?.(e);
        }}
        style={[
          styles.fieldInput,
          Typography.body,
          isWeb && { fontFamily: Fonts?.sans },
          { color: theme.text },
          props.multiline && styles.fieldInputMultiline,
        ]}
      />
      {trailing}
    </View>
  );
}

/* ───────────────────────────── Shared styles ───────────────────────────── */

export const listStyles = StyleSheet.create({
  content: {
    paddingHorizontal: Spacing.three,
    paddingBottom: BottomTabInset + Spacing.five,
    gap: Spacing.two,
    flexGrow: 1,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  gutter: { paddingHorizontal: Spacing.three },
});

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  screen: { flex: 1 },
  safeArea: { flex: 1, width: '100%', alignSelf: 'center' },
  // Next to the side rail: a little more air around the content.
  safeAreaWide: { paddingHorizontal: Spacing.four },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.four,
    paddingBottom: Spacing.three,
  },
  // Laptop layout: a page header set apart from the content, like a desktop app.
  headerWide: {
    alignItems: 'center',
    paddingTop: Spacing.five,
    paddingBottom: Spacing.four,
    marginHorizontal: Spacing.three,
    paddingHorizontal: 0,
    marginBottom: Spacing.three,
    borderBottomWidth: 1,
  },
  eyebrow: { marginBottom: Spacing.one },
  headerSubtitle: { marginTop: Spacing.half },
  card: {
    padding: Spacing.three,
    borderRadius: Radius.lg,
    borderWidth: 1,
    gap: Spacing.two,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingTop: Spacing.four,
    paddingBottom: Spacing.two,
  },
  sectionCount: {
    minWidth: 22,
    height: 20,
    paddingHorizontal: 6,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionCountText: { letterSpacing: 0 },
  sectionRule: { flex: 1, height: 1 },
  button: {
    minHeight: 48,
    paddingHorizontal: Spacing.four,
    borderRadius: Radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
  },
  buttonSm: { minHeight: 36, paddingHorizontal: Spacing.three, borderRadius: Radius.sm, gap: 6 },
  disabled: { opacity: 0.45 },
  iconButton: { alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  chipRowContainer: { flexGrow: 0, flexShrink: 0 },
  chipRow: { gap: Spacing.two, paddingHorizontal: Spacing.three, paddingBottom: Spacing.three },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: Radius.pill,
    borderWidth: 1,
  },
  chipCount: { minWidth: 20, paddingHorizontal: 6, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  segmented: { flexDirection: 'row', padding: 3, borderRadius: Radius.md, gap: 2 },
  segment: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minHeight: 36,
    paddingHorizontal: Spacing.one,
    borderRadius: Radius.sm + 1,
  },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 7,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    alignSelf: 'flex-start',
    paddingHorizontal: Spacing.two,
    paddingVertical: 3,
    borderRadius: Radius.pill,
  },
  badgeText: { fontSize: 12, lineHeight: 16 },
  iconTile: { alignItems: 'center', justifyContent: 'center' },
  statTile: {
    flex: 1,
    minWidth: 96,
    padding: Spacing.three,
    paddingVertical: 14,
    borderRadius: Radius.lg,
    borderWidth: 1,
    gap: Spacing.two,
  },
  statTop: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  statIcon: { width: 24, height: 24, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  avatar: { alignItems: 'center', justifyContent: 'center' },
  progressTrack: { height: 6, borderRadius: 3, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 3 },
  empty: {
    alignItems: 'center',
    paddingVertical: Spacing.five + Spacing.three,
    paddingHorizontal: Spacing.four,
    marginTop: Spacing.two,
    gap: Spacing.two,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: Radius.lg,
  },
  emptyText: { maxWidth: 320 },
  emptyAction: { marginTop: Spacing.two },
  banner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.two + 4,
    marginHorizontal: Spacing.three,
    marginBottom: Spacing.three,
    padding: Spacing.three,
    paddingRight: Spacing.two,
    borderRadius: Radius.md,
    borderLeftWidth: 3,
  },
  bannerIcon: { marginTop: 1 },
  bannerAction: { marginTop: Spacing.two, alignSelf: 'flex-start' },
  snackbar: {
    position: 'absolute',
    left: Spacing.three,
    right: Spacing.three,
    bottom: BottomTabInset + Spacing.three,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingVertical: 14,
    paddingHorizontal: Spacing.three,
    borderRadius: Radius.md,
  },
  skeletonList: { paddingHorizontal: Spacing.three, gap: Spacing.two },
  skeleton: { borderRadius: Radius.lg },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: Radius.md,
    borderWidth: 1,
  },
  fieldMultiline: { alignItems: 'flex-start', paddingVertical: Spacing.two + 4 },
  fieldIconTop: { marginTop: 1 },
  fieldInput: { flex: 1, paddingVertical: Spacing.two, minHeight: 44 },
  fieldInputMultiline: { minHeight: 104, paddingVertical: 0, textAlignVertical: 'top' },
  grid: { gap: Spacing.two },
  gridRow: { flexDirection: 'row', gap: Spacing.two, alignItems: 'stretch' },
  gridCell: { flex: 1, minWidth: 0 },
});

/* ───────────────────────────── Responsive ───────────────────────────── */

/**
 * Lays items out in rows of `columns` equal-width cells. With one column it is a plain vertical stack,
 * so screens use it unconditionally and get a grid on laptops for free.
 */
export function Grid<T>({
  items,
  columns,
  keyOf,
  renderItem,
}: {
  items: T[];
  columns: number;
  keyOf: (item: T) => string;
  renderItem: (item: T) => ReactNode;
}) {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += columns) rows.push(items.slice(i, i + columns));
  return (
    <View style={styles.grid}>
      {rows.map((row) => (
        <GridRow key={row.map(keyOf).join('|')} columns={columns}>
          {row.map((item) => (
            <View key={keyOf(item)} style={styles.gridCell}>
              {renderItem(item)}
            </View>
          ))}
        </GridRow>
      ))}
    </View>
  );
}

/** One row of a grid; pads a short last row so its cells keep the same width as the others. */
export function GridRow({ columns, children }: { columns: number; children: ReactNode[] }) {
  const missing = Math.max(0, columns - children.length);
  return (
    <View style={styles.gridRow}>
      {children}
      {Array.from({ length: missing }, (_, i) => (
        <View key={`pad-${i}`} style={styles.gridCell} />
      ))}
    </View>
  );
}
