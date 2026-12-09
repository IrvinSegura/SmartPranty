import { Banner } from '@/components/ui';
import { formatRelativeTime, plural } from '@/lib/format';
import { dismissRejected, flush, useOutbox } from '@/lib/offline';

/**
 * Tells the user what they are looking at when the server cannot be reached: saved data and changes waiting
 * to be sent. Also reports changes the server refused (someone else changed the same thing first).
 */
export function OfflineBanner({ householdId, cachedAt }: { householdId: string; cachedAt: string | null }) {
  const { ops, syncing, rejected } = useOutbox(householdId);
  const waiting = ops.length ? `${plural(ops.length, 'cambio')} por sincronizar` : null;

  if (rejected) {
    return (
      <Banner
        tone="warning"
        title={rejected === 1 ? 'Un cambio no se aplicó' : `${rejected} cambios no se aplicaron`}
        message="Alguien más ya lo había cambiado o ya no existe. Te mostramos cómo está ahora."
        onDismiss={dismissRejected}
      />
    );
  }
  if (cachedAt) {
    return (
      <Banner
        tone="info"
        title="Sin conexión"
        message={[`Datos guardados ${formatRelativeTime(cachedAt)}`, waiting].filter(Boolean).join(' · ') + '.'}
        actionLabel={syncing ? undefined : 'Reintentar'}
        onAction={() => void flush()}
      />
    );
  }
  if (waiting) {
    return (
      <Banner
        tone="info"
        title={syncing ? 'Sincronizando…' : 'Cambios guardados en el teléfono'}
        message={`${waiting}. Se enviarán en cuanto haya conexión.`}
        actionLabel={syncing ? undefined : 'Enviar ahora'}
        onAction={() => void flush()}
      />
    );
  }
  return null;
}
