import { useEffect, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Banner, Card, Chip, ChipRow, IconTile, listStyles } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { errorMessage, relativeDays } from '@/lib/format';
import {
  readReminderPrefs,
  REMINDER_HOURS,
  REMINDERS_SUPPORTED,
  requestReminderPermission,
  syncDigestReminders,
  writeReminderPrefs,
  type ReminderPrefs,
} from '@/lib/reminders';

type Status =
  | { kind: 'idle' }
  | { kind: 'scheduled'; next: Date | null }
  | { kind: 'denied' }
  | { kind: 'error'; message: string };

function describeNext(next: Date): string {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const day = new Date(next);
  day.setHours(0, 0, 0, 0);
  const days = Math.round((day.getTime() - today.getTime()) / 86_400_000);
  return `Próximo aviso: ${relativeDays(days)} a las ${next.getHours()}:00.`;
}

/** "Daily reminder" section of the Household tab: off, or one of a few hours. */
export function ReminderSettings({ householdId }: { householdId: string }) {
  const [prefs, setPrefs] = useState<ReminderPrefs | null>(null);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    readReminderPrefs().then((p) => active && setPrefs(p));
    return () => {
      active = false;
    };
  }, []);

  if (!REMINDERS_SUPPORTED) {
    return (
      <Card style={styles.card}>
        <ThemedText type="caption" themeColor="textSecondary">
          El recordatorio diario funciona en la app del teléfono.
        </ThemedText>
      </Card>
    );
  }

  const applyPrefs = async (next: ReminderPrefs) => {
    if (saving) return;
    setSaving(true);
    try {
      if (next.enabled && !(await requestReminderPermission())) {
        setStatus({ kind: 'denied' });
        return;
      }
      await writeReminderPrefs(next);
      setPrefs(next);
      const result = await syncDigestReminders(householdId);
      if (result.status === 'scheduled') setStatus({ kind: 'scheduled', next: result.next });
      else if (result.status === 'no-permission') setStatus({ kind: 'denied' });
      else if (result.status === 'gone') setStatus({ kind: 'error', message: 'Ya no perteneces a este hogar.' });
      else if (result.status === 'off') setStatus({ kind: 'idle' });
      // 'superseded': a newer sync owns the schedule; keep the current message.
    } catch (e) {
      setStatus({ kind: 'error', message: errorMessage(e, 'No se pudo programar el recordatorio') });
    } finally {
      setSaving(false);
    }
  };

  const enabled = prefs?.enabled ?? false;
  return (
    <Card style={styles.card}>
      <View style={listStyles.row}>
        <IconTile icon="clock" tone={enabled ? 'primary' : 'neutral'} />
        <View style={styles.flex}>
          <ThemedText type="bodyStrong">Recordatorio diario</ThemedText>
          <ThemedText type="caption" themeColor="textSecondary">
            Un solo aviso al día, solo cuando algo está por caducar.
          </ThemedText>
        </View>
      </View>
      <ChipRow>
        <Chip label="Apagado" selected={!enabled} onPress={() => applyPrefs({ enabled: false, hour: prefs?.hour ?? 9 })} />
        {REMINDER_HOURS.map((hour) => (
          <Chip
            key={hour}
            label={`${hour}:00`}
            icon="clock"
            selected={enabled && prefs?.hour === hour}
            onPress={() => applyPrefs({ enabled: true, hour })}
          />
        ))}
      </ChipRow>
      {status.kind === 'scheduled' ? (
        <ThemedText type="caption" themeColor="textSecondary">
          {status.next ? describeNext(status.next) : 'Esta semana no hay nada por caducar. Revisaremos cada vez que abras la app.'}
        </ThemedText>
      ) : null}
      {status.kind === 'denied' ? (
        <Banner
          tone="warning"
          title="Notificaciones desactivadas"
          message="Permite las notificaciones de Smart Pantry en los ajustes del teléfono para recibir el recordatorio."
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
