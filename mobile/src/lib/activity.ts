import { useSyncExternalStore } from 'react';

import { rememberActivityCursor } from './activity-alerts';
import { api } from './api';
import type { ActivityPage } from './types';

/**
 * Unread count of the household history, shared by the tab badge and the Household screen.
 * A tiny external store instead of a context: the tabs and the screen read it, nothing else re-renders.
 */
let unread = 0;
let householdId: string | null = null;
const listeners = new Set<() => void>();

function setUnread(next: number) {
  if (next === unread) return;
  unread = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useUnreadActivity(): number {
  return useSyncExternalStore(subscribe, () => unread, () => 0);
}

/** Called when the tabs mount for a household: forget the previous household's count. */
export function trackActivityFor(id: string | null) {
  if (id === householdId) return;
  householdId = id;
  setUnread(0);
}

/** Applies a page fetched for `forHousehold`, unless the user switched households meanwhile. */
export function applyActivityPage(forHousehold: string, page: ActivityPage) {
  if (forHousehold !== householdId) return;
  setUnread(page.unread_count);
  void rememberActivityCursor(forHousehold, page.events[0]?.created_at).catch(() => undefined);
}

export async function refreshUnreadActivity(forHousehold: string): Promise<void> {
  applyActivityPage(forHousehold, await api.activity.list({ limit: 1 }, forHousehold));
}

/** The user is looking at the history: clear the badge here and on the server. */
export async function markActivitySeen(): Promise<void> {
  setUnread(0);
  await api.activity.seen();
}
