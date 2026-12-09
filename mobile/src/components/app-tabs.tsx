import { NativeTabs } from 'expo-router/native-tabs';

import { useTheme } from '@/hooks/use-theme';
import { useUnreadActivity } from '@/lib/activity';

export default function AppTabs() {
  const theme = useTheme();
  const unread = useUnreadActivity();

  return (
    <NativeTabs
      backgroundColor={theme.surface}
      tintColor={theme.primary}
      indicatorColor={theme.primarySoft}
      rippleColor={theme.primarySoft}
      iconColor={{ default: theme.textTertiary, selected: theme.primary }}
      labelStyle={{
        default: { color: theme.textSecondary, fontSize: 12, fontWeight: '500' },
        selected: { color: theme.text, fontSize: 12, fontWeight: '700' },
      }}>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Label>Despensa</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'refrigerator', selected: 'refrigerator.fill' }} md="kitchen" />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="capture">
        <NativeTabs.Trigger.Label>Agregar</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'plus.circle', selected: 'plus.circle.fill' }} md="add_circle" />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="recipes">
        <NativeTabs.Trigger.Label>Cocinar</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="fork.knife" md="restaurant" />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="shopping">
        <NativeTabs.Trigger.Label>Compras</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'cart', selected: 'cart.fill' }} md="shopping_cart" />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="household">
        <NativeTabs.Trigger.Label>Hogar</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'person.2', selected: 'person.2.fill' }} md="group" />
        {/* What the rest of the household did since this user last opened the tab. */}
        <NativeTabs.Trigger.Badge hidden={unread === 0}>{unread > 9 ? '9+' : String(unread)}</NativeTabs.Trigger.Badge>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
