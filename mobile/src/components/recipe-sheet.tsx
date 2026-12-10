import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { ThemedText } from '@/components/themed-text';
import { Sheet, SheetLayout, useRetained } from '@/components/sheet';
import { Badge, Button, ErrorBanner, ProgressBar, SkeletonList } from '@/components/ui';
import { Radius, Spacing, toneColors, type Tone } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api } from '@/lib/api';
import { addedToListMessage, capitalize, errorMessage, formatQuantity, plural } from '@/lib/format';
import type { IngredientStatus, RecipeDetail } from '@/lib/types';

const STATUS: Record<IngredientStatus, { label: string; icon: IconName; tone: Tone }> = {
  rescue: { label: 'Por caducar', icon: 'leaf', tone: 'warning' },
  have: { label: 'En tu despensa', icon: 'checkCircle', tone: 'success' },
  staple: { label: 'Siempre en casa', icon: 'home', tone: 'neutral' },
  missing: { label: 'Te falta', icon: 'cart', tone: 'danger' },
};

/** The whole recipe: ingredients against today's pantry, and the steps. */
export function RecipeSheet({
  recipeId,
  missingAlreadyAdded = false,
  onClose,
  onMissingAdded,
}: {
  /** null closes the sheet. */
  recipeId: string | null;
  /** The card already sent this recipe's missing ingredients: show that instead of offering it again. */
  missingAlreadyAdded?: boolean;
  onClose: () => void;
  /** After "Agregar faltantes" succeeds, with the recipe's id: for the caller to mark its card. */
  onMissingAdded?: (recipeId: string) => void;
}) {
  const shown = useRetained(recipeId);
  return (
    <Sheet visible={!!recipeId} onClose={onClose} closeLabel="Cerrar receta">
      {shown ? (
        // Keyed so another recipe starts from a clean state instead of flashing the previous one.
        <RecipeContent
          key={shown}
          recipeId={shown}
          missingAlreadyAdded={missingAlreadyAdded}
          onMissingAdded={onMissingAdded}
        />
      ) : null}
    </Sheet>
  );
}

function RecipeContent({
  recipeId,
  missingAlreadyAdded,
  onMissingAdded,
}: {
  recipeId: string;
  missingAlreadyAdded: boolean;
  onMissingAdded?: (recipeId: string) => void;
}) {
  const theme = useTheme();
  const [recipe, setRecipe] = useState<RecipeDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<string | null>(missingAlreadyAdded ? 'En tu lista de compras' : null);

  useEffect(() => {
    let current = true;
    api.recipes.get(recipeId).then(
      (loaded) => current && setRecipe(loaded),
      (e) => current && setError(errorMessage(e, 'No se pudo cargar la receta')),
    );
    // A slow answer for a recipe the user already closed must not land on the next one.
    return () => {
      current = false;
    };
  }, [recipeId, attempt]);

  const retry = () => {
    setError(null);
    setAttempt((n) => n + 1);
  };

  const addMissing = async () => {
    setAdding(true);
    setError(null);
    try {
      // What the server actually added: items already on the list or in the pantry are skipped.
      const items = await api.shopping.addMissingFromRecipe(recipeId);
      setAdded(addedToListMessage(items.length));
      onMissingAdded?.(recipeId);
    } catch (e) {
      setError(errorMessage(e, 'No se pudo agregar a la lista'));
    } finally {
      setAdding(false);
    }
  };

  const required = recipe?.ingredients.filter((i) => !i.optional) ?? [];
  const missing = required.filter((i) => i.status === 'missing');
  const haveShare = required.length ? (required.length - missing.length) / required.length : 1;

  return (
    <SheetLayout title={recipe?.title ?? 'Receta'}>
      {/* Before the recipe loads, the banner is the only way to retry: it cannot be dismissed. */}
      <ErrorBanner
        error={error}
        onRetry={recipe ? undefined : retry}
        onDismiss={recipe ? () => setError(null) : undefined}
      />

      {!recipe ? (
        error ? null : <SkeletonList rows={4} height={64} />
      ) : (
        <>
          <View style={styles.meta}>
            <Badge label={`${recipe.prep_minutes} min`} icon="timer" />
            <Badge label={plural(recipe.servings, 'porción', 'porciones')} icon="people" />
            {recipe.tags.map((tag) => (
              <Badge key={tag} label={capitalize(tag)} tone="primary" />
            ))}
          </View>

          <View style={styles.section}>
            <View style={styles.sectionTitle}>
              <ThemedText type="headline">Ingredientes</ThemedText>
              <ThemedText type="captionStrong" themeColor="textSecondary">
                Tienes {required.length - missing.length} de {required.length}
              </ThemedText>
            </View>
            <ProgressBar value={haveShare} tone={missing.length ? 'primary' : 'success'} />
            <View style={[styles.list, { borderColor: theme.border, backgroundColor: theme.surface }]}>
              {recipe.ingredients.map((ingredient, index) => (
                // Nothing stops a recipe from listing an ingredient twice, so the id alone may repeat.
                <IngredientRow key={`${ingredient.catalog_item_id}-${index}`} ingredient={ingredient} first={index === 0} />
              ))}
            </View>
            {missing.length ? (
              added ? (
                <Badge label={added} tone="success" icon="check" />
              ) : (
                <Button
                  label={`Agregar ${missing.length === 1 ? 'el faltante' : `los ${missing.length} faltantes`} a la lista`}
                  icon="cartAdd"
                  variant="secondary"
                  loading={adding}
                  onPress={addMissing}
                  style={styles.action}
                />
              )
            ) : (
              <Badge label="Tienes todo para prepararla" tone="success" icon="checkCircle" />
            )}
          </View>

          <View style={styles.section}>
            <ThemedText type="headline">Preparación</ThemedText>
            {recipe.steps.map((step, index) => (
              <View key={index} style={styles.step}>
                <View style={[styles.stepNumber, { backgroundColor: theme.primarySoft }]}>
                  <ThemedText type="captionStrong" style={{ color: theme.onPrimarySoft }}>
                    {index + 1}
                  </ThemedText>
                </View>
                <ThemedText type="body" style={styles.flex}>
                  {step}
                </ThemedText>
              </View>
            ))}
          </View>
        </>
      )}
    </SheetLayout>
  );
}

function IngredientRow({ ingredient, first }: { ingredient: RecipeDetail['ingredients'][number]; first: boolean }) {
  const theme = useTheme();
  const status = STATUS[ingredient.status];
  // An optional ingredient nobody has is not a problem: no red for it.
  const optionalMissing = ingredient.optional && ingredient.status === 'missing';
  const { fg } = toneColors(theme, optionalMissing ? 'neutral' : status.tone);
  const label = optionalMissing ? 'Opcional' : status.label;
  return (
    <View
      style={[styles.row, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}
      accessible
      accessibilityLabel={`${capitalize(ingredient.name)}, ${formatQuantity(ingredient.quantity, ingredient.unit)}: ${label}`}>
      <Icon name={status.icon} size={18} color={fg} />
      <View style={styles.flex}>
        <ThemedText type="bodyStrong">
          {capitalize(ingredient.name)}
          {/* When it is missing the label on the right already says "Opcional". */}
          {ingredient.optional && !optionalMissing ? (
            <ThemedText type="caption" themeColor="textTertiary">
              {'  '}opcional
            </ThemedText>
          ) : null}
        </ThemedText>
        <ThemedText type="caption" themeColor="textSecondary">
          {formatQuantity(ingredient.quantity, ingredient.unit)}
        </ThemedText>
      </View>
      <ThemedText type="captionStrong" style={{ color: fg }}>
        {label}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  meta: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  // The layout spaces its children by Spacing.three; whole sections get a little more.
  section: { gap: Spacing.two + 4, marginTop: Spacing.two },
  sectionTitle: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  list: { borderRadius: Radius.lg, borderWidth: 1, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two + 4, paddingHorizontal: Spacing.three, paddingVertical: 12 },
  action: { alignSelf: 'flex-start' },
  step: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.two + 4 },
  stepNumber: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginTop: -2 },
});
