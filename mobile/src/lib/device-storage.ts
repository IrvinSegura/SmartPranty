import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * Small key-value store for the session: Keychain/Keystore on phones (expo-secure-store),
 * localStorage on web, where SecureStore is not available.
 */
const isWeb = Platform.OS === 'web';

// SecureStore keys may only contain letters, digits, ".", "-" and "_".
// Shared here because background tasks read the session too, outside of React.
export const TOKEN_KEY = 'smart-pantry.session-token';
export const HOUSEHOLD_KEY = 'smart-pantry.household-id';

export async function readStored(key: string): Promise<string | null> {
  if (isWeb) return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
  return SecureStore.getItemAsync(key);
}

export async function writeStored(key: string, value: string | null): Promise<void> {
  if (isWeb) {
    if (typeof localStorage === 'undefined') return;
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    return;
  }
  if (value === null) await SecureStore.deleteItemAsync(key);
  else await SecureStore.setItemAsync(key, value);
}
