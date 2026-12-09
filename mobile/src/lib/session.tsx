import { addNetworkStateListener } from 'expo-network';
import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import { api, ApiError, readActiveHousehold, setActiveHousehold, setAuthToken, setUnauthorizedHandler } from './api';
import { HOUSEHOLD_KEY, readStored, TOKEN_KEY, writeStored } from './device-storage';
import { stopActivityAlerts } from './activity-alerts';
import { clearOfflineData } from './offline';
import { cancelDigestReminders } from './reminders';
import type { Membership, SessionResponse, User } from './types';

export const DEFAULT_HOUSEHOLD_NAME = 'Mi casa';

// The last confirmed account (user and households), so the app can open without a connection.
const ACCOUNT_KEY = 'smart-pantry.account';
const OFFLINE_RETRY_MS = 30_000;

export type SessionState =
  | { status: 'loading' }
  | { status: 'signedOut' }
  /** A token is stored but the server could not be reached to confirm it. */
  | { status: 'unreachable'; message: string }
  | {
      status: 'signedIn';
      user: User;
      households: Membership[];
      householdId: string | null;
      /** Opened from the account saved on the device because the server could not be reached. */
      offline: boolean;
    };

type SessionActions = {
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (displayName: string, email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  retry: () => void;
  /** Re-reads the user's households (after joining, leaving or being removed from one). */
  refresh: () => Promise<void>;
  selectHousehold: (householdId: string) => void;
  createHousehold: (name: string) => Promise<void>;
  joinHousehold: (code: string) => Promise<void>;
};

const SessionContext = createContext<(SessionActions & { state: SessionState }) | null>(null);

/** Keeps the stored choice when it is still valid; otherwise falls back to the first household. */
function pickHouseholdId(households: Membership[], preferred: string | null): string | null {
  if (preferred && households.some((h) => h.household_id === preferred)) return preferred;
  return households[0]?.household_id ?? null;
}

/** Storage failures are not worth interrupting the user for: the next launch just asks to sign in again. */
function persist(key: string, value: string | null) {
  void writeStored(key, value).catch(() => undefined);
}

type Account = { user: User; households: Membership[] };

type StoredSession =
  | { kind: 'none' }
  | { kind: 'expired' }
  | { kind: 'unreachable'; message: string }
  | { kind: 'found'; account: Account; preferred: string | null; offline: boolean };

async function loadAccount(knownUser?: User): Promise<Account> {
  const [user, households] = await Promise.all([knownUser ?? api.auth.me(), api.households.list()]);
  return { user, households };
}

/** Reads the token kept on the device and confirms it with the server. */
async function loadStoredSession(): Promise<StoredSession> {
  const [token, preferred] = await Promise.all([
    readStored(TOKEN_KEY).catch(() => null),
    readStored(HOUSEHOLD_KEY).catch(() => null),
  ]);
  if (!token) return { kind: 'none' };
  setAuthToken(token);
  try {
    return { kind: 'found', account: await loadAccount(), preferred, offline: false };
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return { kind: 'expired' };
    // No connection: open with the account as it was last confirmed; the server confirms it later.
    const saved = e instanceof ApiError && e.status === 0 ? await readSavedAccount() : null;
    if (saved) return { kind: 'found', account: saved, preferred, offline: true };
    return { kind: 'unreachable', message: e instanceof Error ? e.message : 'Sin conexión' };
  }
}

async function readSavedAccount(): Promise<Account | null> {
  const raw = await readStored(ACCOUNT_KEY).catch(() => null);
  try {
    const parsed = raw ? (JSON.parse(raw) as Account) : null;
    return parsed?.user && Array.isArray(parsed.households) ? parsed : null;
  } catch {
    return null;
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>({ status: 'loading' });

  const activate = useCallback(({ user, households }: Account, preferred: string | null, offline = false) => {
    const householdId = pickHouseholdId(households, preferred);
    if (!offline) persist(ACCOUNT_KEY, JSON.stringify({ user, households }));
    // Set synchronously so the first request of any screen already targets this household.
    setActiveHousehold(householdId);
    persist(HOUSEHOLD_KEY, householdId);
    // Left or removed from the last household: its reminders no longer apply.
    if (!householdId) void cancelDigestReminders().catch(() => undefined);
    setState({ status: 'signedIn', user, households, householdId, offline });
  }, []);

  const clearLocalSession = useCallback(() => {
    setAuthToken(null);
    setActiveHousehold(null);
    persist(TOKEN_KEY, null);
    persist(HOUSEHOLD_KEY, null);
    persist(ACCOUNT_KEY, null);
    // Reminders describe this account's pantry; the next person to sign in on this device must not get them.
    void cancelDigestReminders({ dismissShown: true }).catch(() => undefined);
    void stopActivityAlerts().catch(() => undefined);
    void clearOfflineData();
    setState({ status: 'signedOut' });
  }, []);

  /** Applies what loadStoredSession found; called from a promise callback, never synchronously in an effect. */
  const applyStored = useCallback(
    (found: StoredSession) => {
      if (found.kind === 'found') activate(found.account, found.preferred, found.offline);
      else if (found.kind === 'expired') clearLocalSession();
      else setState(found.kind === 'none' ? { status: 'signedOut' } : { status: 'unreachable', message: found.message });
    },
    [activate, clearLocalSession],
  );

  useEffect(() => {
    let active = true;
    setUnauthorizedHandler(clearLocalSession);
    loadStoredSession().then((found) => active && applyStored(found));
    return () => {
      active = false;
      setUnauthorizedHandler(null);
    };
  }, [applyStored, clearLocalSession]);

  const openedOffline = state.status === 'signedIn' && state.offline;
  useEffect(() => {
    if (!openedOffline) return;
    let active = true;
    const confirm = () =>
      // A rejected token signs out through the unauthorized handler; anything else just tries again later.
      void loadAccount()
        .then((account) => active && activate(account, readActiveHousehold()))
        .catch(() => undefined);
    const timer = setInterval(confirm, OFFLINE_RETRY_MS);
    const network = addNetworkStateListener(({ isConnected }) => isConnected && confirm());
    return () => {
      active = false;
      clearInterval(timer);
      network.remove();
    };
  }, [openedOffline, activate]);

  const startSession = useCallback(
    async ({ token, user }: SessionResponse) => {
      await writeStored(TOKEN_KEY, token);
      setAuthToken(token);
      const [account, preferred] = await Promise.all([loadAccount(user), readStored(HOUSEHOLD_KEY).catch(() => null)]);
      activate(account, preferred);
    },
    [activate],
  );

  const currentHouseholdId = state.status === 'signedIn' ? state.householdId : null;
  const currentUser = state.status === 'signedIn' ? state.user : undefined;

  const refresh = useCallback(async () => {
    activate(await loadAccount(currentUser), currentHouseholdId);
  }, [activate, currentUser, currentHouseholdId]);

  const actions = useMemo<SessionActions>(
    () => ({
      signIn: async (email, password) => startSession(await api.auth.login(email.trim(), password)),
      signUp: async (displayName, email, password) =>
        startSession(await api.auth.register(displayName.trim(), email.trim(), password)),
      signOut: async () => {
        // Revoke the token on the server when possible, but never keep the user stuck signed in.
        await api.auth.logout().catch(() => undefined);
        clearLocalSession();
      },
      retry: () => {
        setState({ status: 'loading' });
        void loadStoredSession().then(applyStored);
      },
      refresh,
      selectHousehold: (householdId) => {
        setActiveHousehold(householdId);
        persist(HOUSEHOLD_KEY, householdId);
        setState((s) => (s.status === 'signedIn' ? { ...s, householdId } : s));
      },
      createHousehold: async (name) => {
        const household = await api.households.create(name.trim() || DEFAULT_HOUSEHOLD_NAME);
        activate(await loadAccount(currentUser), household.id);
      },
      joinHousehold: async (code) => {
        const household = await api.households.join(code);
        activate(await loadAccount(currentUser), household.id);
      },
    }),
    [startSession, clearLocalSession, applyStored, refresh, activate, currentUser],
  );

  const value = useMemo(() => ({ state, ...actions }), [state, actions]);
  return <SessionContext value={value}>{children}</SessionContext>;
}

export function useSession() {
  const value = use(SessionContext);
  if (!value) throw new Error('useSession must be used inside <SessionProvider>');
  return value;
}

/** For screens that only render while signed in with a household selected. */
export function useSignedInSession() {
  const session = useSession();
  if (session.state.status !== 'signedIn') throw new Error('useSignedInSession requires a signed-in session');
  const { state } = session;
  const membership = state.households.find((h) => h.household_id === state.householdId) ?? null;
  return { ...session, state, membership };
}
