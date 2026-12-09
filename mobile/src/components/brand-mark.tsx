import { StyleSheet, View } from 'react-native';

import { Icon } from '@/components/icon';
import { useTheme } from '@/hooks/use-theme';

/** The Smart Pantry mark: the basket on the deep brand color. Used by the side rail and the sign-in screen. */
export function BrandMark({ size = 40, onBrand = false }: { size?: number; /** Drawn on the brand panel. */ onBrand?: boolean }) {
  const theme = useTheme();
  // On the deep brand panel the mark switches to the lighter primary green so it does not disappear.
  const fill = onBrand ? theme.primary : theme.brand;
  return (
    <View
      accessible={false}
      style={[styles.mark, { width: size, height: size, borderRadius: size * 0.28, backgroundColor: fill }]}>
      <Icon name="basket" size={Math.round(size * 0.56)} color={onBrand ? theme.onPrimary : theme.onBrand} />
      <View
        style={[
          styles.leaf,
          {
            width: size * 0.22,
            height: size * 0.22,
            borderRadius: size * 0.11,
            top: size * 0.14,
            right: size * 0.14,
            backgroundColor: onBrand ? theme.onBrand : theme.primary,
            borderColor: fill,
          },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  mark: { alignItems: 'center', justifyContent: 'center' },
  leaf: { position: 'absolute', borderWidth: 2 },
});
