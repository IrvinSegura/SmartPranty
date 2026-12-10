import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, RefreshControl, SectionList, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/icon';
import { OfflineBanner } from '@/components/offline-banner';
import { PantryItemSheet } from '@/components/pantry-item-sheet';
import { ThemedText } from '@/components/themed-text';
import {
  Badge,
  Card,
  Chip,
  ChipRow,
  EmptyState,
  ErrorBanner,
  IconButton,
  IconTile,
  Screen,
  SectionHeader,
  GridRow,
  SkeletonList,
  Snackbar,
  StatTile,
  listStyles,
} from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { chunk, useLayout } from '@/hooks/use-layout';
import { api } from '@/lib/api';
import {
  capitalize,
  errorMessage,
  formatMoney,
  formatQuantity,
  LOCATION_ICON,
  plural,
  URGENCY_TONE,
  urgencyLabel,
} from '@/lib/format';
import { applyPantryOps, countFromToday, enqueue, isOffline, pendingIds, readCached, saveCached, useOutbox } from '@/lib/offline';
import { useSignedInSession } from '@/lib/session';
import {
  LOCATION_LABELS,
  type PantryItem,
  type PantryItemUpdate,
  type PantryStats,
  type StorageLocation,
  type Urgency,
} from '@/lib/types';

type StatusFilter = 'expired' | 'soon' | 'ok';
type Pending = { item: PantryItem; kind: 'used' | 'discarded'; timer: ReturnType<typeof setTimeout> };

const LOCATIONS: StorageLocation[] = ['fridge', 'freezer', 'pantry'];
const UNDO_WINDOW_MS = 4500;

const statusOf = (u: Urgency): StatusFilter => (u === 'expired' ? 'expired' : u === 'ok' ? 'ok' : 'soon');
// Versioned: copies saved by older versions lack the expiry rules the offline changes need (shelf_life_days).
const PANTRY_CACHE = 'pantry.v2';

const byDaysLeft = (a: PantryItem, b: PantryItem) => a.days_left - b.days_left;

export default function PantryScreen() {
  const router = useRouter();
  const { columns } = useLayout();
  // The tabs only mount with a household selected (see _layout.tsx).
  const { state: sessionState, membership } = useSignedInSession();
  const householdId = sessionState.householdId as string;
  const outbox = useOutbox(householdId);
  const [loadedItems, setItems] = useState<PantryItem[]>([]);
  // Set while showing the copy saved on the phone because the server could not be reached.
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const [location, setLocation] = useState<StorageLocation | undefined>();
  const [status, setStatus] = useState<StatusFilter | undefined>();
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [snack, setSnack] = useState<{ message: string; id: string } | null>(null);
  const [stats, setStats] = useState<PantryStats | null>(null);
  // A copy taken when the sheet opens: a reload meanwhile does not reset what the user is typing.
  const [editingItem, setEditingItem] = useState<PantryItem | null>(null);
  const pending = useRef(new Map<string, Pending>());
  const snackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // The monthly card is a bonus: if it fails, the pantry still loads and the card just stays hidden.
  const loadStats = useCallback(() => {
    api.pantry.stats().then(setStats, () => undefined);
  }, []);

  const load = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true);
    setError(null);
    loadStats();
    try {
      // Load everything once and filter on the device: instant filter switches and accurate counts.
      const all = await api.pantry.list();
      void saveCached(householdId, PANTRY_CACHE, all);
      setItems(all.filter((i) => !pending.current.has(i.id)));
      setCachedAt(null);
    } catch (e) {
      const cached = isOffline(e) ? await readCached<PantryItem[]>(householdId, PANTRY_CACHE) : null;
      if (cached) {
        setItems(countFromToday(cached.data).filter((i) => !pending.current.has(i.id)));
        setCachedAt(cached.savedAt);
      } else {
        setError(errorMessage(e, 'No se pudo cargar la despensa'));
      }
    } finally {
      setLoaded(true);
      setRefreshing(false);
    }
  }, [householdId, loadStats]);

  const commit = useCallback(
    async (id: string) => {
      const entry = pending.current.get(id);
      if (!entry) return;
      clearTimeout(entry.timer);
      pending.current.delete(id);
      // Through the outbox: sent now if there is a connection, kept on the phone until there is one otherwise.
      await enqueue(householdId, { kind: 'pantry.consume', itemId: id, consume: entry.kind });
    },
    [householdId],
  );

  const commitAll = useCallback(() => {
    for (const id of [...pending.current.keys()]) void commit(id);
  }, [commit]);

  // The system may kill the app once it is in the background, and a change still waiting for its undo timer
  // would be lost: confirm it as soon as the user leaves the app. The undo offer goes with it.
  // 'inactive' counts too: closing the app from the iOS app switcher never reaches 'background'.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active' || !pending.current.size) return;
      commitAll();
      setSnack(null);
    });
    return () => subscription.remove();
  }, [commitAll]);

  // Queued changes reached the server: show the real pantry and this month's numbers.
  const syncedVersion = outbox.syncedVersion;
  const firstSync = useRef(syncedVersion);
  useEffect(() => {
    if (syncedVersion !== firstSync.current) load();
  }, [syncedVersion, load]);

  // What is loaded, with the changes still waiting to be sent: used or thrown away, and edits.
  const items = applyPantryOps(loadedItems, outbox.ops);
  const unsyncedIds = pendingIds(outbox.ops);

  useFocusEffect(
    useCallback(() => {
      load();
      // Leaving the tab confirms anything still inside its undo window.
      return commitAll;
    }, [load, commitAll]),
  );

  const consume = (item: PantryItem, kind: 'used' | 'discarded') => {
    setItems((current) => current.filter((i) => i.id !== item.id));
    const timer = setTimeout(() => commit(item.id), UNDO_WINDOW_MS);
    pending.current.set(item.id, { item, kind, timer });
    if (snackTimer.current) clearTimeout(snackTimer.current);
    setSnack({ id: item.id, message: `${capitalize(item.display_name)}: ${kind === 'used' ? 'marcado como usado' : 'desechado'}` });
    snackTimer.current = setTimeout(() => setSnack(null), UNDO_WINDOW_MS);
  };

  // Through the outbox like a consume: shown at once, sent now or once there is a connection.
  const updateItem = (item: PantryItem, changes: PantryItemUpdate) => {
    setEditingItem(null);
    void enqueue(householdId, { kind: 'pantry.update', itemId: item.id, changes });
  };

  const undo = () => {
    if (!snack) return;
    const entry = pending.current.get(snack.id);
    if (entry) {
      clearTimeout(entry.timer);
      pending.current.delete(snack.id);
      setItems((current) => [...current, entry.item].sort(byDaysLeft));
    }
    setSnack(null);
  };

  const counts = { expired: 0, soon: 0, ok: 0 };
  for (const i of items) counts[statusOf(i.urgency)]++;
  const byLocation = (loc?: StorageLocation) => items.filter((i) => !loc || i.location === loc).length;

  const visible = items.filter((i) => (!location || i.location === location) && (!status || statusOf(i.urgency) === status));
  const attention = visible.filter((i) => i.urgency !== 'ok');
  const fine = visible.filter((i) => i.urgency === 'ok');
  // Each list row holds `columns` cards: one on a phone, two or three in a laptop window.
  const sections = [
    { key: 'attention', title: 'Requiere atención', count: attention.length, data: chunk(attention, columns) },
    { key: 'ok', title: 'En buen estado', count: fine.length, data: chunk(fine, columns) },
  ].filter((s) => s.count);

  const needsAttention = counts.expired + counts.soon;
  const subtitle = !loaded
    ? 'Cargando tu inventario…'
    : items.length
      ? `${plural(items.length, 'producto')} · ${needsAttention ? `${needsAttention} requieren atención` : 'todo al corriente'}`
      : 'Tu inventario en un vistazo';

  const toggleStatus = (s: StatusFilter) => setStatus((current) => (current === s ? undefined : s));
  const clearFilters = () => {
    setLocation(undefined);
    setStatus(undefined);
  };

  const showMonth = !!stats && stats.used_count + stats.discarded_count > 0;
  const header = items.length || showMonth ? (
    <View style={styles.headerBlock}>
      {showMonth ? <MonthCard stats={stats} /> : null}
      {items.length ? (
        <View style={styles.stats}>
          <StatTile
            label="Caducados"
            value={counts.expired}
            tone="danger"
            icon="expired"
            selected={status === 'expired'}
            onPress={() => toggleStatus('expired')}
          />
          <StatTile
            label="Por caducar"
            value={counts.soon}
            tone="warning"
            icon="clock"
            selected={status === 'soon'}
            onPress={() => toggleStatus('soon')}
          />
          <StatTile
            label="Frescos"
            value={counts.ok}
            tone="success"
            icon="checkCircle"
            selected={status === 'ok'}
            onPress={() => toggleStatus('ok')}
          />
        </View>
      ) : null}
    </View>
  ) : undefined;

  return (
    <Screen
      eyebrow={membership?.household_name}
      title="Despensa"
      subtitle={subtitle}
      action={<IconButton icon="plus" tone="primary" filled size={44} accessibilityLabel="Agregar productos" onPress={() => router.navigate('/capture')} />}>
      <ErrorBanner error={error} onRetry={() => load(true)} onDismiss={() => setError(null)} />
      <OfflineBanner householdId={householdId} cachedAt={cachedAt} />

      {items.length ? (
        <ChipRow>
          <Chip label="Todo" icon="all" count={byLocation()} selected={!location} onPress={() => setLocation(undefined)} />
          {LOCATIONS.map((loc) => (
            <Chip
              key={loc}
              label={LOCATION_LABELS[loc]}
              icon={LOCATION_ICON[loc]}
              count={byLocation(loc)}
              selected={location === loc}
              onPress={() => setLocation(loc)}
            />
          ))}
        </ChipRow>
      ) : null}

      {!loaded ? (
        <SkeletonList rows={5} height={72} />
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(row) => row.map((i) => i.id).join('|')}
          contentContainerStyle={listStyles.content}
          stickySectionHeadersEnabled={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} />}
          ListHeaderComponent={header}
          renderSectionHeader={({ section }) => <SectionHeader title={section.title} count={section.count} />}
          ListEmptyComponent={
            items.length ? (
              <EmptyState
                icon="doneAll"
                title="Nada con estos filtros"
                description="Prueba con otra ubicación o estado."
                action={{ label: 'Quitar filtros', onPress: clearFilters, icon: 'close' }}
              />
            ) : error ? undefined : (
              <EmptyState
                icon="basket"
                title="Tu despensa está vacía"
                description="Agrega tu compra con una foto del ticket o dictándola y te avisaremos antes de que algo caduque."
                action={{ label: 'Agregar productos', onPress: () => router.navigate('/capture'), icon: 'plus' }}
              />
            )
          }
          renderItem={({ item: row }) => (
            <GridRow columns={columns}>
              {row.map((item) => (
                <View key={item.id} style={styles.cell}>
                  <PantryRow item={item} unsynced={unsyncedIds.has(item.id)} onEdit={setEditingItem} onConsume={consume} />
                </View>
              ))}
            </GridRow>
          )}
        />
      )}

      <Snackbar message={snack?.message ?? null} actionLabel="Deshacer" onAction={undo} />
      <PantryItemSheet item={editingItem} onClose={() => setEditingItem(null)} onSave={updateItem} />
    </Screen>
  );
}

/** "Este mes rescataste $X": food used close to its date, and what went to the trash. Values are estimates. */
function MonthCard({ stats }: { stats: PantryStats }) {
  const rescued = Number(stats.rescued_value);
  const wasted = Number(stats.discarded_value);
  const onlyWaste = stats.used_count === 0;
  const title = onlyWaste
    ? `Este mes se desperdiciaron ${wasted >= 1 ? formatMoney(wasted) : plural(stats.discarded_count, 'producto')}`
    : rescued >= 1
      ? `Este mes rescataste ${formatMoney(rescued)}`
      : stats.rescued_count
        ? `Este mes rescataste ${plural(stats.rescued_count, 'producto')}`
        : `Este mes usaste ${plural(stats.used_count, 'producto')}`;
  const details = onlyWaste
    ? ['En Cocinar verás recetas con lo que está por caducar.']
    : [
        stats.rescued_count
          ? `${plural(stats.rescued_count, 'producto')} ${stats.rescued_count === 1 ? 'usado' : 'usados'} antes de caducar`
          : 'Nada estaba por caducar',
        stats.discarded_count
          ? wasted >= 1
            ? `se tiraron ${formatMoney(wasted)}`
            : `${plural(stats.discarded_count, 'producto')} a la basura`
          : 'nada a la basura',
      ];
  return (
    <Card style={styles.month}>
      <IconTile icon={onlyWaste ? 'trash' : 'leaf'} tone={onlyWaste ? 'warning' : 'success'} size={44} />
      <View style={styles.rowBody}>
        <ThemedText type="headline">{title}</ThemedText>
        <ThemedText type="caption" themeColor="textSecondary">
          {details.join(' · ')}
        </ThemedText>
        {rescued >= 1 || wasted >= 1 ? (
          <ThemedText type="caption" themeColor="textTertiary">
            Estimado con precios de referencia.
          </ThemedText>
        ) : null}
      </View>
    </Card>
  );
}

function PantryRow({
  item,
  unsynced,
  onEdit,
  onConsume,
}: {
  item: PantryItem;
  unsynced: boolean;
  onEdit: (item: PantryItem) => void;
  onConsume: (item: PantryItem, kind: 'used' | 'discarded') => void;
}) {
  const theme = useTheme();
  const tone = URGENCY_TONE[item.urgency];
  const expiry = urgencyLabel(item.urgency, item.days_left);
  const amount = formatQuantity(item.quantity, item.unit);
  return (
    <Card style={styles.row}>
      {/* The name opens the editor; the buttons stay siblings (a button inside a button is invalid on the web). */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${capitalize(item.display_name)}, ${expiry}, ${amount}${unsynced ? ', sin sincronizar' : ''}`}
        accessibilityHint="Abre la edición del producto"
        onPress={() => onEdit(item)}
        style={({ pressed }) => [styles.rowMain, pressed && styles.pressed]}>
        <IconTile icon={LOCATION_ICON[item.location]} tone={item.urgency === 'ok' ? 'neutral' : tone} />
        <View style={styles.rowBody}>
          <ThemedText type="bodyStrong" numberOfLines={1}>
            {capitalize(item.display_name)}
          </ThemedText>
          <View style={styles.rowMeta}>
            <Badge label={expiry} tone={tone} />
            <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1} style={styles.flexShrink}>
              {amount} · {LOCATION_LABELS[item.location]}
            </ThemedText>
            {unsynced ? <Icon name="offline" size={13} color={theme.textTertiary} /> : null}
          </View>
        </View>
      </Pressable>
      <IconButton
        icon="check"
        tone="success"
        filled
        accessibilityLabel={`Marcar ${item.display_name} como usado`}
        onPress={() => onConsume(item, 'used')}
      />
      <IconButton icon="trash" accessibilityLabel={`Desechar ${item.display_name}`} onPress={() => onConsume(item, 'discarded')} />
    </Card>
  );
}

const styles = StyleSheet.create({
  headerBlock: { gap: Spacing.two },
  stats: { flexDirection: 'row', gap: Spacing.two, marginBottom: Spacing.one },
  month: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two + 4, paddingVertical: 12, paddingHorizontal: 14 },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.two + 4, minWidth: 0 },
  pressed: { opacity: 0.6 },
  rowBody: { flex: 1, gap: 4 },
  rowMeta: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  flexShrink: { flexShrink: 1 },
  cell: { flex: 1, minWidth: 0 },
});
