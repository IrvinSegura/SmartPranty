import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, Share, StyleSheet, View } from 'react-native';

import { ActivityAlertSettings } from '@/components/activity-alert-settings';
import { ActivityFeed } from '@/components/activity-feed';
import { HouseholdForms } from '@/components/household-forms';
import { ReminderSettings } from '@/components/reminder-settings';
import { ThemedText } from '@/components/themed-text';
import {
  Badge,
  Button,
  Card,
  Chip,
  ChipRow,
  ErrorBanner,
  IconButton,
  IconTile,
  Screen,
  SectionHeader,
  SkeletonList,
  listStyles,
} from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useLayout } from '@/hooks/use-layout';
import { ApiError, api } from '@/lib/api';
import { errorMessage, formatShortDate, formatShortDateTime, plural, toIsoDate } from '@/lib/format';
import { DEFAULT_HOUSEHOLD_NAME, useSignedInSession } from '@/lib/session';
import type { HouseholdMember, Invitation } from '@/lib/types';

export default function HouseholdScreen() {
  const { state, membership, selectHousehold, refresh, signOut } = useSignedInSession();
  const { wide } = useLayout();
  const [members, setMembers] = useState<HouseholdMember[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [inviting, setInviting] = useState(false);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [showOtherHousehold, setShowOtherHousehold] = useState(false);

  const load = useCallback(
    async (manual = false) => {
      if (manual) setRefreshing(true);
      setError(null);
      try {
        setMembers(await api.households.members());
      } catch (e) {
        // 404: someone removed us from this household meanwhile; let the session pick another one.
        if (e instanceof ApiError && e.status === 404) await refresh().catch(() => undefined);
        else setError(errorMessage(e, 'No se pudieron cargar los miembros'));
      } finally {
        setLoaded(true);
        setRefreshing(false);
      }
    },
    [refresh],
  );

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const myMembership = members.find((m) => m.user_id === state.user.id);
  // The member list is fresher than the session's copy: the role changes when the previous owner leaves.
  const isOwner = (myMembership?.role ?? membership?.role) === 'owner';
  const householdName = membership?.household_name ?? DEFAULT_HOUSEHOLD_NAME;

  const invite = async () => {
    setInviting(true);
    setError(null);
    try {
      setInvitation(await api.households.invite());
    } catch (e) {
      setError(errorMessage(e, 'No se pudo crear la invitación'));
    } finally {
      setInviting(false);
    }
  };

  const shareInvitation = (inv: Invitation) =>
    Share.share({
      message: `Únete a "${inv.household_name}" en Smart Pantry para compartir la despensa y la lista de compras. Tu código: ${inv.code}`,
    }).catch(() => undefined);

  const removeMember = async (member: HouseholdMember) => {
    setRemoving(true);
    setError(null);
    try {
      await api.households.removeMember(member.id);
      setConfirmRemoveId(null);
      if (member.id === myMembership?.id) await refresh();
      else await load();
    } catch (e) {
      setError(errorMessage(e, 'No se pudo completar la acción'));
    } finally {
      setRemoving(false);
    }
  };

  // Members, invitations and account; on a laptop it sits left of the activity.
  const team = (
    <>
      <Card style={styles.block}>
        <View style={listStyles.row}>
          <IconTile icon="people" tone="primary" />
          <View style={styles.flex}>
            <ThemedText type="bodyStrong">Invita a tu familia</ThemedText>
            <ThemedText type="caption" themeColor="textSecondary">
              Verán la misma despensa, recetas y lista de compras.
            </ThemedText>
          </View>
        </View>
        {invitation ? (
          <View style={styles.codeBox}>
            <ThemedText type="display" selectable accessibilityLabel={`Código ${invitation.code.split('').join(' ')}`}>
              {invitation.code}
            </ThemedText>
            <ThemedText type="caption" themeColor="textSecondary">
              Válido hasta el {formatShortDateTime(invitation.expires_at)} · sirve para varias personas. Un código
              nuevo anula el anterior.
            </ThemedText>
            <View style={listStyles.row}>
              <Button label="Compartir" icon="share" onPress={() => shareInvitation(invitation)} style={styles.flex} />
              <Button label="Nuevo código" variant="ghost" icon="refresh" onPress={invite} loading={inviting} />
            </View>
          </View>
        ) : (
          <Button label="Crear código de invitación" icon="key" variant="tonal" onPress={invite} loading={inviting} />
        )}
      </Card>

      <SectionHeader title="Miembros" count={members.length || undefined} />
      {!loaded ? (
        <SkeletonList rows={2} height={64} />
      ) : (
        members.map((m) => {
          const mine = m.id === myMembership?.id;
          const canRemove = !mine && isOwner;
          return (
            <Card key={m.id} style={styles.row}>
              <IconTile icon="person" tone={mine ? 'primary' : 'neutral'} />
              <View style={styles.flex}>
                <ThemedText type="bodyStrong" numberOfLines={1}>
                  {m.display_name}
                  {mine ? ' (tú)' : ''}
                </ThemedText>
                <View style={listStyles.row}>
                  {m.role === 'owner' ? <Badge label="Administra" tone="primary" icon="star" /> : null}
                  <ThemedText type="caption" themeColor="textSecondary">
                    Desde el {formatShortDate(toIsoDate(new Date(m.joined_at)))}
                  </ThemedText>
                </View>
              </View>
              {canRemove && confirmRemoveId !== m.id ? (
                <IconButton icon="trash" accessibilityLabel={`Quitar a ${m.display_name}`} onPress={() => setConfirmRemoveId(m.id)} />
              ) : null}
              {canRemove && confirmRemoveId === m.id ? (
                <View style={listStyles.row}>
                  <Button label="Quitar" size="sm" variant="danger" onPress={() => removeMember(m)} loading={removing} />
                  <IconButton icon="close" size={32} accessibilityLabel="Cancelar" onPress={() => setConfirmRemoveId(null)} />
                </View>
              ) : null}
            </Card>
          );
        })
      )}


      <SectionHeader title="Otro hogar" />
      {showOtherHousehold ? (
        <HouseholdForms onDone={() => setShowOtherHousehold(false)} />
      ) : (
        <Button label="Unirme o crear otro hogar" icon="swap" variant="secondary" onPress={() => setShowOtherHousehold(true)} />
      )}

      <SectionHeader title="Tu cuenta" />
      <Card style={styles.row}>
        <IconTile icon="person" />
        <View style={styles.flex}>
          <ThemedText type="bodyStrong" numberOfLines={1}>
            {state.user.display_name}
          </ThemedText>
          <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1}>
            {state.user.email}
          </ThemedText>
        </View>
      </Card>
      {myMembership ? (
        confirmRemoveId === myMembership.id ? (
          <Card style={styles.block}>
            <ThemedText type="body">
              ¿Salir de {householdName}? Dejarás de ver su despensa y su lista de compras.
            </ThemedText>
            <View style={listStyles.row}>
              <Button label="Salir" variant="danger" onPress={() => removeMember(myMembership)} loading={removing} style={styles.flex} />
              <Button label="Cancelar" variant="ghost" onPress={() => setConfirmRemoveId(null)} style={styles.flex} />
            </View>
          </Card>
        ) : (
          <Button label="Salir de este hogar" variant="ghost" icon="close" onPress={() => setConfirmRemoveId(myMembership.id)} />
        )
      ) : null}
      <Button label="Cerrar sesión" variant="secondary" icon="logout" onPress={signOut} />
    </>
  );

  const activity = state.householdId ? (
    <>
      <SectionHeader title="Actividad" />
      <ActivityFeed householdId={state.householdId} />
      <SectionHeader title="Avisos" />
      <ReminderSettings householdId={state.householdId} />
      <ActivityAlertSettings />
    </>
  ) : null;

  return (
    <Screen title="Hogar" subtitle={`${householdName} · ${plural(members.length || 1, 'miembro')}`}>
      <ErrorBanner error={error} onRetry={() => load(true)} onDismiss={() => setError(null)} />

      {state.households.length > 1 ? (
        <ChipRow>
          {state.households.map((h) => (
            <Chip
              key={h.household_id}
              label={h.household_name}
              icon="home"
              selected={h.household_id === state.householdId}
              onPress={() => selectHousehold(h.household_id)}
            />
          ))}
        </ChipRow>
      ) : null}

      <ScrollView
        contentContainerStyle={listStyles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} />}>
        {wide ? (
          <View style={styles.columns}>
            <View style={styles.column}>{team}</View>
            <View style={styles.column}>{activity}</View>
          </View>
        ) : (
          <>
            {team}
            {activity}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  block: { padding: Spacing.three, gap: Spacing.three },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two + 4, paddingVertical: 12, paddingHorizontal: 14 },
  codeBox: { gap: Spacing.two, alignItems: 'stretch' },
  columns: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.four },
  column: { flex: 1, minWidth: 0, gap: Spacing.two },
});
