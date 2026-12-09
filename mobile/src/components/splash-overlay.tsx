import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeOut } from 'react-native-reanimated';

import { BrandMark } from '@/components/brand-mark';
import { useTheme } from '@/hooks/use-theme';

const HOLD_MS = 350;

/**
 * Covers the first frame with the brand mark, hides the native splash and fades out,
 * so launching never flashes an empty screen.
 */
export function SplashOverlay() {
  const theme = useTheme();
  const [ready, setReady] = useState(false);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => setVisible(false), HOLD_MS);
    return () => clearTimeout(t);
  }, [ready]);

  if (!visible) return null;
  return (
    <Animated.View
      exiting={FadeOut.duration(220)}
      pointerEvents="none"
      style={[styles.overlay, { backgroundColor: theme.background }]}
      onLayout={() => {
        // hideAsync rejects when the splash is already gone (web, fast refresh); either way we are ready.
        SplashScreen.hideAsync()
          .catch(() => undefined)
          .finally(() => setReady(true));
      }}>
      <View>
        <BrandMark size={72} />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', zIndex: 1000 },
});
