import { useEffect } from 'react';
import { AppState } from 'react-native';

import { refreshUnreadActivity, trackActivityFor } from '@/lib/activity';
import { syncActivityAlertTask } from '@/lib/activity-alerts';
import { useSignedInSession } from '@/lib/session';

/**
 * Renders nothing. Keeps the Household tab badge current (on open and whenever the app comes back to the
 * foreground) and keeps the background "shopping list changed" check registered to match the user's choice.
 */
export function ActivitySync() {
  const { state } = useSignedInSession();
  const householdId = state.householdId;

  useEffect(() => {
    trackActivityFor(householdId);
    if (!householdId) return;
    const refresh = () => void refreshUnreadActivity(householdId).catch(() => undefined);
    refresh();
    void syncActivityAlertTask().catch(() => undefined);
    const subscription = AppState.addEventListener('change', (status) => {
      if (status === 'active') refresh();
    });
    return () => subscription.remove();
  }, [householdId]);

  return null;
}
