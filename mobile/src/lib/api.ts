import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { todayIso } from './format';
import type {
  ActivityPage,
  CatalogItem,
  DraftItem,
  Household,
  HouseholdMember,
  Invitation,
  MealPlan,
  Membership,
  PantryItem,
  PantryItemUpdate,
  PantryStats,
  RecipeDetail,
  RecipeSuggestion,
  SessionResponse,
  ShoppingItem,
  StorageLocation,
  UpcomingDigest,
  User,
} from './types';

const API_PORT = 8000;
const REQUEST_TIMEOUT_MS = 15_000;
// AI captures read a whole receipt; the server gives Claude up to 60 s, so the app waits a little longer.
const CAPTURE_TIMEOUT_MS = 75_000;

/**
 * Picks the backend URL for the current runtime so no .env is needed in development:
 * an explicit EXPO_PUBLIC_API_URL wins; on web the API lives on the same host as the page;
 * on a device or emulator it lives on the machine running the Expo dev server.
 * Preview and store builds have no dev server to guess from: without EXPO_PUBLIC_API_URL they have no server.
 */
function resolveBaseUrl(): string | null {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (fromEnv) return fromEnv.replace(/\/$/, '');

  if (Platform.OS === 'web') {
    const host = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
    return `http://${host || 'localhost'}:${API_PORT}`;
  }

  if (!__DEV__) return null;

  // hostUri is "<dev-machine-ip>:<metro-port>" while running from the Expo dev server.
  const devHost = Constants.expoConfig?.hostUri?.split(':')[0];
  const isLoopback = !devHost || devHost === 'localhost' || devHost === '127.0.0.1';
  if (!isLoopback) return `http://${devHost}:${API_PORT}`;

  // The Android emulator reaches the host machine's loopback at 10.0.2.2.
  return Platform.OS === 'android' ? `http://10.0.2.2:${API_PORT}` : `http://localhost:${API_PORT}`;
}

export const BASE_URL = resolveBaseUrl();

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Session state for every request. lib/session.tsx owns and persists it; screens never pass tokens around. */
const authState: { token: string | null; householdId: string | null; onUnauthorized: (() => void) | null } = {
  token: null,
  householdId: null,
  onUnauthorized: null,
};

export function setAuthToken(token: string | null) {
  authState.token = token;
}

export function setActiveHousehold(householdId: string | null) {
  authState.householdId = householdId;
}

export function readActiveHousehold(): string | null {
  return authState.householdId;
}

/** Called when the server rejects the token (expired or signed out elsewhere). */
export function setUnauthorizedHandler(handler: (() => void) | null) {
  authState.onUnauthorized = handler;
}

async function request<T>(path: string, init?: RequestInit, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  if (!BASE_URL) {
    clearTimeout(timeout);
    throw new ApiError(0, 'Esta versión de la app no tiene configurada la dirección del servidor.');
  }
  const sentToken = authState.token;
  let response: Response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
        // The server computes "expires today" with the phone's calendar day, not its own time zone.
        'X-Local-Date': todayIso(),
        ...(sentToken ? { Authorization: `Bearer ${sentToken}` } : {}),
        ...init?.headers,
      },
    });
  } catch {
    // Network failures surface as opaque TypeErrors; give the user something actionable instead.
    throw new ApiError(
      0,
      __DEV__
        ? `No se pudo conectar con el servidor (${BASE_URL}). Verifica que el backend esté encendido.`
        : 'No se pudo conectar con el servidor. Revisa tu conexión a internet.',
    );
  } finally {
    clearTimeout(timeout);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    // Only a rejected session token signs the user out; a wrong password on sign-in also returns 401.
    if (response.status === 401 && sentToken && sentToken === authState.token) authState.onUnauthorized?.();
    throw new ApiError(response.status, detailMessage(body?.detail) ?? `Error ${response.status}`);
  }
  return response.status === 204 ? (undefined as T) : response.json();
}

// Same limits as the backend's RegisterRequest (backend/app/modules/auth/schemas.py).
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

const FIELD_ERRORS: Record<string, string> = {
  email: 'Revisa tu correo electrónico: no parece una dirección válida.',
  password: `La contraseña debe tener entre ${PASSWORD_MIN_LENGTH} y ${PASSWORD_MAX_LENGTH} caracteres.`,
  display_name: 'Escribe tu nombre.',
  name: 'Escribe un nombre.',
  code: 'Escribe el código de invitación.',
};

/** FastAPI validation errors (422) come as a list of English messages; show a Spanish one for the first field. */
function detailMessage(detail: unknown): string | undefined {
  if (typeof detail === 'string') return detail;
  if (!Array.isArray(detail) || !detail.length) return undefined;
  const field = Array.isArray(detail[0]?.loc) ? String(detail[0].loc.at(-1)) : '';
  return FIELD_ERRORS[field] ?? 'Revisa los datos e intenta de nuevo.';
}

const json = (method: string, body?: unknown, extra?: RequestInit): RequestInit => ({
  ...extra,
  method,
  body: JSON.stringify(body ?? {}),
});

/** Path under the active household, or under an explicit one (background work that must not follow a switch). */
function householdPath(path: string, householdId: string | null = authState.householdId): string {
  if (!householdId) throw new ApiError(0, 'Elige o crea un hogar para continuar.');
  return `/households/${householdId}${path}`;
}

type ActivityQuery = { limit?: number; before?: string; after?: string };

function query(params: Record<string, string | number | undefined>): string {
  const pairs = Object.entries(params).filter((entry): entry is [string, string | number] => entry[1] !== undefined);
  return pairs.length ? `?${pairs.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}` : '';
}

/** For background work that runs before the session is loaded (a fresh JS context): send this token explicitly. */
const withToken = (token?: string): RequestInit | undefined =>
  token ? { headers: { Authorization: `Bearer ${token}` } } : undefined;

export const api = {
  activity: {
    list: async (params: ActivityQuery = {}, householdId?: string, token?: string) =>
      request<ActivityPage>(householdPath(`/activity${query(params)}`, householdId ?? authState.householdId), withToken(token)),
    seen: async () => request<void>(householdPath('/activity/seen'), json('POST')),
  },
  auth: {
    register: (displayName: string, email: string, password: string) =>
      request<SessionResponse>('/auth/register', json('POST', { display_name: displayName, email, password })),
    login: (email: string, password: string) =>
      request<SessionResponse>('/auth/login', json('POST', { email, password })),
    logout: () => request<void>('/auth/logout', json('POST')),
    me: () => request<User>('/auth/me'),
  },
  households: {
    list: () => request<Membership[]>('/households'),
    create: (name: string) => request<Household>('/households', json('POST', { name })),
    members: async () => request<HouseholdMember[]>(householdPath('/members')),
    removeMember: async (memberId: string) =>
      request<void>(householdPath(`/members/${memberId}`), { method: 'DELETE' }),
    invite: async () => request<Invitation>(householdPath('/invitations'), json('POST')),
    join: (code: string) => request<Household>('/invitations/accept', json('POST', { code })),
  },
  pantry: {
    list: async (location?: StorageLocation) =>
      request<PantryItem[]>(householdPath(`/pantry${location ? `?location=${location}` : ''}`)),
    /** `expires_on: null` lets the server estimate the date for the chosen location. */
    add: async (items: (Omit<DraftItem, 'matched' | 'expires_on'> & { expires_on: string | null })[]) =>
      request<PantryItem[]>(householdPath('/pantry'), json('POST', items)),
    // `init` lets the offline outbox replay a change with the day it happened (X-Local-Date).
    consume: (id: string, kind: 'used' | 'discarded', init?: RequestInit) =>
      request<PantryItem>(`/pantry/${id}/consume`, json('POST', { kind }, init)),
    update: (id: string, changes: PantryItemUpdate, init?: RequestInit) =>
      request<PantryItem>(`/pantry/${id}`, json('PATCH', changes, init)),
    stats: async () => request<PantryStats>(householdPath('/pantry/stats')),
    digests: async (days: number, householdId: string) =>
      request<UpcomingDigest[]>(householdPath(`/pantry/digests?days=${days}`, householdId)),
  },
  capture: {
    text: async (text: string, source: 'voice' | 'manual' = 'voice') =>
      request<{ items: DraftItem[] }>(householdPath('/capture/text'), json('POST', { text, source }), CAPTURE_TIMEOUT_MS),
    receipt: async (uri: string, mimeType: string) => {
      const form = new FormData();
      if (Platform.OS === 'web') {
        // In a browser the picked photo is a blob: or data: URL, and FormData needs the bytes themselves.
        form.append('image', await (await fetch(uri)).blob(), 'ticket.jpg');
      } else {
        // React Native's FormData accepts a file descriptor object for uploads.
        form.append('image', { uri, name: 'ticket.jpg', type: mimeType } as unknown as Blob);
      }
      return request<{ items: DraftItem[] }>(
        householdPath('/capture/receipt'),
        { method: 'POST', body: form },
        CAPTURE_TIMEOUT_MS,
      );
    },
  },
  barcodes: {
    /** A draft for a scanned code; 404 means unknown: ask what it is and call again with `name`. */
    lookup: async (code: string, name?: string) =>
      request<DraftItem>(
        householdPath(`/barcodes/${encodeURIComponent(code)}${name ? `?name=${encodeURIComponent(name)}` : ''}`),
      ),
  },
  catalog: {
    search: (q: string) => request<CatalogItem[]>(`/catalog/search?q=${encodeURIComponent(q)}`),
  },
  recipes: {
    get: async (id: string) => request<RecipeDetail>(householdPath(`/recipes/${encodeURIComponent(id)}`)),
    suggestions: async (maxPrepMinutes?: number) =>
      request<RecipeSuggestion[]>(
        householdPath(`/recipes/suggestions${maxPrepMinutes ? `?max_prep_minutes=${maxPrepMinutes}` : ''}`),
      ),
  },
  mealPlan: {
    /** undefined when the household has no menu yet (204). */
    get: async () => request<MealPlan | undefined>(householdPath('/meal-plan')),
    create: async (days = 7, maxPrepMinutes?: number) =>
      request<MealPlan>(householdPath('/meal-plan'), json('POST', { days, max_prep_minutes: maxPrepMinutes ?? null })),
    swap: async (day: string) => request<MealPlan>(householdPath(`/meal-plan/days/${day}/swap`), json('POST')),
    remove: async () => request<void>(householdPath('/meal-plan'), { method: 'DELETE' }),
    addMissingToList: async () => request<ShoppingItem[]>(householdPath('/meal-plan/shopping-list'), json('POST')),
  },
  shopping: {
    list: async () => request<ShoppingItem[]>(householdPath('/shopping-list')),
    /** `id` is chosen on the phone, so sending the same add again after a lost answer does not duplicate it. */
    add: async (displayName: string, id?: string, householdId?: string, init?: RequestInit) =>
      request<ShoppingItem>(
        householdPath('/shopping-list', householdId ?? authState.householdId),
        json('POST', { display_name: displayName, id }, init),
      ),
    addMissingFromRecipe: async (recipeId: string) =>
      request<ShoppingItem[]>(householdPath(`/shopping-list/from-recipe/${recipeId}`), json('POST')),
    setChecked: (id: string, checked: boolean, init?: RequestInit) =>
      request<ShoppingItem>(`/shopping-list/${id}`, json('PATCH', { checked }, init)),
    checkout: async (householdId?: string, init?: RequestInit) =>
      request<PantryItem[]>(householdPath('/shopping-list/checkout', householdId ?? authState.householdId), json('POST', undefined, init)),
  },
};
