import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { REMINDERS_SUPPORTED, reminderTarget, syncDigestReminders, type ReminderUrl } from '@/lib/reminders';
import { useSignedInSession } from '@/lib/session';

// Module-level so they survive the remount that happens when a tapped reminder switches household.
const handledResponses = new Set<string>();
let pendingUrl: ReminderUrl | null = null;

/**
 * Renders nothing. While the tabs are mounted it keeps the reminder schedule fresh (on open and when the app
 * goes to the background, which is after any pantry change) and opens the right screen when one is tapped.
 */
export function ReminderSync() {
  const { state, selectHousehold, refresh } = useSignedInSession();
  const householdId = state.householdId;
  const households = state.households;

  useEffect(() => {
    if (!REMINDERS_SUPPORTED || !householdId) return;
    const sync = () =>
      void syncDigestReminders(householdId)
        // Removed from this household on another phone: reload the list so the app moves to another one.
        .then((result) => (result.status === 'gone' ? refresh() : undefined))
        .catch(() => undefined);
    sync();
    const subscription = AppState.addEventListener('change', (status) => {
      if (status === 'active' || status === 'background') sync();
    });
    return () => subscription.remove();
  }, [householdId, refresh]);

  useEffect(() => {
    if (!REMINDERS_SUPPORTED) return;

    if (pendingUrl) {
      const url = pendingUrl;
      pendingUrl = null;
      setTimeout(() => router.navigate(url), 0); // let the remounted tabs settle first
    }

    const openReminder = (response: Notifications.NotificationResponse | null) => {
      const target = reminderTarget(response);
      if (!response || !target) return;
      const key = `${response.notification.request.identifier}@${response.notification.date}`;
      if (handledResponses.has(key)) return;
      handledResponses.add(key);
      const isMemberOfTarget = households.some((h) => h.household_id === target.householdId);
      if (target.householdId && isMemberOfTarget && target.householdId !== householdId) {
        pendingUrl = target.url; // navigated after the tabs remount for the other household
        selectHousehold(target.householdId);
      } else {
        router.navigate(target.url);
      }
    };

    // Opened by tapping a reminder while the app was closed.
    Notifications.getLastNotificationResponseAsync().then(openReminder, () => undefined);
    const subscription = Notifications.addNotificationResponseReceivedListener(openReminder);
    return () => subscription.remove();
  }, [households, householdId, selectHousehold]);

  return null;
}
