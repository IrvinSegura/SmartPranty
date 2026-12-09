import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/icon';
import { ThemedText } from '@/components/themed-text';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Grid,
  IconTile,
  SkeletonList,
  Snackbar,
  listStyles,
  useTransientMessage,
} from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useLayout } from '@/hooks/use-layout';
import { useTheme } from '@/hooks/use-theme';
import { api } from '@/lib/api';
import { capitalize, errorMessage, formatPlanDay, plural } from '@/lib/format';
import type { MealPlan, MealPlanDay } from '@/lib/types';

const PLAN_DAYS = 7;

/** "Semana" in the Cocinar tab: a shared 7-day menu that cooks first what expires first. */
export function MealPlanView() {
  const router = useRouter();
  const { columns } = useLayout();
  const [plan, setPlan] = useState<MealPlan | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'create' | 'list' | 'delete' | string | null>(null);
  const [confirmRedo, setConfirmRedo] = useState(false);
  const [toast, showToast] = useTransientMessage();

  const load = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true);
    setError(null);
    try {
      setPlan((await api.mealPlan.get()) ?? null);
    } catch (e) {
      setError(errorMessage(e, 'No se pudo cargar el menú'));
    } finally {
      setLoaded(true);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const run = async (key: string, action: () => Promise<void>, failure: string) => {
    if (busy) return;
    setBusy(key);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(errorMessage(e, failure));
    } finally {
      setBusy(null);
    }
  };

  const create = () =>
    run(
      'create',
      async () => {
        setPlan(await api.mealPlan.create(PLAN_DAYS));
        setConfirmRedo(false);
      },
      'No se pudo armar el menú',
    );

  const swap = (day: MealPlanDay) =>
    run(day.day, async () => setPlan(await api.mealPlan.swap(day.day)), 'No se pudo cambiar la receta');

  const addMissing = () =>
    run(
      'list',
      async () => {
        const added = await api.mealPlan.addMissingToList();
        showToast(
          added.length
            ? `${plural(added.length, 'ingrediente')} en tu lista de compras`
            : 'Todo lo que falta ya estaba en tu lista',
        );
      },
      'No se pudo agregar a la lista',
    );

  const remove = () =>
    run(
      'delete',
      async () => {
        await api.mealPlan.remove();
        setPlan(null);
        setConfirmRedo(false);
      },
      'No se pudo borrar el menú',
    );

  if (!loaded) return <SkeletonList rows={4} height={120} />;

  const ahead = plan?.days.filter((d) => !d.past) ?? [];
  const rescuing = ahead.filter((d) => d.rescues.length).length;

  return (
    <View style={styles.flex}>
      <ErrorBanner error={error} onRetry={() => load(true)} onDismiss={() => setError(null)} />
      <ScrollView
        contentContainerStyle={listStyles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} />}>
        {!plan ? (
          error ? null : (
            <EmptyState
              icon="calendar"
              title="Arma el menú de la semana"
              description="Elegimos 7 recetas que usan primero lo que está por caducar y juntamos en una lista solo lo que te falta."
              action={{ label: busy === 'create' ? 'Armando…' : 'Armar menú', icon: 'sparkles', onPress: create }}
            />
          )
        ) : (
          <>
            <Card style={styles.summary}>
              <View style={listStyles.row}>
                <IconTile icon="calendar" tone="primary" />
                <View style={styles.flex}>
                  <ThemedText type="headline">
                    {rescuing
                      ? `${plural(rescuing, 'día')} aprovecha${rescuing === 1 ? '' : 'n'} lo que está por caducar`
                      : 'Tu menú de la semana'}
                  </ThemedText>
                  <ThemedText type="caption" themeColor="textSecondary">
                    Armado por {plan.created_by_name} ·{' '}
                    {plan.missing_count
                      ? `te ${plan.missing_count === 1 ? 'falta' : 'faltan'} ${plural(plan.missing_count, 'ingrediente')}`
                      : 'tienes todo lo necesario'}
                  </ThemedText>
                </View>
              </View>
              <View style={styles.actions}>
                {plan.missing_count ? (
                  <Button
                    label="Agregar faltantes a la lista"
                    icon="cartAdd"
                    onPress={addMissing}
                    loading={busy === 'list'}
                    style={styles.grow}
                  />
                ) : null}
                {confirmRedo ? (
                  <>
                    <Button label="Armar uno nuevo" variant="tonal" icon="refresh" onPress={create} loading={busy === 'create'} />
                    <Button label="Borrar" variant="danger" onPress={remove} loading={busy === 'delete'} />
                    <Button label="Cancelar" variant="ghost" onPress={() => setConfirmRedo(false)} />
                  </>
                ) : (
                  <Button label="Rehacer menú" variant="ghost" icon="refresh" onPress={() => setConfirmRedo(true)} />
                )}
              </View>
            </Card>

            <Grid
              items={plan.days}
              columns={columns}
              keyOf={(d) => d.day}
              renderItem={(day) => <DayCard day={day} swapping={busy === day.day} onSwap={() => swap(day)} />}
            />
          </>
        )}
      </ScrollView>
      <Snackbar message={toast} actionLabel="Ver lista" onAction={() => router.navigate('/shopping')} />
    </View>
  );
}

function DayCard({ day, swapping, onSwap }: { day: MealPlanDay; swapping: boolean; onSwap: () => void }) {
  const theme = useTheme();
  const today = formatPlanDay(day.day) === 'Hoy';
  return (
    <Card style={[styles.day, today && { borderColor: theme.primary, borderWidth: 1.5 }, day.past && styles.past]}>
      <View style={styles.dayHeader}>
        <ThemedText type="overline" themeColor={today ? 'primary' : 'textSecondary'}>
          {formatPlanDay(day.day)}
        </ThemedText>
        {day.recipe ? (
          <View style={styles.time}>
            <Icon name="timer" size={14} />
            <ThemedText type="caption" themeColor="textSecondary">
              {day.recipe.prep_minutes} min
            </ThemedText>
          </View>
        ) : null}
      </View>

      <ThemedText type="title" numberOfLines={2}>
        {day.recipe?.title ?? 'Sin receta para este día'}
      </ThemedText>

      {day.rescues.length ? (
        <View style={styles.tags}>
          {day.rescues.map((r) => (
            <Badge key={r} label={capitalize(r)} tone="warning" icon="leaf" />
          ))}
        </View>
      ) : null}
      {day.missing.length ? (
        <ThemedText type="caption" themeColor="textSecondary">
          Falta: {day.missing.map(capitalize).join(', ')}
        </ThemedText>
      ) : day.recipe && !day.past ? (
        <Badge label="Tienes todo" tone="success" icon="checkCircle" />
      ) : null}

      {!day.past ? (
        <Button
          label="Cambiar receta"
          icon="swap"
          variant="secondary"
          size="sm"
          onPress={onSwap}
          loading={swapping}
          style={styles.swap}
        />
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  grow: { flexGrow: 1 },
  summary: { gap: Spacing.three, marginBottom: Spacing.two },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  day: { gap: Spacing.two, flex: 1 },
  past: { opacity: 0.55 },
  dayHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  time: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  swap: { alignSelf: 'flex-start', marginTop: 'auto' },
});
