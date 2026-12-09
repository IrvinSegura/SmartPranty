import { useFocusEffect } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, RefreshControl, SectionList, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/icon';
import { OfflineBanner } from '@/components/offline-banner';
import { ThemedText } from '@/components/themed-text';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  ErrorBanner,
  IconButton,
  ProgressBar,
  Screen,
  GridRow,
  SectionHeader,
  SkeletonList,
  Snackbar,
  TextField,
  listStyles,
  useTransientMessage,
} from '@/components/ui';
import { Radius, Spacing, type Tone } from '@/constants/theme';
import { chunk, useLayout } from '@/hooks/use-layout';
import { useTheme } from '@/hooks/use-theme';
import { api } from '@/lib/api';
import { capitalize, errorMessage, formatQuantity, plural } from '@/lib/format';
import {
  applyShoppingOps,
  enqueue,
  flush,
  isOffline,
  isPending,
  pendingIds,
  readCached,
  saveCached,
  useOutbox,
} from '@/lib/offline';
import { useSignedInSession } from '@/lib/session';
import type { ShoppingItem, ShoppingOrigin } from '@/lib/types';

const ORIGIN: Record<ShoppingOrigin, { label: string; tone: Tone }> = {
  recipe: { label: 'Receta', tone: 'primary' },
  staple: { label: 'Básico', tone: 'warning' },
  manual: { label: 'Manual', tone: 'neutral' },
  plan: { label: 'Menú', tone: 'info' },
};

export default function ShoppingScreen() {
  const { columns } = useLayout();
  // The tabs only mount with a household selected (see _layout.tsx).
  const { state: sessionState, membership } = useSignedInSession();
  const householdId = sessionState.householdId as string;
  const outbox = useOutbox(householdId);
  const [loadedItems, setItems] = useState<ShoppingItem[]>([]);
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const [newItem, setNewItem] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [checkingOut, setCheckingOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, showToast] = useTransientMessage();

  const load = useCallback(
    async (manual = false) => {
      if (manual) setRefreshing(true);
      setError(null);
      try {
        const list = await api.shopping.list();
        void saveCached(householdId, 'shopping', list);
        setItems(list);
        setCachedAt(null);
      } catch (e) {
        // In the store with no signal: show the list as it was last seen, and keep editing it.
        const cached = isOffline(e) ? await readCached<ShoppingItem[]>(householdId, 'shopping') : null;
        if (cached) {
          setItems(cached.data);
          setCachedAt(cached.savedAt);
        } else {
          setError(errorMessage(e, 'No se pudo cargar la lista'));
        }
      } finally {
        setLoaded(true);
        setRefreshing(false);
      }
    },
    [householdId],
  );

  // Queued changes reached the server: show the list as everyone else sees it now.
  const syncedVersion = outbox.syncedVersion;
  const firstSync = useRef(syncedVersion);
  useEffect(() => {
    if (syncedVersion !== firstSync.current) load();
  }, [syncedVersion, load]);

  // What is loaded plus the changes made on this phone that the server has not confirmed yet.
  const items = applyShoppingOps(loadedItems, outbox.ops);
  const unsynced = pendingIds(outbox.ops);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  // Adds, checks and checkout go through the outbox, so they work the same with or without a connection.
  const add = () => {
    const name = newItem.trim();
    if (!name) return;
    setNewItem('');
    const item: ShoppingItem = {
      id: randomUUID(), // chosen here so a retry after a lost answer cannot add it twice
      catalog_item_id: null,
      display_name: name,
      quantity: '1',
      unit: 'pieza',
      origin: 'manual',
      recipe_id: null,
      checked: false,
    };
    void enqueue(householdId, { kind: 'shopping.add', item });
  };

  const toggle = (item: ShoppingItem) => {
    void enqueue(householdId, { kind: 'shopping.check', itemId: item.id, checked: !item.checked });
  };

  const checkout = async () => {
    const count = items.filter((i) => i.checked).length;
    setCheckingOut(true);
    try {
      const opId = await enqueue(householdId, { kind: 'shopping.checkout' });
      await flush();
      showToast(
        isPending(opId)
          ? `${plural(count, 'producto')} ${count === 1 ? 'pasará' : 'pasarán'} a tu despensa al recuperar la conexión`
          : `${plural(count, 'producto')} ${count === 1 ? 'pasó' : 'pasaron'} a tu despensa`,
      );
    } finally {
      setCheckingOut(false);
    }
  };

  const pendingItems = items.filter((i) => !i.checked);
  const inCart = items.filter((i) => i.checked);
  const sections = [
    { key: 'pending', title: 'Por comprar', count: pendingItems.length, data: chunk(pendingItems, columns) },
    { key: 'cart', title: 'En el carrito', count: inCart.length, data: chunk(inCart, columns) },
  ].filter((s) => s.count);

  const header = (
    <View style={styles.headerBlock}>
      {items.length ? (
        <Card style={styles.summary}>
          <View style={styles.summaryRow}>
            <View style={styles.flex}>
              <ThemedText type="headline">
                {inCart.length} de {items.length} en el carrito
              </ThemedText>
              <ThemedText type="caption" themeColor="textSecondary">
                {inCart.length ? 'Al terminar, pásalos a tu despensa.' : 'Marca los artículos conforme los tomes.'}
              </ThemedText>
            </View>
          </View>
          <ProgressBar value={items.length ? inCart.length / items.length : 0} />
          {inCart.length ? (
            <Button
              label={`Pasar ${plural(inCart.length, 'artículo')} a la despensa`}
              icon="pantry"
              onPress={checkout}
              loading={checkingOut}
            />
          ) : null}
        </Card>
      ) : null}
    </View>
  );

  return (
    <Screen
      eyebrow={membership?.household_name}
      title="Compras"
      subtitle={items.length ? `${plural(pendingItems.length, 'pendiente')} por comprar` : 'Tu lista del súper'}>
      <View style={styles.addRow}>
        <TextField
          value={newItem}
          onChangeText={setNewItem}
          onSubmitEditing={add}
          icon="cartAdd"
          placeholder="Agregar artículo, ej. tortillas"
          accessibilityLabel="Nuevo artículo"
          returnKeyType="done"
          submitBehavior="submit"
          style={styles.flex}
          trailing={
            <IconButton
              icon="plus"
              tone="primary"
              filled
              size={32}
              disabled={!newItem.trim()}
              accessibilityLabel="Agregar a la lista"
              onPress={add}
            />
          }
        />
      </View>
      <ErrorBanner error={error} onRetry={() => load(true)} onDismiss={() => setError(null)} />
      <OfflineBanner householdId={householdId} cachedAt={cachedAt} />

      {!loaded ? (
        <SkeletonList rows={5} height={60} />
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(row) => row.map((i) => i.id).join('|')}
          contentContainerStyle={listStyles.content}
          stickySectionHeadersEnabled={false}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} />}
          ListHeaderComponent={header}
          renderSectionHeader={({ section }) => <SectionHeader title={section.title} count={section.count} />}
          ListEmptyComponent={
            error ? undefined : (
              <EmptyState
                icon="cart"
                title="Tu lista está vacía"
                description="Agrega artículos arriba o manda los faltantes de una receta desde Cocinar."
              />
            )
          }
          renderItem={({ item: row }) => (
            <GridRow columns={columns}>
              {row.map((item) => (
                <View key={item.id} style={styles.flex}>
                  <ShoppingRow item={item} unsynced={unsynced.has(item.id)} onToggle={() => toggle(item)} />
                </View>
              ))}
            </GridRow>
          )}
        />
      )}
      <Snackbar message={toast} />
    </Screen>
  );
}

function ShoppingRow({ item, unsynced, onToggle }: { item: ShoppingItem; unsynced: boolean; onToggle: () => void }) {
  const theme = useTheme();
  const origin = ORIGIN[item.origin];
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: item.checked }}
      accessibilityLabel={`${item.display_name}, ${formatQuantity(item.quantity, item.unit)}`}
      onPress={onToggle}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? theme.surfacePressed : theme.surface, borderColor: theme.border },
      ]}>
      <Checkbox checked={item.checked} />
      <View style={styles.flex}>
        <ThemedText
          type="bodyStrong"
          themeColor={item.checked ? 'textTertiary' : 'text'}
          style={item.checked && styles.done}
          numberOfLines={1}>
          {capitalize(item.display_name)}
        </ThemedText>
        <View style={styles.meta}>
          <ThemedText type="caption" themeColor="textSecondary">
            {formatQuantity(item.quantity, item.unit)}
          </ThemedText>
          {unsynced ? (
            <View style={styles.meta} accessibilityLabel="Sin sincronizar">
              <Icon name="offline" size={13} color={theme.textTertiary} />
              <ThemedText type="caption" themeColor="textTertiary">
                Sin sincronizar
              </ThemedText>
            </View>
          ) : null}
        </View>
      </View>
      <Badge label={origin.label} tone={item.checked ? 'neutral' : origin.tone} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  addRow: { paddingHorizontal: Spacing.three, paddingBottom: Spacing.three },
  headerBlock: { gap: Spacing.two },
  summary: { gap: Spacing.three },
  summaryRow: { flexDirection: 'row', alignItems: 'center' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: Radius.lg,
    borderWidth: StyleSheet.hairlineWidth * 2,
  },
  done: { textDecorationLine: 'line-through' },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
});
