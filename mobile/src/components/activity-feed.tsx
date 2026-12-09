import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button, Card, ErrorBanner, IconTile, SkeletonList, listStyles } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { applyActivityPage, markActivitySeen } from '@/lib/activity';
import { ACTIVITY_LOOK, describeActivity } from '@/lib/activity-text';
import { api } from '@/lib/api';
import { errorMessage, formatRelativeTime } from '@/lib/format';
import type { ActivityEvent } from '@/lib/types';

const PAGE_SIZE = 15;

/** "Actividad" in the Household tab: who added, used or bought what, newest first. Opening it clears the badge. */
export function ActivityFeed({ householdId }: { householdId: string }) {
  const theme = useTheme();
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      api.activity
        .list({ limit: PAGE_SIZE }, householdId)
        .then((page) => {
          if (!active) return;
          applyActivityPage(householdId, page);
          setEvents(page.events);
          setHasMore(page.events.length === PAGE_SIZE);
          setError(null);
          if (page.unread_count) void markActivitySeen().catch(() => undefined);
        })
        .catch((e) => active && setError(errorMessage(e, 'No se pudo cargar la actividad')))
        .finally(() => active && setLoaded(true));
      return () => {
        active = false;
      };
    }, [householdId]),
  );

  const loadMore = async () => {
    const oldest = events.at(-1);
    if (!oldest || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await api.activity.list({ limit: PAGE_SIZE, before: oldest.created_at }, householdId);
      setEvents((current) => [...current, ...page.events]);
      setHasMore(page.events.length === PAGE_SIZE);
    } catch (e) {
      setError(errorMessage(e, 'No se pudo cargar más actividad'));
    } finally {
      setLoadingMore(false);
    }
  };

  if (!loaded) return <SkeletonList rows={3} height={56} />;

  return (
    <View style={styles.list}>
      <ErrorBanner error={error} onDismiss={() => setError(null)} />
      {events.length ? (
        <Card style={styles.card}>
          {events.map((event, index) => {
            const look = ACTIVITY_LOOK[event.kind];
            return (
              <View key={event.id} style={[listStyles.row, styles.row, index > 0 && [styles.divider, { borderTopColor: theme.border }]]}>
                <IconTile icon={look.icon} tone={look.tone} size={32} />
                <View style={styles.flex}>
                  <ThemedText type="body">{describeActivity(event)}</ThemedText>
                  <ThemedText type="caption" themeColor="textTertiary">
                    {formatRelativeTime(event.created_at)}
                  </ThemedText>
                </View>
              </View>
            );
          })}
        </Card>
      ) : error ? null : (
        <Card style={styles.card}>
          <ThemedText type="caption" themeColor="textSecondary">
            Aquí verás lo que cada quien agrega, usa o compra.
          </ThemedText>
        </Card>
      )}
      {hasMore ? (
        <Button label="Ver anteriores" variant="ghost" size="sm" icon="clock" onPress={loadMore} loading={loadingMore} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  list: { gap: Spacing.two },
  card: { paddingVertical: Spacing.one, paddingHorizontal: Spacing.three },
  row: { paddingVertical: Spacing.two, alignItems: 'flex-start' },
  divider: { borderTopWidth: StyleSheet.hairlineWidth },
});
