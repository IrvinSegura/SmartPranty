import { useEffect, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Banner, Card, Chip, ChipRow, IconTile, listStyles } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import {
  activityAlertAvailability,
  readActivityAlertPrefs,
  syncActivityAlertTask,
  writeActivityAlertPrefs,
  type AlertAvailability,
} from '@/lib/activity-alerts';
import { errorMessage } from '@/lib/format';
import { requestReminderPermission } from '@/lib/reminders';

type Status = { kind: 'idle' } | { kind: 'denied' } | { kind: 'error'; message: string };

/** "Avisarme cuando alguien use la lista de compras": on or off, next to the daily reminder. */
export function ActivityAlertSettings() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [availability, setAvailability] = useState<AlertAvailability | null>(null);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([readActivityAlertPrefs(), activityAlertAvailability()]).then(([prefs, avail]) => {
      if (!active) return;
      setEnabled(prefs.enabled);
      setAvailability(avail);
    });
    return () => {
      active = false;
    };
  }, []);

  if (availability === 'unsupported') return null; // web: the badge on the tab is all there is

  const apply = async (next: boolean) => {
    if (saving || next === enabled) return;
    setSaving(true);
    try {
      if (next && !(await requestReminderPermission())) {
        setStatus({ kind: 'denied' });
        return;
      }
      await writeActivityAlertPrefs({ enabled: next });
      setEnabled(next);
      await syncActivityAlertTask();
      setStatus({ kind: 'idle' });
    } catch (e) {
      setStatus({ kind: 'error', message: errorMessage(e, 'No se pudo cambiar el aviso') });
    } finally {
      setSaving(false);
    }
  };

  const on = enabled === true;
  return (
    <Card style={styles.card}>
      <View style={listStyles.row}>
        <IconTile icon="cart" tone={on ? 'primary' : 'neutral'} />
        <View style={styles.flex}>
          <ThemedText type="bodyStrong">Cambios en la lista de compras</ThemedText>
          <ThemedText type="caption" themeColor="textSecondary">
            Te avisamos cuando alguien más agrega o marca algo.
          </ThemedText>
        </View>
      </View>
      <ChipRow>
        <Chip label="Apagado" selected={!on} onPress={() => apply(false)} />
        <Chip label="Avisarme" icon="check" selected={on} onPress={() => apply(true)} />
      </ChipRow>
      {on && availability === 'available' ? (
        <ThemedText type="caption" themeColor="textSecondary">
          El teléfono decide cuándo revisar (cada 15 minutos o más), así que el aviso puede tardar un poco.
        </ThemedText>
      ) : null}
      {on && availability === 'restricted' ? (
        <Banner
          tone="warning"
          message="El teléfono no permite que Smart Pantry revise en segundo plano. Verás los cambios en Actividad al abrir la app."
        />
      ) : null}
      {status.kind === 'denied' ? (
        <Banner
          tone="warning"
          title="Notificaciones desactivadas"
          message="Permite las notificaciones de Smart Pantry en los ajustes del teléfono para recibir este aviso."
          actionLabel="Abrir ajustes"
          onAction={() => void Linking.openSettings()}
        />
      ) : null}
      {status.kind === 'error' ? <Banner tone="danger" message={status.message} /> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  card: { padding: Spacing.three, gap: Spacing.two },
});
