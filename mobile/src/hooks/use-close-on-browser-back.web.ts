import { useEffect, useEffectEvent } from 'react';

// Tested against expo-router 58.0.32 (global-state/browserHistory.js): an entry with the router's own id and
// the same URL restores the screen already shown, so the extra entry never moves the app.
const HISTORY_KEY = 'smartPantrySheet';
let sheetMarkerCounter = 0;
const openSheets = new Set<number>();

// Forward after closing a sheet with Back lands on its old entry: skip it, or the next Back seems to do nothing.
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    const marker = window.history.state?.[HISTORY_KEY];
    if (typeof marker === 'number' && !openSheets.has(marker)) window.history.back();
  });
}

/** While a sheet is open it has its own history entry, so Back closes the sheet instead of leaving the app. */
export function useCloseOnBrowserBack(visible: boolean, onClose: () => void): void {
  const close = useEffectEvent(onClose);
  useEffect(() => {
    if (!visible) return;
    const marker = ++sheetMarkerCounter;
    let added = false;
    let leftByBack = false;
    const onPopState = () => {
      if (window.history.state?.[HISTORY_KEY] === marker) return;
      leftByBack = true;
      close();
    };
    // Next tick: React runs effects twice in development, and the first run's back() would close the second.
    const timer = setTimeout(() => {
      openSheets.add(marker);
      window.history.pushState({ ...window.history.state, [HISTORY_KEY]: marker }, '');
      added = true;
      window.addEventListener('popstate', onPopState);
    }, 0);
    return () => {
      clearTimeout(timer);
      openSheets.delete(marker);
      window.removeEventListener('popstate', onPopState);
      // Closed from the page (X, backdrop, save): take its entry back too.
      if (added && !leftByBack && window.history.state?.[HISTORY_KEY] === marker) window.history.back();
    };
  }, [visible]);
}
