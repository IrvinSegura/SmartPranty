import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { FormScreen, formStyles } from '@/components/form-screen';
import { ThemedText } from '@/components/themed-text';
import { Button, Card, ErrorBanner, TextField } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { errorMessage } from '@/lib/format';
import { useSession } from '@/lib/session';

/** "Create a household" and "join with a code", used on first sign-in and from the Household tab. */
export function HouseholdForms({ onDone }: { onDone?: () => void }) {
  const { createHousehold, joinHousehold } = useSession();
  const theme = useTheme();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'create' | 'join' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runAction = async (kind: 'create' | 'join', task: () => Promise<void>) => {
    setBusy(kind);
    setError(null);
    try {
      await task();
      setName('');
      setCode('');
      onDone?.();
    } catch (e) {
      setError(errorMessage(e, 'No se pudo completar la acción'));
    } finally {
      setBusy(null);
    }
  };

  const codeReady = code.replace(/[^a-z0-9]/gi, '').length === 8;

  return (
    <View style={formStyles.group}>
      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <Card style={styles.card}>
        <ThemedText type="headline">¿Te invitaron?</ThemedText>
        <ThemedText type="caption" themeColor="textSecondary">
          Escribe el código que te compartieron para ver la misma despensa y lista de compras.
        </ThemedText>
        <TextField
          icon="key"
          placeholder="Código, p. ej. K7PQ-9XMA"
          value={code}
          onChangeText={(t) => setCode(t.toUpperCase())}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={12}
          returnKeyType="go"
          onSubmitEditing={() => codeReady && runAction('join', () => joinHousehold(code))}
          accessibilityLabel="Código de invitación"
        />
        <Button
          label="Unirme"
          icon="people"
          onPress={() => runAction('join', () => joinHousehold(code))}
          disabled={!codeReady || busy === 'create'}
          loading={busy === 'join'}
        />
      </Card>

      <View style={formStyles.divider}>
        <View style={[formStyles.dividerLine, { backgroundColor: theme.border }]} />
        <ThemedText type="caption" themeColor="textTertiary">
          o
        </ThemedText>
        <View style={[formStyles.dividerLine, { backgroundColor: theme.border }]} />
      </View>

      <Card style={styles.card}>
        <ThemedText type="headline">Crear un hogar nuevo</ThemedText>
        <ThemedText type="caption" themeColor="textSecondary">
          Después podrás invitar a tu familia o a tus roomies.
        </ThemedText>
        <TextField
          icon="home"
          placeholder="Nombre, p. ej. Casa de los García"
          value={name}
          onChangeText={setName}
          maxLength={120}
          returnKeyType="done"
          accessibilityLabel="Nombre del hogar"
        />
        <Button
          label="Crear hogar"
          icon="plus"
          variant="tonal"
          onPress={() => runAction('create', () => createHousehold(name))}
          disabled={busy === 'join'}
          loading={busy === 'create'}
        />
      </Card>
    </View>
  );
}

/** Shown right after sign-up, while the account has no household yet. */
export function HouseholdSetupScreen() {
  const { state, signOut } = useSession();
  const name = state.status === 'signedIn' ? state.user.display_name : '';
  return (
    <FormScreen title={`Hola, ${name}`} subtitle="Para empezar, únete al hogar de tu familia o crea uno nuevo.">
      <HouseholdForms />
      <Button label="Cerrar sesión" variant="ghost" icon="logout" onPress={signOut} />
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  card: { padding: Spacing.three, gap: Spacing.two },
});
