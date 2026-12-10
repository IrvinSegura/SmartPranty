/// <reference types="jest" />
import { daysUntil, shiftIsoDate, todayIso } from './format';
import type { PendingOp } from './offline';
import type { PantryItem, ShoppingItem } from './types';

type Offline = typeof import('./offline');
type Api = typeof import('./api');
type Storage = typeof import('@react-native-async-storage/async-storage').default;

const HOUSEHOLD = 'h1';
const OUTBOX_KEY = 'smart-pantry.outbox';

/** What the fake server answers: a status (and body), or `'offline'` when the request never reaches it. */
type Answer = { status: number; body?: unknown } | 'offline';
type Sent = { path: string; method: string; body: unknown; localDate: string };

let offline: Offline;
let api: Api;
let storage: Storage;
let sent: Sent[];
let answer: (path: string) => Answer;

/** A fresh module (its outbox lives in module state) and a fresh device storage for every test. */
function loadModules() {
  /* eslint-disable @typescript-eslint/no-require-imports -- isolateModules only works with require */
  jest.isolateModules(() => {
    const storageModule = require('@react-native-async-storage/async-storage');
    storage = storageModule.default ?? storageModule;
    api = require('./api');
    offline = require('./offline');
  });
  /* eslint-enable @typescript-eslint/no-require-imports */
}

beforeEach(() => {
  sent = [];
  answer = () => ({ status: 200, body: {} });
  globalThis.fetch = jest.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    const result = answer(path);
    if (result === 'offline') throw new TypeError('Network request failed');
    const headers = (init?.headers ?? {}) as Record<string, string>;
    sent.push({
      path,
      method: init?.method ?? 'GET',
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      localDate: headers['X-Local-Date'],
    });
    return {
      ok: result.status < 400,
      status: result.status,
      json: async () => result.body ?? {},
    } as Response;
  }) as typeof fetch;
  loadModules();
});

afterEach(() => {
  jest.useRealTimers();
});

const storedOps = async (): Promise<PendingOp[]> => JSON.parse((await storage.getItem(OUTBOX_KEY)) ?? '[]');

describe('outbox', () => {
  it('keeps a change made offline on the device and sends it once the server answers', async () => {
    answer = () => 'offline';
    const opId = await offline.enqueue(HOUSEHOLD, { kind: 'pantry.consume', itemId: 'milk', consume: 'used' });
    await offline.flush();

    expect(offline.isPending(opId)).toBe(true);
    expect(offline.readOutboxState().offline).toBe(true);
    expect((await storedOps()).map((op) => op.opId)).toEqual([opId]);

    answer = () => ({ status: 200 });
    await offline.flush();

    expect(sent).toEqual([expect.objectContaining({ path: '/pantry/milk/consume', method: 'POST', body: { kind: 'used' } })]);
    expect(offline.isPending(opId)).toBe(false);
    expect(await storedOps()).toEqual([]);
    expect(offline.readOutboxState()).toMatchObject({ offline: false, syncing: false, syncedVersion: 1 });
  });

  it('sends changes in the order they were made', async () => {
    answer = () => 'offline';
    await offline.enqueue(HOUSEHOLD, { kind: 'shopping.add', item: shoppingItem('s1', 'tortillas') });
    await offline.enqueue(HOUSEHOLD, { kind: 'shopping.check', itemId: 's1', checked: true });
    await offline.enqueue(HOUSEHOLD, { kind: 'shopping.checkout' });
    await offline.flush();

    answer = () => ({ status: 200 });
    await offline.flush();

    expect(sent.map((r) => `${r.method} ${r.path}`)).toEqual([
      `POST /households/${HOUSEHOLD}/shopping-list`,
      'PATCH /shopping-list/s1',
      `POST /households/${HOUSEHOLD}/shopping-list/checkout`,
    ]);
    expect(sent[0].body).toEqual({ display_name: 'tortillas', id: 's1' });
  });

  it('sends each change with the day it was made, not the day it syncs', async () => {
    jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'nextTick', 'queueMicrotask'] });
    jest.setSystemTime(new Date('2026-12-01T20:00:00'));
    answer = () => 'offline';
    await offline.enqueue(HOUSEHOLD, { kind: 'pantry.update', itemId: 'chicken', changes: { location: 'freezer' } });
    await offline.flush();

    jest.setSystemTime(new Date('2026-12-02T08:00:00'));
    answer = () => ({ status: 200 });
    await offline.flush();

    expect(sent).toEqual([expect.objectContaining({ path: '/pantry/chicken', localDate: '2026-12-01' })]);
  });

  it.each([
    ['server error', 500],
    ['throttled', 429],
    ['signed out', 401],
  ])('keeps the change and stops the queue on a temporary failure (%s)', async (_, status) => {
    answer = () => 'offline';
    const first = await offline.enqueue(HOUSEHOLD, { kind: 'pantry.consume', itemId: 'a', consume: 'used' });
    const second = await offline.enqueue(HOUSEHOLD, { kind: 'pantry.consume', itemId: 'b', consume: 'used' });
    await offline.flush();

    answer = () => ({ status });
    await offline.flush();

    expect(sent.map((r) => r.path)).toEqual(['/pantry/a/consume']); // the second one waits its turn
    expect(offline.isPending(first) && offline.isPending(second)).toBe(true);
    expect(offline.readOutboxState().rejected).toBe(0);
  });

  it('drops a change the server refuses for good, counts it, and goes on with the rest', async () => {
    answer = () => 'offline';
    await offline.enqueue(HOUSEHOLD, { kind: 'pantry.update', itemId: 'gone', changes: { quantity: '2' } });
    await offline.enqueue(HOUSEHOLD, { kind: 'shopping.check', itemId: 's1', checked: true });
    await offline.flush();

    answer = (path) => (path === '/pantry/gone' ? { status: 404, body: { detail: 'Ese producto ya no está en la despensa.' } } : { status: 200 });
    await offline.flush();

    expect(sent.map((r) => r.path)).toEqual(['/pantry/gone', '/shopping-list/s1']);
    expect(offline.readOutboxState()).toMatchObject({ ops: [], rejected: 1 });

    offline.dismissRejected();
    expect(offline.readOutboxState().rejected).toBe(0);
  });

  it('takes a 409 on "used" as done: someone else already used it up', async () => {
    answer = () => ({ status: 409 });
    await offline.enqueue(HOUSEHOLD, { kind: 'pantry.consume', itemId: 'milk', consume: 'used' });
    await offline.flush();

    expect(offline.readOutboxState()).toMatchObject({ ops: [], rejected: 0 });
  });

  it('picks up the changes saved by a previous run before the new ones', async () => {
    const saved: PendingOp = {
      opId: 'old',
      householdId: HOUSEHOLD,
      localDate: '2026-12-01',
      kind: 'pantry.consume',
      itemId: 'old-item',
      consume: 'discarded',
    };
    await storage.setItem(OUTBOX_KEY, JSON.stringify([saved]));
    answer = () => ({ status: 200 });

    await offline.enqueue(HOUSEHOLD, { kind: 'pantry.consume', itemId: 'new-item', consume: 'used' });
    await offline.flush();

    expect(sent.map((r) => r.path)).toEqual(['/pantry/old-item/consume', '/pantry/new-item/consume']);
    expect(sent[0].localDate).toBe('2026-12-01');
  });

  it('forgets queued changes and cached lists on sign-out', async () => {
    answer = () => 'offline';
    await offline.enqueue(HOUSEHOLD, { kind: 'shopping.checkout' });
    await offline.saveCached(HOUSEHOLD, 'shopping', [shoppingItem('s1', 'leche')]);
    await storage.setItem('unrelated', 'kept');

    await offline.clearOfflineData();

    expect(offline.readOutboxState().ops).toEqual([]);
    expect(await storage.getItem(OUTBOX_KEY)).toBeNull();
    expect(await offline.readCached(HOUSEHOLD, 'shopping')).toBeNull();
    expect(await storage.getItem('unrelated')).toBe('kept');
  });
});

describe('cache', () => {
  it('returns what was saved for the household, with when', async () => {
    await offline.saveCached(HOUSEHOLD, 'shopping', [shoppingItem('s1', 'leche')]);

    const cached = await offline.readCached<ShoppingItem[]>(HOUSEHOLD, 'shopping');

    expect(cached?.data).toEqual([shoppingItem('s1', 'leche')]);
    expect(Number.isNaN(Date.parse(cached?.savedAt ?? ''))).toBe(false);
    expect(await offline.readCached('other-household', 'shopping')).toBeNull();
  });

  it('only counts "server unreachable" as offline', () => {
    const { ApiError } = api;
    expect(offline.isOffline(new ApiError(0, 'sin conexión'))).toBe(true);
    expect(offline.isOffline(new ApiError(500, 'error'))).toBe(false);
    expect(offline.isOffline(new Error('other'))).toBe(false);
  });
});

describe('pending changes on top of the loaded pantry', () => {
  const op = (fields: Partial<PendingOp> & Pick<PendingOp, 'kind'>): PendingOp =>
    ({ opId: '1', householdId: HOUSEHOLD, localDate: '2026-12-01', ...fields }) as PendingOp;

  it('dates an item moved offline the way the server will: from the day of the move', () => {
    const [moved] = offline.applyPantryOps(
      [pantryItem({ soon_threshold_days: 3 })],
      [op({ kind: 'pantry.update', itemId: 'chicken', changes: { location: 'freezer' } })],
    );

    expect(moved).toMatchObject({ location: 'freezer', expires_on: '2027-08-28' });
    expect(moved.days_left).toBe(daysUntil('2027-08-28'));
  });

  it('labels the new date with the threshold the server sent', () => {
    const changes = { expires_on: shiftDays(10) };

    const [withThree] = offline.applyPantryOps([pantryItem({ soon_threshold_days: 3 })], [op({ kind: 'pantry.update', itemId: 'chicken', changes })]);
    const [withTen] = offline.applyPantryOps([pantryItem({ soon_threshold_days: 10 })], [op({ kind: 'pantry.update', itemId: 'chicken', changes })]);

    expect(withThree).toMatchObject({ days_left: 10, urgency: 'ok' });
    expect(withTen).toMatchObject({ days_left: 10, urgency: 'soon' });
  });

  it('keeps the date the user chose when they moved it too', () => {
    const [moved] = offline.applyPantryOps(
      [pantryItem()],
      [op({ kind: 'pantry.update', itemId: 'chicken', changes: { location: 'freezer', expires_on: shiftDays(0) } })],
    );

    expect(moved).toMatchObject({ location: 'freezer', expires_on: shiftDays(0), urgency: 'today' });
  });

  it('leaves the date alone for edits that do not move it', () => {
    const item = pantryItem();
    const [edited] = offline.applyPantryOps(
      [item],
      [op({ kind: 'pantry.update', itemId: 'chicken', changes: { location: 'fridge', quantity: '0.5' } })],
    );

    expect(edited).toEqual({ ...item, quantity: '0.5' });
  });

  it('counts a saved copy from today, not from the day it was saved', () => {
    const savedTwoDaysAgo = pantryItem({ expires_on: shiftDays(1), days_left: 3, urgency: 'soon' });

    expect(offline.countFromToday([savedTwoDaysAgo])).toEqual([{ ...savedTwoDaysAgo, days_left: 1, urgency: 'soon' }]);
    expect(offline.countFromToday([{ ...savedTwoDaysAgo, expires_on: shiftDays(-1) }])[0]).toMatchObject({ days_left: -1, urgency: 'expired' });
  });

  it('hides what was used or thrown away, and marks what is still waiting', () => {
    const ops = [op({ kind: 'pantry.consume', itemId: 'chicken', consume: 'used' })];

    expect(offline.applyPantryOps([pantryItem(), pantryItem({ id: 'milk' })], ops).map((i) => i.id)).toEqual(['milk']);
    expect(offline.pendingIds(ops)).toEqual(new Set(['chicken']));
  });

  it('applies shopping changes: add once, check, and check out what was checked', () => {
    const ops = [
      op({ kind: 'shopping.add', item: shoppingItem('s2', 'huevo') }),
      op({ kind: 'shopping.add', item: shoppingItem('s2', 'huevo') }),
      op({ kind: 'shopping.check', itemId: 's1', checked: true }),
      op({ kind: 'shopping.checkout' }),
    ];

    expect(offline.applyShoppingOps([shoppingItem('s1', 'leche')], ops).map((i) => i.id)).toEqual(['s2']);
    expect(offline.pendingIds(ops)).toEqual(new Set(['s1', 's2']));
  });
});

// ── Fixtures ───────────────────────────────────────────────────────────

function pantryItem(fields: Partial<PantryItem> = {}): PantryItem {
  return {
    id: 'chicken',
    catalog_item_id: 'c1',
    display_name: 'pechuga de pollo',
    quantity: '1.000',
    unit: 'kg',
    location: 'fridge',
    expires_on: shiftDays(2),
    status: 'active',
    source: 'manual',
    urgency: 'soon',
    days_left: 2,
    soon_threshold_days: 3,
    shelf_life_days: { fridge: 2, freezer: 270, pantry: 180 },
    ...fields,
  };
}

function shoppingItem(id: string, name: string): ShoppingItem {
  return { id, catalog_item_id: null, display_name: name, quantity: '1', unit: 'pieza', origin: 'manual', recipe_id: null, checked: false };
}

function shiftDays(days: number): string {
  return shiftIsoDate(todayIso(), days);
}
