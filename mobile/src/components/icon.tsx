import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import type { StyleProp, ViewStyle } from 'react-native';

import { useTheme } from '@/hooks/use-theme';

// One semantic name per concept; each maps to an SF Symbol (iOS) and a Material Symbol (Android, web).
const ICONS = {
  fridge: { ios: 'refrigerator', md: 'kitchen' },
  freezer: { ios: 'snowflake', md: 'ac_unit' },
  pantry: { ios: 'cabinet', md: 'inventory_2' },
  all: { ios: 'square.grid.2x2', md: 'storefront' },
  camera: { ios: 'camera', md: 'photo_camera' },
  receipt: { ios: 'doc.text.viewfinder', md: 'receipt_long' },
  barcode: { ios: 'barcode.viewfinder', md: 'barcode_scanner' },
  mic: { ios: 'mic', md: 'mic' },
  stop: { ios: 'stop.fill', md: 'stop' },
  edit: { ios: 'square.and.pencil', md: 'edit_note' },
  sparkles: { ios: 'sparkles', md: 'auto_awesome' },
  trash: { ios: 'trash', md: 'delete' },
  check: { ios: 'checkmark', md: 'check' },
  checkCircle: { ios: 'checkmark.circle.fill', md: 'check_circle' },
  circle: { ios: 'circle', md: 'radio_button_unchecked' },
  close: { ios: 'xmark', md: 'close' },
  clock: { ios: 'clock', md: 'schedule' },
  timer: { ios: 'timer', md: 'timer' },
  warning: { ios: 'exclamationmark.triangle.fill', md: 'warning' },
  error: { ios: 'exclamationmark.octagon.fill', md: 'error' },
  leaf: { ios: 'leaf', md: 'eco' },
  plus: { ios: 'plus', md: 'add' },
  minus: { ios: 'minus', md: 'remove' },
  refresh: { ios: 'arrow.clockwise', md: 'refresh' },
  offline: { ios: 'wifi.slash', md: 'cloud_off' },
  chevronRight: { ios: 'chevron.right', md: 'chevron_right' },
  basket: { ios: 'basket', md: 'shopping_basket' },
  cart: { ios: 'cart', md: 'shopping_cart' },
  cartAdd: { ios: 'cart.badge.plus', md: 'add_shopping_cart' },
  calendar: { ios: 'calendar', md: 'calendar_today' },
  expired: { ios: 'calendar.badge.exclamationmark', md: 'event_busy' },
  doneAll: { ios: 'checkmark.circle', md: 'task_alt' },
  info: { ios: 'info.circle', md: 'info' },
  recipe: { ios: 'fork.knife', md: 'restaurant' },
  home: { ios: 'house', md: 'home' },
  people: { ios: 'person.2', md: 'group' },
  person: { ios: 'person.crop.circle', md: 'account_circle' },
  star: { ios: 'star.fill', md: 'star' },
  mail: { ios: 'envelope', md: 'mail' },
  lock: { ios: 'lock', md: 'lock' },
  eye: { ios: 'eye', md: 'visibility' },
  eyeOff: { ios: 'eye.slash', md: 'visibility_off' },
  key: { ios: 'key', md: 'key' },
  share: { ios: 'square.and.arrow.up', md: 'share' },
  logout: { ios: 'rectangle.portrait.and.arrow.right', md: 'logout' },
  swap: { ios: 'arrow.left.arrow.right', md: 'swap_horiz' },
} as const satisfies Record<string, { ios: SFSymbol; md: AndroidSymbol }>;

export type IconName = keyof typeof ICONS;

type IconProps = {
  name: IconName;
  size?: number;
  color?: string;
  style?: StyleProp<ViewStyle>;
};

export function Icon({ name, size = 20, color, style }: IconProps) {
  const theme = useTheme();
  const { ios, md } = ICONS[name];
  return (
    <SymbolView
      name={{ ios, android: md, web: md }}
      size={size}
      tintColor={color ?? theme.textSecondary}
      style={style}
      accessible={false}
    />
  );
}
