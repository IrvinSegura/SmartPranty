import { addNetworkStateListener } from 'expo-network';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { flush, useOutboxState } from '@/lib/offline';

const RETRY_MS = 30_000;

/**
 * Renders nothing. Sends the changes made without a connection: when the app opens or comes back to the
 * foreground, when the phone reconnects, and every 30 seconds while something is still waiting.
 */
export function OfflineSync() {
  const waiting = useOutboxState().ops.length > 0;

  useEffect(() => {
    void flush();
    const app = AppState.addEventListener('change', (status) => status === 'active' && void flush());
    const network = addNetworkStateListener(({ isConnected, isInternetReachable }) => {
      if (isConnected && isInternetReachable !== false) void flush();
    });
    return () => {
      app.remove();
      network.remove();
    };
  }, []);

  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void flush(), RETRY_MS);
    return () => clearInterval(timer);
  }, [waiting]);

  return null;
}
