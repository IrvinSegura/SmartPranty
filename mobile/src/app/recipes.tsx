import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/icon';
import { MealPlanView } from '@/components/meal-plan';
import { RecipeSheet } from '@/components/recipe-sheet';
import { ThemedText } from '@/components/themed-text';
import {
  Badge,
  Button,
  Card,
  Chip,
  ChipRow,
  EmptyState,
  ErrorBanner,
  ProgressBar,
  Screen,
  Segmented,
  SkeletonList,
  Snackbar,
  listStyles,
  useTransientMessage,
} from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useLayout } from '@/hooks/use-layout';
import { useTheme } from '@/hooks/use-theme';
import { api } from '@/lib/api';
import { addedToListMessage, capitalize, errorMessage, plural } from '@/lib/format';
import type { RecipeSuggestion } from '@/lib/types';

const TIME_FILTERS: (number | undefined)[] = [undefined, 20, 30];

type Mode = 'today' | 'week';

export default function RecipesScreen() {
  const [view, setView] = useState<Mode>('today');
  const toggle = (
    <View style={styles.toggle}>
      <Segmented<Mode>
        value={view}
        onChange={setView}
        options={[
          { value: 'today', label: 'Hoy', icon: 'recipe' },
          { value: 'week', label: 'Semana', icon: 'calendar' },
        ]}
      />
    </View>
  );
  if (view === 'week') {
    return (
      <Screen title="Menú de la semana" subtitle="Lo que está por caducar se cocina primero">
        {toggle}
        <MealPlanView />
      </Screen>
    );
  }
  return <TodaySuggestions toggle={toggle} />;
}

function TodaySuggestions({ toggle }: { toggle: ReactNode }) {
  const router = useRouter();
  const { columns } = useLayout();
  const [maxPrep, setMaxPrep] = useState<number | undefined>();
  const [items, setItems] = useState<RecipeSuggestion[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<Set<string>>(new Set());
  const [sending, setSending] = useState<string | null>(null);
  const [openRecipe, setOpenRecipe] = useState<string | null>(null);
  const [toast, showToast] = useTransientMessage();
  // Switching the time filter quickly starts several loads; only the newest one may update the screen.
  const latestLoad = useRef(0);

  const load = useCallback(
    async (manual = false) => {
      const requestId = ++latestLoad.current;
      if (manual) setRefreshing(true);
      setError(null);
      try {
        const suggestions = await api.recipes.suggestions(maxPrep);
        if (requestId === latestLoad.current) setItems(suggestions);
      } catch (e) {
        if (requestId === latestLoad.current) setError(errorMessage(e, 'No se pudieron cargar las recetas'));
      } finally {
        if (requestId === latestLoad.current) {
          setLoaded(true);
          setRefreshing(false);
        }
      }
    },
    [maxPrep],
  );

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const sendMissing = async (recipe: RecipeSuggestion) => {
    setSending(recipe.recipe_id);
    try {
      // What the server actually added: items already on the list or in the pantry are skipped.
      const added = await api.shopping.addMissingFromRecipe(recipe.recipe_id);
      setSent((s) => new Set(s).add(recipe.recipe_id));
      showToast(addedToListMessage(added.length));
    } catch (e) {
      setError(errorMessage(e, 'No se pudo agregar a la lista'));
    } finally {
      setSending(null);
    }
  };

  const rescueCount = items.filter((r) => r.rescues.length).length;

  return (
    <Screen
      title="¿Qué cocino hoy?"
      subtitle={rescueCount ? `${plural(rescueCount, 'receta')} aprovecha${rescueCount === 1 ? '' : 'n'} lo que está por caducar` : 'Ideas con lo que ya tienes en casa'}>
      {toggle}
      <ChipRow>
        {TIME_FILTERS.map((t) => (
          <Chip
            key={t ?? 'any'}
            label={t ? `Hasta ${t} min` : 'Cualquier tiempo'}
            icon={t ? 'timer' : 'recipe'}
            selected={maxPrep === t}
            onPress={() => setMaxPrep(t)}
          />
        ))}
      </ChipRow>
      <ErrorBanner error={error} onRetry={() => load(true)} onDismiss={() => setError(null)} />

      {!loaded ? (
        <SkeletonList rows={3} height={168} />
      ) : (
        <FlatList
          // numColumns cannot change on the fly: remount the list when the window crosses a breakpoint.
          key={columns}
          numColumns={columns}
          columnWrapperStyle={columns > 1 ? styles.columns : undefined}
          data={items}
          keyExtractor={(r) => r.recipe_id}
          contentContainerStyle={listStyles.content}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} />}
          ListEmptyComponent={
            error ? undefined : maxPrep ? (
              <EmptyState
                icon="timer"
                title={`Nada en menos de ${maxPrep} min`}
                description="Amplía el tiempo de preparación para ver más ideas."
                action={{ label: 'Ver todas', onPress: () => setMaxPrep(undefined) }}
              />
            ) : (
              <EmptyState
                icon="recipe"
                title="Aún no hay sugerencias"
                description="Agrega ingredientes a tu despensa y te diremos qué cocinar con ellos."
                action={{ label: 'Agregar productos', icon: 'plus', onPress: () => router.navigate('/capture') }}
              />
            )
          }
          renderItem={({ item, index }) => (
            <RecipeCard
              recipe={item}
              featured={index === 0 && item.rescues.length > 0}
              sent={sent.has(item.recipe_id)}
              sending={sending === item.recipe_id}
              onSendMissing={() => sendMissing(item)}
              onOpen={() => setOpenRecipe(item.recipe_id)}
            />
          )}
        />
      )}
      <Snackbar message={toast} actionLabel="Ver lista" onAction={() => router.navigate('/shopping')} />
      <RecipeSheet
        recipeId={openRecipe}
        missingAlreadyAdded={!!openRecipe && sent.has(openRecipe)}
        onClose={() => setOpenRecipe(null)}
        onMissingAdded={(id) => setSent((s) => new Set(s).add(id))}
      />
    </Screen>
  );
}

function RecipeCard({
  recipe,
  featured,
  sent,
  sending,
  onSendMissing,
  onOpen,
}: {
  recipe: RecipeSuggestion;
  featured: boolean;
  sent: boolean;
  sending: boolean;
  onSendMissing: () => void;
  onOpen: () => void;
}) {
  const theme = useTheme();
  const total = recipe.have.length + recipe.missing.length;
  const match = total ? recipe.have.length / total : 1;
  return (
    // Not a pressable card: it holds buttons, and a button inside a button is invalid on web.
    <Card style={[styles.card, styles.flex, featured && { borderColor: theme.primary, borderWidth: 1.5 }]}>
      {featured ? <Badge label="Mejor opción hoy" tone="primary" icon="sparkles" /> : null}
      <View style={styles.titleRow}>
        <ThemedText type="title" style={styles.flex}>
          {recipe.title}
        </ThemedText>
        <View style={styles.time}>
          <Icon name="timer" size={16} />
          <ThemedText type="captionStrong" themeColor="textSecondary">
            {recipe.prep_minutes} min
          </ThemedText>
        </View>
      </View>

      <View style={styles.match}>
        <View style={styles.matchLabel}>
          <ThemedText type="caption" themeColor="textSecondary">
            Ingredientes disponibles
          </ThemedText>
          <ThemedText type="captionStrong">
            {recipe.have.length} de {total}
          </ThemedText>
        </View>
        <ProgressBar value={match} tone={match === 1 ? 'success' : 'primary'} />
      </View>

      {recipe.rescues.length ? (
        <View style={styles.group}>
          <ThemedText type="overline" themeColor="warning">
            Rescata antes de que caduque
          </ThemedText>
          <View style={styles.tags}>
            {recipe.rescues.map((r) => (
              <Badge key={r} label={capitalize(r)} tone="warning" icon="leaf" />
            ))}
          </View>
        </View>
      ) : null}

      {recipe.missing.length ? (
        <View style={styles.group}>
          <ThemedText type="overline" themeColor="textSecondary">
            Te falta
          </ThemedText>
          <View style={styles.tags}>
            {recipe.missing.map((m) => (
              <Badge key={m} label={capitalize(m)} />
            ))}
          </View>
          {sent ? (
            <Badge label="En tu lista de compras" tone="success" icon="check" />
          ) : (
            <Button
              label="Agregar faltantes a la lista"
              icon="cartAdd"
              variant="secondary"
              size="sm"
              loading={sending}
              onPress={onSendMissing}
              style={styles.action}
            />
          )}
        </View>
      ) : (
        <Badge label="Tienes todo para prepararla" tone="success" icon="checkCircle" />
      )}
      <Button
        label="Ver receta"
        icon="recipe"
        variant="tonal"
        size="sm"
        accessibilityLabel={`Ver receta: ${recipe.title}`}
        onPress={onOpen}
        style={styles.open}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  toggle: { paddingHorizontal: Spacing.three, paddingBottom: Spacing.three, maxWidth: 360 },
  columns: { gap: Spacing.two },
  card: { gap: 14 },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.two },
  time: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 },
  match: { gap: 6 },
  matchLabel: { flexDirection: 'row', justifyContent: 'space-between' },
  group: { gap: Spacing.two },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  action: { alignSelf: 'flex-start', marginTop: Spacing.one },
  open: { alignSelf: 'flex-start', marginTop: 'auto' },
});
