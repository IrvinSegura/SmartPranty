import { Tabs, TabList, TabTrigger, TabSlot, type TabListProps, type TabTriggerSlotProps } from 'expo-router/ui';
import { createContext, use } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { BrandMark } from '@/components/brand-mark';
import { Icon, type IconName } from '@/components/icon';
import { ThemedText } from '@/components/themed-text';
import { Avatar, IconButton, useHover } from '@/components/ui';
import { Elevation, Radius, Spacing } from '@/constants/theme';
import { NARROW_CONTENT_WIDTH, useLayout } from '@/hooks/use-layout';
import { useTheme } from '@/hooks/use-theme';
import { useUnreadActivity } from '@/lib/activity';
import { useSignedInSession } from '@/lib/session';

// Whether the tab list is drawn as a side rail; read by the buttons so they lay out their icon and label.
const RailContext = createContext(false);

/**
 * Web build. Narrow windows get a floating bottom bar like the phone; laptop-width windows get a side rail,
 * so the content can use the full width of the window next to it.
 */
export default function AppTabs() {
  const unread = useUnreadActivity();
  const { wide } = useLayout();
  return (
    <RailContext value={wide}>
      <Tabs style={wide ? styles.wideRoot : styles.root}>
        <TabList asChild>
          <CustomTabList>
            <TabTrigger name="index" href="/" asChild>
              <TabButton icon="fridge">Despensa</TabButton>
            </TabTrigger>
            <TabTrigger name="capture" href="/capture" asChild>
              <TabButton icon="plus">Agregar</TabButton>
            </TabTrigger>
            <TabTrigger name="recipes" href="/recipes" asChild>
              <TabButton icon="recipe">Cocinar</TabButton>
            </TabTrigger>
            <TabTrigger name="shopping" href="/shopping" asChild>
              <TabButton icon="cart">Compras</TabButton>
            </TabTrigger>
            <TabTrigger name="household" href="/household" asChild>
              <TabButton icon="people" badge={unread}>
                Hogar
              </TabButton>
            </TabTrigger>
          </CustomTabList>
        </TabList>
        <TabSlot style={styles.slot} />
      </Tabs>
    </RailContext>
  );
}

// `ref` is typed for a component, not a View, so it is dropped before spreading onto Pressable.
function TabButton({
  children,
  isFocused,
  icon,
  badge = 0,
  ref: _ref,
  ...props
}: TabTriggerSlotProps & { icon: IconName; badge?: number }) {
  const theme = useTheme();
  const rail = use(RailContext);
  const { hovered, hoverProps } = useHover();
  const badgeText = badge > 9 ? '9+' : String(badge);
  return (
    <Pressable
      {...props}
      {...hoverProps}
      accessibilityRole="tab"
      accessibilityState={{ selected: !!isFocused }}
      style={({ pressed }) => [
        rail ? styles.railTab : styles.tab,
        isFocused && { backgroundColor: theme.primarySoft },
        !isFocused && (pressed || hovered) && { backgroundColor: theme.surfaceMuted },
      ]}>
      {rail && isFocused ? <View style={[styles.railIndicator, { backgroundColor: theme.primary }]} /> : null}
      <View>
        <Icon name={icon} size={rail ? 20 : 22} color={isFocused ? theme.primary : theme.textTertiary} />
        {badge > 0 && !rail ? (
          <View style={[styles.badge, { backgroundColor: theme.danger }]} accessibilityLabel={`${badge} sin ver`}>
            <ThemedText type="captionStrong" style={styles.badgeText}>
              {badgeText}
            </ThemedText>
          </View>
        ) : null}
      </View>
      <ThemedText
        type={rail ? 'bodyStrong' : 'captionStrong'}
        style={[
          { color: isFocused ? theme.onPrimarySoft : theme.textSecondary },
          rail ? styles.railLabel : styles.barLabel,
        ]}>
        {children}
      </ThemedText>
      {/* On the rail the count sits at the end of the row, like a desktop sidebar. */}
      {badge > 0 && rail ? (
        <View style={[styles.railBadge, { backgroundColor: theme.danger }]} accessibilityLabel={`${badge} sin ver`}>
          <ThemedText type="captionStrong" style={styles.badgeText}>
            {badgeText}
          </ThemedText>
        </View>
      ) : null}
    </Pressable>
  );
}

function CustomTabList(props: TabListProps) {
  const theme = useTheme();
  const rail = use(RailContext);
  if (rail) {
    return (
      <View {...props} style={[styles.rail, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <View style={styles.brand}>
          <BrandMark size={32} />
          <View style={styles.brandText}>
            <ThemedText type="headline">Smart Pantry</ThemedText>
            <ThemedText type="caption" themeColor="textTertiary">
              Despensa compartida
            </ThemedText>
          </View>
        </View>
        <ThemedText type="overline" themeColor="textTertiary" style={styles.navLabel}>
          Menú
        </ThemedText>
        <View style={styles.nav}>{props.children}</View>
        <AccountFooter />
      </View>
    );
  }
  return (
    <View {...props} style={styles.container}>
      <View style={[styles.bar, Elevation.floating, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        {props.children}
      </View>
    </View>
  );
}

/** Who is signed in and which household is open; sign-out is one click away, like any business app. */
function AccountFooter() {
  const theme = useTheme();
  const { state, membership, signOut } = useSignedInSession();
  return (
    <View style={[styles.account, { borderTopColor: theme.border }]}>
      <Avatar name={state.user.display_name} size={36} />
      <View style={styles.accountText}>
        <ThemedText type="captionStrong" numberOfLines={1}>
          {state.user.display_name}
        </ThemedText>
        <ThemedText type="caption" themeColor="textTertiary" numberOfLines={1}>
          {membership?.household_name ?? state.user.email}
        </ThemedText>
      </View>
      <IconButton icon="logout" size={32} accessibilityLabel="Cerrar sesión" onPress={signOut} />
    </View>
  );
}

const RAIL_WIDTH = 248;

const styles = StyleSheet.create({
  root: { flex: 1 },
  wideRoot: { flex: 1, flexDirection: 'row' },
  slot: { flex: 1, height: '100%' },
  container: {
    position: 'absolute',
    bottom: 0,
    width: '100%',
    paddingHorizontal: Spacing.three,
    paddingBottom: Spacing.three,
    alignItems: 'center',
    zIndex: 1,
  },
  bar: {
    width: '100%',
    maxWidth: NARROW_CONTENT_WIDTH - Spacing.five,
    flexDirection: 'row',
    padding: 6,
    gap: 4,
    borderRadius: Radius.xl,
    borderWidth: 1,
  },
  rail: {
    width: RAIL_WIDTH,
    height: '100%',
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.four,
    borderRightWidth: 1,
  },
  brand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two + 4,
    paddingHorizontal: Spacing.two,
    paddingBottom: Spacing.four,
  },
  brandText: { flex: 1 },
  navLabel: { paddingHorizontal: Spacing.three, paddingBottom: Spacing.two },
  nav: { gap: 2, flex: 1 },
  badge: {
    position: 'absolute',
    top: -4,
    right: -10,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  railBadge: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: '#fff', fontSize: 11, lineHeight: 14 },
  barLabel: { fontSize: 12 },
  railLabel: { flex: 1, fontSize: 14 },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingVertical: Spacing.two,
    borderRadius: Radius.lg,
  },
  railTab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two + 4,
    minHeight: 40,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
    borderRadius: Radius.sm + 2,
  },
  railIndicator: {
    position: 'absolute',
    left: 0,
    top: 8,
    bottom: 8,
    width: 3,
    borderRadius: 2,
  },
  account: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two + 2,
    marginHorizontal: -Spacing.three,
    paddingHorizontal: Spacing.three + Spacing.one,
    paddingVertical: Spacing.three,
    borderTopWidth: 1,
  },
  accountText: { flex: 1, minWidth: 0 },
});
