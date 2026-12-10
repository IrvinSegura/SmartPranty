import { useState, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { ExpiryField, LOCATION_OPTIONS } from '@/components/pantry-fields';
import { Sheet, SheetLayout, useRetained } from '@/components/sheet';
import { ThemedText } from '@/components/themed-text';
import { Button, Segmented, TextField } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { estimatedExpiry } from '@/lib/format';
import { LOCATION_LABELS, type PantryItem, type PantryItemUpdate } from '@/lib/types';

// The server's limits: MAX_* in backend/app/modules/pantry/schemas.py (it stores 3 decimals).
const MAX_QUANTITY = 9_999_999;
const MAX_NAME_LENGTH = 120;
const MAX_UNIT_LENGTH = 20;

/** "0,5" or "0.5" as a number; NaN when it is not one. */
function parseQuantity(text: string): number {
  const trimmed = text.trim().replace(',', '.');
  return trimmed ? Number(trimmed) : NaN;
}

/** What stops the form from saving, in words for the user; null when it can be saved. */
function formProblem(name: string, quantity: number, unit: string): string | null {
  if (!name.trim()) return 'Escribe el nombre del producto.';
  // Below 0.0005 the server's 3 decimals round it to 0.
  if (!Number.isFinite(quantity) || quantity < 0.0005) {
    return 'La cantidad debe ser mayor que cero. Si ya se acabó, márcalo como usado.';
  }
  if (quantity > MAX_QUANTITY) return 'La cantidad es demasiado grande.';
  if (!unit.trim()) return 'Escribe la unidad (pieza, kg, l…).';
  return null;
}

/** Fixes what the capture got wrong, what is left after using part of it, and where it is kept. */
export function PantryItemSheet({
  item,
  onClose,
  onSave,
}: {
  /** null closes the sheet. */
  item: PantryItem | null;
  onClose: () => void;
  /** Only what changed; the sheet closes itself only through `onClose`. */
  onSave: (item: PantryItem, changes: PantryItemUpdate) => void;
}) {
  const shown = useRetained(item);
  return (
    <Sheet visible={!!item} onClose={onClose} closeLabel="Cerrar edición">
      {/* Keyed so each item starts from its own values. */}
      {shown ? <PantryItemForm key={shown.id} item={shown} onSave={(changes) => onSave(shown, changes)} /> : null}
    </Sheet>
  );
}

function PantryItemForm({ item, onSave }: { item: PantryItem; onSave: (changes: PantryItemUpdate) => void }) {
  const [name, setName] = useState(item.display_name);
  // "1.000" from the server reads as "1", and "0.985" keeps all its decimals.
  const [quantity, setQuantity] = useState(String(Number(item.quantity)));
  const [unit, setUnit] = useState(item.unit);
  const [location, setLocation] = useState(item.location);
  const [expiresOn, setExpiresOn] = useState(item.expires_on);
  const [dateEdited, setDateEdited] = useState(false);

  const parsedQuantity = parseQuantity(quantity);
  const problem = formProblem(name, parsedQuantity, unit);

  // A new location with the date untouched: estimated with the server's shelf life for that place, from today.
  const willEstimateDate = location !== item.location && !dateEdited;
  const shownDate = willEstimateDate ? estimatedExpiry(item, location) : expiresOn;
  const changes: PantryItemUpdate = {};
  if (name.trim() !== item.display_name) changes.display_name = name.trim();
  if (parsedQuantity !== Number(item.quantity)) changes.quantity = String(parsedQuantity);
  if (unit.trim() !== item.unit) changes.unit = unit.trim();
  if (location !== item.location) changes.location = location;
  // A move always carries the date shown: left to the server, a change synced days later would be dated from then.
  if (location !== item.location || (dateEdited && expiresOn !== item.expires_on)) changes.expires_on = shownDate;
  const changed = Object.keys(changes).length > 0;

  return (
    <SheetLayout
      title="Editar producto"
      footer={
        <Button
          label="Guardar cambios"
          icon="check"
          disabled={!changed || !!problem}
          onPress={() => onSave(changes)}
        />
      }>
      <LabeledField label="Nombre">
        <TextField
          value={name}
          onChangeText={setName}
          maxLength={MAX_NAME_LENGTH}
          accessibilityLabel="Nombre"
          autoCapitalize="none"
          returnKeyType="done"
        />
      </LabeledField>

      <View style={styles.row}>
        <LabeledField label="¿Cuánto queda?" style={styles.flex}>
          <TextField
            value={quantity}
            onChangeText={setQuantity}
            keyboardType="decimal-pad"
            accessibilityLabel="Cantidad que queda"
            selectTextOnFocus
          />
        </LabeledField>
        <LabeledField label="Unidad" style={styles.flex}>
          <TextField
            value={unit}
            onChangeText={setUnit}
            maxLength={MAX_UNIT_LENGTH}
            accessibilityLabel="Unidad"
            autoCapitalize="none"
            autoCorrect={false}
          />
        </LabeledField>
      </View>

      {problem ? (
        <ThemedText type="caption" themeColor="danger" accessibilityLiveRegion="polite">
          {problem}
        </ThemedText>
      ) : null}

      <LabeledField label="Dónde está">
        <Segmented options={LOCATION_OPTIONS} value={location} onChange={setLocation} />
      </LabeledField>

      <ExpiryField
        expiresOn={shownDate}
        hint={willEstimateDate ? `estimada para ${LOCATION_LABELS[location].toLowerCase()}` : undefined}
        onChange={(date) => {
          setExpiresOn(date);
          setDateEdited(true);
        }}
      />
    </SheetLayout>
  );
}

function LabeledField({ label, style, children }: { label: string; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  return (
    <View style={[styles.field, style]}>
      <ThemedText type="captionStrong" themeColor="textSecondary">
        {label}
      </ThemedText>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', gap: Spacing.two },
  field: { gap: 6 },
});
