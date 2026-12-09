import * as BackgroundTask from 'expo-background-task';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';

import { api } from './api';
import { SHOPPING_KINDS, summarizeShoppingActivity } from './activity-text';
import { HOUSEHOLD_KEY, readStored, TOKEN_KEY, writeStored } from './device-storage';
import { ACTIVITY_ALERT_KIND, notificationsAllowed, REMINDERS_SUPPORTED } from './reminders';

/**
 * "Ana marcó Leche en la lista": a local notification when another member uses the shopping list.
 * There is no push server, so a background task asks the API what changed since its last look.
 * The OS decides when it runs (15 minutes at the earliest, often later), so the history in the app
 * stays the source of truth and this is a best-effort nudge.
 */

const TASK_NAME = 'smart-pantry.household-activity';
const PREFS_KEY = 'smart-pantry.activity-alert-prefs';
// One key for every household's cursor, so signing out can clear them all.
const CURSORS_KEY = 'smart-pantry.activity-cursors';
const CHANNEL_ID = 'household-activity';
const MINIMUM_INTERVAL_MINUTES = 15;

export type ActivityAlertPrefs = { enabled: boolean };

export async function readActivityAlertPrefs(): Promise<ActivityAlertPrefs> {
  const raw = await readStored(PREFS_KEY).catch(() => null);
  try {
    return { enabled: raw ? JSON.parse(raw).enabled === true : false };
  } catch {
    return { enabled: false };
  }
}

export function writeActivityAlertPrefs(prefs: ActivityAlertPrefs): Promise<void> {
  return writeStored(PREFS_KEY, JSON.stringify(prefs));
}

async function readCursors(): Promise<Record<string, string>> {
  const raw = await readStored(CURSORS_KEY).catch(() => null);
  try {
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/**
 * Remembers the newest event the user could have seen for a household. Called after every fetch of the history,
 * including from the app in the foreground, so the alert never repeats what was already on screen.
 */
export async function rememberActivityCursor(householdId: string, newest: string | undefined): Promise<void> {
  const cursors = await readCursors();
  const stored = cursors[householdId];
  const next = newest ?? stored ?? new Date().toISOString();
  // Compared as times: the server sends microseconds, a fallback from Date has milliseconds.
  if (stored && Date.parse(stored) > Date.parse(next)) return;
  await writeStored(CURSORS_KEY, JSON.stringify({ ...cursors, [householdId]: next }));
}

async function ensureChannel() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Cambios en la lista de compras',
    importance: AndroidImportance.DEFAULT,
  });
}

/** One run of the background check. Exported for tests and the "probar" path in development builds. */
export async function checkHouseholdActivity(): Promise<void> {
  if (!(await readActivityAlertPrefs()).enabled) return;
  // A fresh JS context (the app was closed) has no session in memory: read it from the device.
  const [token, householdId] = await Promise.all([readStored(TOKEN_KEY), readStored(HOUSEHOLD_KEY)]);
  if (!token || !householdId || !(await notificationsAllowed())) return;

  const cursor = (await readCursors())[householdId];
  const page = await api.activity.list({ limit: 50, after: cursor }, householdId, token);
  await rememberActivityCursor(householdId, page.events[0]?.created_at);
  // First run: start counting from now instead of announcing the whole history.
  if (!cursor) return;

  const fromOthers = page.events.filter((e) => !e.is_mine && SHOPPING_KINDS.has(e.kind));
  if (!fromOthers.length) return;
  await ensureChannel();
  await Notifications.scheduleNotificationAsync({
    content: {
      title: 'Lista de compras',
      body: summarizeShoppingActivity(fromOthers),
      data: { kind: ACTIVITY_ALERT_KIND, householdId, url: '/shopping' },
    },
    trigger: Platform.OS === 'android' ? { channelId: CHANNEL_ID } : null,
  });
}

// Must be defined at module scope, so the OS can run it when it starts the app's JS in the background.
if (REMINDERS_SUPPORTED) {
  TaskManager.defineTask(TASK_NAME, async () => {
    try {
      await checkHouseholdActivity();
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
  });
}

export type AlertAvailability = 'available' | 'restricted' | 'unsupported';

export async function activityAlertAvailability(): Promise<AlertAvailability> {
  if (!REMINDERS_SUPPORTED) return 'unsupported';
  const status = await BackgroundTask.getStatusAsync().catch(() => null);
  return status === BackgroundTask.BackgroundTaskStatus.Available ? 'available' : 'restricted';
}

/** Registers or unregisters the background task to match the saved preference. Safe to call often. */
export async function syncActivityAlertTask(): Promise<void> {
  if ((await activityAlertAvailability()) !== 'available') return;
  const [{ enabled }, registered] = await Promise.all([
    readActivityAlertPrefs(),
    TaskManager.isTaskRegisteredAsync(TASK_NAME),
  ]);
  if (enabled && !registered) {
    await BackgroundTask.registerTaskAsync(TASK_NAME, { minimumInterval: MINIMUM_INTERVAL_MINUTES });
  } else if (!enabled && registered) {
    await BackgroundTask.unregisterTaskAsync(TASK_NAME);
  }
}

/** On sign-out: stop checking and forget the cursors, so the next account starts fresh. */
export async function stopActivityAlerts(): Promise<void> {
  await writeStored(CURSORS_KEY, null).catch(() => undefined);
  if (!REMINDERS_SUPPORTED) return;
  if (await TaskManager.isTaskRegisteredAsync(TASK_NAME).catch(() => false)) {
    await BackgroundTask.unregisterTaskAsync(TASK_NAME);
  }
}
