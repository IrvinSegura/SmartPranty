import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { Fragment } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { ActivitySync } from '@/components/activity-sync';
import AppTabs from '@/components/app-tabs';
import { AuthScreen } from '@/components/auth-screen';
import { FormScreen } from '@/components/form-screen';
import { OfflineSync } from '@/components/offline-sync';
import { HouseholdSetupScreen } from '@/components/household-forms';
import { ReminderSync } from '@/components/reminder-sync';
import { SplashOverlay } from '@/components/splash-overlay';
import { Button, ErrorBanner } from '@/components/ui';
import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import '@/lib/activity-alerts'; // defines the background task before the OS asks for it
import { installNotificationHandler } from '@/lib/reminders';
import { SessionProvider, useSession } from '@/lib/session';

SplashScreen.preventAutoHideAsync();
installNotificationHandler();

export default function RootLayout() {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  const c = Colors[scheme];
  const navigationTheme = {
    ...base,
    colors: { ...base.colors, primary: c.primary, background: c.background, card: c.surface, text: c.text, border: c.border },
  };

  return (
    <ThemeProvider value={navigationTheme}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <SessionProvider>
        <SessionGate />
      </SessionProvider>
      <SplashOverlay />
    </ThemeProvider>
  );
}

/**
 * The tabs only mount once there is a session and a household, so no screen ever runs without them.
 * Keyed by household: switching households remounts the tabs and every screen reloads its data.
 */
function SessionGate() {
  const session = useSession();
  const theme = useTheme();
  const { state } = session;

  switch (state.status) {
    case 'loading':
      return (
        <View style={[styles.center, { backgroundColor: theme.background }]}>
          <ActivityIndicator color={theme.primary} />
        </View>
      );
    case 'signedOut':
      return <AuthScreen />;
    case 'unreachable':
      return (
        <FormScreen title="Smart Pantry" subtitle="No pudimos confirmar tu sesión.">
          <ErrorBanner error={state.message} onRetry={session.retry} />
          <Button label="Reintentar" icon="refresh" onPress={session.retry} />
          <Button label="Cerrar sesión" variant="ghost" icon="logout" onPress={session.signOut} />
        </FormScreen>
      );
    case 'signedIn':
      return state.householdId ? (
        <Fragment key={state.householdId}>
          <AppTabs />
          <ReminderSync />
          <ActivitySync />
          <OfflineSync />
        </Fragment>
      ) : (
        <HouseholdSetupScreen />
      );
  }
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
