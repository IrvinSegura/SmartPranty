import * as Notifications from 'expo-notifications';
import { AndroidImportance, IosAuthorizationStatus } from 'expo-notifications';
import { Platform } from 'react-native';

import { api, ApiError } from './api';
import { readStored, writeStored } from './device-storage';
import { parseIsoDate } from './format';

/**
 * Daily "about to expire" reminder as local notifications: the server says what each of the next days' digest
 * will be, and each sync replaces the schedule with one notification per day that has something to say.
 */

export const REMINDERS_SUPPORTED = Platform.OS !== 'web';
export const REMINDER_HOURS = [8, 9, 13, 20] as const;

const PREFS_KEY = 'smart-pantry.reminder-prefs';
const CHANNEL_ID = 'daily-digest';
const DAYS_AHEAD = 7;
const REMINDER_KIND = 'pantry-digest';
/** Notifications about what other members did (lib/activity-alerts.ts). */
export const ACTIVITY_ALERT_KIND = 'household-activity';

export type ReminderPrefs = { enabled: boolean; hour: number };
const DEFAULT_PREFS: ReminderPrefs = { enabled: false, hour: 9 };

export type SyncResult =
  | { status: 'scheduled'; next: Date | null }
  | { status: 'off' }
  | { status: 'no-permission' }
  /** A later sync or a cancel was requested meanwhile; it decides the schedule. */
  | { status: 'superseded' }
  /** The user is no longer a member of the household (404). */
  | { status: 'gone' };

export async function readReminderPrefs(): Promise<ReminderPrefs> {
  const raw = await readStored(PREFS_KEY).catch(() => null);
  if (!raw) return DEFAULT_PREFS;
  try {
    const parsed = JSON.parse(raw) as Partial<ReminderPrefs>;
    const hour = typeof parsed.hour === 'number' && parsed.hour >= 0 && parsed.hour <= 23 ? parsed.hour : DEFAULT_PREFS.hour;
    return { enabled: parsed.enabled === true, hour };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function writeReminderPrefs(prefs: ReminderPrefs): Promise<void> {
  return writeStored(PREFS_KEY, JSON.stringify(prefs));
}

let handlerInstalled = false;

/** Shows reminders even while the app is open (the default is to drop them silently in the foreground). */
export function installNotificationHandler() {
  if (!REMINDERS_SUPPORTED || handlerInstalled) return;
  handlerInstalled = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: false,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
}

async function ensureChannel() {
  // Android 13+ shows the permission prompt only once a channel exists.
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Resumen diario de caducidad',
    importance: AndroidImportance.DEFAULT,
  });
}

function isPermissionGranted(settings: Notifications.NotificationPermissionsStatus): boolean {
  return settings.granted || settings.ios?.status === IosAuthorizationStatus.PROVISIONAL;
}

/** Whether notifications can be shown right now, without asking. */
export async function notificationsAllowed(): Promise<boolean> {
  if (!REMINDERS_SUPPORTED) return false;
  return isPermissionGranted(await Notifications.getPermissionsAsync());
}

/** Asks for permission only when needed. Returns false if the user denied it (now or before). */
export async function requestReminderPermission(): Promise<boolean> {
  if (!REMINDERS_SUPPORTED) return false;
  await ensureChannel();
  const current = await Notifications.getPermissionsAsync();
  if (isPermissionGranted(current)) return true;
  if (!current.canAskAgain) return false;
  return isPermissionGranted(await Notifications.requestPermissionsAsync());
}

// Syncs and cancels run one at a time, in request order: two overlapping syncs (app opened, then a household
// switch) could otherwise interleave their cancel/schedule steps and leave both households' reminders scheduled.
// Each request bumps `generation`, so a sync that finishes its fetch after a newer request gives way to it.
let generation = 0;
let queue: Promise<unknown> = Promise.resolve();

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

async function cancelScheduled(): Promise<void> {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled
      .filter((n) => n.content.data?.kind === REMINDER_KIND)
      .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)),
  );
}

/**
 * Removes this app's digest reminders. On sign-out also clears the ones already shown, since they describe
 * the previous account's pantry.
 */
export function cancelDigestReminders({ dismissShown = false } = {}): Promise<void> {
  if (!REMINDERS_SUPPORTED) return Promise.resolve();
  ++generation;
  return enqueue(async () => {
    await cancelScheduled();
    if (dismissShown) await Notifications.dismissAllNotificationsAsync();
  });
}

/** Replaces the scheduled reminders with fresh ones for the given household. */
export function syncDigestReminders(householdId: string): Promise<SyncResult> {
  if (!REMINDERS_SUPPORTED) return Promise.resolve({ status: 'off' });
  const requested = ++generation;
  return enqueue(async (): Promise<SyncResult> => {
    if (requested !== generation) return { status: 'superseded' };
    const prefs = await readReminderPrefs(); // read here, not at request time: a later toggle may have changed it
    if (!prefs.enabled) {
      await cancelScheduled();
      return { status: 'off' };
    }
    // Without permission scheduling would silently do nothing; do not prompt here (only from the settings toggle).
    if (!isPermissionGranted(await Notifications.getPermissionsAsync())) return { status: 'no-permission' };

    // Fetch first: if the server is unreachable, keep the previous schedule instead of wiping it.
    let digests;
    try {
      digests = await api.pantry.digests(DAYS_AHEAD, householdId);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        await cancelScheduled();
        return { status: 'gone' };
      }
      throw e;
    }
    if (requested !== generation) return { status: 'superseded' };

    await ensureChannel();
    await cancelScheduled();
    const now = Date.now();
    const upcoming = digests
      .map((digest) => {
        const at = parseIsoDate(digest.day);
        at.setHours(prefs.hour, 0, 0, 0);
        return { digest, at };
      })
      .filter(({ at }) => at.getTime() > now); // today's hour may have passed already
    await Promise.all(
      upcoming.map(({ digest, at }) =>
        Notifications.scheduleNotificationAsync({
          identifier: `${REMINDER_KIND}-${digest.day}`,
          content: {
            title: digest.title,
            body: digest.body,
            data: { kind: REMINDER_KIND, householdId, url: '/recipes' },
          },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId: CHANNEL_ID },
        }),
      ),
    );
    return { status: 'scheduled', next: upcoming[0]?.at ?? null };
  });
}

export type ReminderUrl = '/' | '/recipes' | '/shopping';
const REMINDER_URLS: readonly ReminderUrl[] = ['/', '/recipes', '/shopping'];

/** Household and screen a tapped notification points to, or null if it is not one of ours. */
export function reminderTarget(response: Notifications.NotificationResponse | null | undefined) {
  const data = response?.notification.request.content.data;
  if (!data || (data.kind !== REMINDER_KIND && data.kind !== ACTIVITY_ALERT_KIND)) return null;
  const url = REMINDER_URLS.find((u) => u === data.url) ?? '/';
  return { householdId: typeof data.householdId === 'string' ? data.householdId : null, url };
}
