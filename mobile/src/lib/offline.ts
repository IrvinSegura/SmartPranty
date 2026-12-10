import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

import { api, ApiError } from './api';
import { daysUntil, estimatedExpiry, todayIso, urgencyFor } from './format';
import type { PantryItem, PantryItemUpdate, ShoppingItem } from './types';

/**
 * Offline mode for the two lists people use away from wifi: the pantry and the shopping list.
 *
 * - Every successful load is cached on the device, so the lists still show without a connection.
 * - Changes go into an outbox first (also on the device) and are sent in order when the server answers;
 *   screens apply the pending ones on top of what they load, so the user sees their change at once.
 * - The server wins conflicts: a change it rejects for good (the item was used up by someone else,
 *   or the user left the household) is dropped and counted, and the next load shows the real state.
 */

// ── Cache ──────────────────────────────────────────────────────────────

type Cached<T> = { savedAt: string; data: T };
const CACHE_PREFIX = 'smart-pantry.cache.';
const OUTBOX_KEY = 'smart-pantry.outbox';

const cacheKey = (householdId: string, name: string) => `${CACHE_PREFIX}${householdId}.${name}`;

export async function saveCached<T>(householdId: string, name: string, data: T): Promise<void> {
  const entry: Cached<T> = { savedAt: new Date().toISOString(), data };
  await AsyncStorage.setItem(cacheKey(householdId, name), JSON.stringify(entry)).catch(() => undefined);
}

export async function readCached<T>(householdId: string, name: string): Promise<Cached<T> | null> {
  const raw = await AsyncStorage.getItem(cacheKey(householdId, name)).catch(() => null);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Cached<T>;
  } catch {
    return null;
  }
}

/** Server unreachable (no network, server down): the cases where the cache and the outbox take over. */
export function isOffline(error: unknown): boolean {
  return error instanceof ApiError && error.status === 0;
}

// ── Outbox ─────────────────────────────────────────────────────────────

type Base = { opId: string; householdId: string; /** The phone's day when it happened: keeps stats and expiry right. */ localDate: string };
export type PendingOp = Base &
  (
    | { kind: 'pantry.consume'; itemId: string; consume: 'used' | 'discarded' }
    | { kind: 'pantry.update'; itemId: string; changes: PantryItemUpdate }
    | { kind: 'shopping.add'; item: ShoppingItem }
    | { kind: 'shopping.check'; itemId: string; checked: boolean }
    | { kind: 'shopping.checkout' }
  );

type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;
export type NewOp = DistributiveOmit<PendingOp, 'opId' | 'householdId' | 'localDate'>;

type OutboxState = {
  ops: PendingOp[];
  syncing: boolean;
  /** Changes the server refused since the user last saw the notice. */
  rejected: number;
  /** Bumped after each flush that sent something, so screens reload the real state. */
  syncedVersion: number;
  /** Last flush stopped because the server could not be reached. */
  offline: boolean;
};

let state: OutboxState = { ops: [], syncing: false, rejected: 0, syncedVersion: 0, offline: false };
let loaded: Promise<void> | null = null;
const listeners = new Set<() => void>();

function setState(patch: Partial<OutboxState>) {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

function loadOutbox(): Promise<void> {
  loaded ??= AsyncStorage.getItem(OUTBOX_KEY)
    .then((raw) => {
      // Ops queued meanwhile (before the read finished) go after the stored ones, keeping their order.
      if (raw) setState({ ops: [...(JSON.parse(raw) as PendingOp[]), ...state.ops] });
    })
    .catch(() => undefined);
  return loaded;
}

async function persist() {
  await AsyncStorage.setItem(OUTBOX_KEY, JSON.stringify(state.ops)).catch(() => undefined);
}

let opCounter = 0;

/**
 * Queues a change and tries to send it right away. Resolves with its id once it is safely stored, not when it
 * is sent; `await flush()` and `isPending(id)` tell whether it reached the server.
 */
export async function enqueue(householdId: string, op: NewOp): Promise<string> {
  await loadOutbox();
  const pending = { ...op, householdId, localDate: todayIso(), opId: `${Date.now()}-${opCounter++}` } as PendingOp;
  setState({ ops: [...state.ops, pending] });
  await persist();
  void flush();
  return pending.opId;
}

export function isPending(opId: string): boolean {
  return state.ops.some((op) => op.opId === opId);
}

/** What a send attempt means for the op: done (or refused for good), or retry later. */
async function send(op: PendingOp): Promise<'done' | 'rejected' | 'retry'> {
  // The day it happened, not the day it syncs (the server ignores it if more than a day off).
  const day = { headers: { 'X-Local-Date': op.localDate } };
  try {
    switch (op.kind) {
      case 'pantry.consume':
        await api.pantry.consume(op.itemId, op.consume, day);
        break;
      case 'pantry.update':
        await api.pantry.update(op.itemId, op.changes, day);
        break;
      case 'shopping.add':
        await api.shopping.add(op.item.display_name, op.item.id, op.householdId, day);
        break;
      case 'shopping.check':
        await api.shopping.setChecked(op.itemId, op.checked, day);
        break;
      case 'shopping.checkout':
        await api.shopping.checkout(op.householdId, day);
        break;
    }
    return 'done';
  } catch (e) {
    if (!(e instanceof ApiError)) return 'retry';
    // Unreachable, server trouble, throttled, or signed out (the session handler takes over): keep it.
    if (e.status === 0 || e.status >= 500 || e.status === 429 || e.status === 401) return 'retry';
    // 409 on consume means someone already used it: the goal is met.
    if (e.status === 409 && op.kind === 'pantry.consume') return 'done';
    return 'rejected'; // 404 (gone or no longer a member), 409, 422: the server's state wins
  }
}

let flushing: Promise<void> | null = null;

/** Sends queued changes in order, one at a time. Concurrent calls share the same run. */
export function flush(): Promise<void> {
  flushing ??= (async () => {
    await loadOutbox();
    if (!state.ops.length) {
      if (state.offline) setState({ offline: false });
      return;
    }
    setState({ syncing: true });
    let sent = 0;
    let rejected = 0;
    let offline = false;
    while (state.ops.length) {
      const op = state.ops[0];
      const result = await send(op);
      if (result === 'retry') {
        offline = true;
        break;
      }
      if (result === 'rejected') rejected++;
      sent++;
      setState({ ops: state.ops.filter((o) => o.opId !== op.opId) });
      await persist();
    }
    setState({
      syncing: false,
      offline,
      rejected: state.rejected + rejected,
      syncedVersion: sent ? state.syncedVersion + 1 : state.syncedVersion,
    });
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}

/** The outbox outside React (screens use the hooks below). */
export function readOutboxState(): OutboxState {
  return state;
}

export function dismissRejected() {
  setState({ rejected: 0 });
}

/** On sign-out: the queued changes and cached lists belong to the previous account. */
export async function clearOfflineData(): Promise<void> {
  setState({ ops: [], rejected: 0, offline: false });
  const keys = await AsyncStorage.getAllKeys().catch(() => [] as readonly string[]);
  await AsyncStorage.multiRemove([OUTBOX_KEY, ...keys.filter((k) => k.startsWith(CACHE_PREFIX))]).catch(() => undefined);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  void loadOutbox();
  return () => listeners.delete(listener);
}

/** Every queued change, for every household (the sync loop needs to know if anything waits). */
export function useOutboxState(): OutboxState {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

/** The outbox as one household's screens see it. */
export function useOutbox(householdId: string) {
  const snapshot = useOutboxState();
  return {
    ...snapshot,
    ops: snapshot.ops.filter((op) => op.householdId === householdId),
  };
}

// ── Pending changes on top of loaded lists ────────────────────────────

export function applyPantryOps(items: PantryItem[], ops: PendingOp[]): PantryItem[] {
  let result = items;
  for (const op of ops) {
    if (op.kind === 'pantry.consume') result = result.filter((i) => i.id !== op.itemId);
    else if (op.kind === 'pantry.update') result = result.map((i) => (i.id === op.itemId ? applyItemChanges(i, op) : i));
  }
  return result;
}

function applyItemChanges(item: PantryItem, { changes, localDate }: { changes: PantryItemUpdate; localDate: string }): PantryItem {
  const edited = { ...item, ...changes };
  // A move without a date (queued by an older version of the app): the server estimates it from the day of the change.
  const moved = changes.location !== undefined && changes.location !== item.location;
  const expiresOn = changes.expires_on ?? (moved ? estimatedExpiry(item, edited.location, localDate) : undefined);
  return expiresOn ? withExpiry(edited, expiresOn) : edited;
}

/** A saved copy, counted from today: its `days_left` and `urgency` were right on the day it was saved. */
export function countFromToday(items: PantryItem[]): PantryItem[] {
  return items.map((item) => withExpiry(item, item.expires_on));
}

function withExpiry(item: PantryItem, expiresOn: string): PantryItem {
  const days = daysUntil(expiresOn);
  return { ...item, expires_on: expiresOn, days_left: days, urgency: urgencyFor(days, item.soon_threshold_days) };
}

export function applyShoppingOps(items: ShoppingItem[], ops: PendingOp[]): ShoppingItem[] {
  let result = items;
  for (const op of ops) {
    if (op.kind === 'shopping.add' && !result.some((i) => i.id === op.item.id)) result = [...result, op.item];
    else if (op.kind === 'shopping.check') result = result.map((i) => (i.id === op.itemId ? { ...i, checked: op.checked } : i));
    else if (op.kind === 'shopping.checkout') result = result.filter((i) => !i.checked);
  }
  return result;
}

/** Ids touched by changes still waiting to be sent: the screens mark them as "pending". */
export function pendingIds(ops: PendingOp[]): Set<string> {
  const ids = new Set<string>();
  for (const op of ops) {
    if (op.kind === 'shopping.add') ids.add(op.item.id);
    else if ('itemId' in op) ids.add(op.itemId);
  }
  return ids;
}
