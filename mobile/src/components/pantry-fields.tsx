import { StyleSheet, View } from 'react-native';

import { Icon } from '@/components/icon';
import { ThemedText } from '@/components/themed-text';
import { Button, IconButton } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { daysUntil, formatShortDate, LOCATION_ICON, relativeDays, shiftIsoDate, todayIso } from '@/lib/format';
import { LOCATION_LABELS, type StorageLocation } from '@/lib/types';

// Inputs shared by the capture review and the pantry edit sheet.

/** For a Segmented location picker. */
export const LOCATION_OPTIONS = (['fridge', 'freezer', 'pantry'] as StorageLocation[]).map((value) => ({
  value,
  label: LOCATION_LABELS[value],
  icon: LOCATION_ICON[value],
}));

/** "Caduca 12 dic · en 3 días", a day earlier or later per tap; never earlier than today. */
export function ExpiryField({
  expiresOn,
  estimateFor,
  hint,
  onChange,
}: {
  expiresOn: string;
  /** The server estimates the date for this location on save: say so instead of showing a date. */
  estimateFor?: StorageLocation | null;
  /** Next to "Caduca", e.g. where a shown date comes from. */
  hint?: string;
  onChange: (expiresOn: string) => void;
}) {
  const days = daysUntil(expiresOn);
  // While the date is left to the server, +/- would move a date the user cannot see: pick one from today instead.
  const stepper = estimateFor ? (
    <Button label="Elegir fecha" variant="tonal" size="sm" onPress={() => onChange(todayIso())} />
  ) : (
    <>
      <IconButton
        icon="minus"
        filled
        size={36}
        disabled={days <= 0}
        accessibilityLabel="Un día antes"
        onPress={() => onChange(shiftIsoDate(expiresOn, -1))}
      />
      <IconButton icon="plus" filled size={36} accessibilityLabel="Un día después" onPress={() => onChange(shiftIsoDate(expiresOn, 1))} />
    </>
  );
  return (
    <View style={styles.expiry}>
      <Icon name="calendar" size={18} />
      <View style={styles.flex}>
        <ThemedText type="caption" themeColor="textSecondary">
          {hint ? `Caduca · ${hint}` : 'Caduca'}
        </ThemedText>
        <ThemedText type="bodyStrong">
          {estimateFor
            ? `Se calcula para ${LOCATION_LABELS[estimateFor].toLowerCase()} al guardar`
            : `${formatShortDate(expiresOn)} · ${relativeDays(days)}`}
        </ThemedText>
      </View>
      {stepper}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  expiry: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
});
