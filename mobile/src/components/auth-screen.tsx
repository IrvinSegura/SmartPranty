import { useState } from 'react';

import { FormScreen } from '@/components/form-screen';
import { Button, ErrorBanner, IconButton, Segmented, TextField } from '@/components/ui';
import { ThemedText } from '@/components/themed-text';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@/lib/api';
import { errorMessage } from '@/lib/format';
import { useSession } from '@/lib/session';

type Mode = 'signIn' | 'signUp';


export function AuthScreen() {
  const { signIn, signUp } = useSession();
  const [mode, setMode] = useState<Mode>('signIn');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const signingUp = mode === 'signUp';
  const passwordTooShort = signingUp && password.length > 0 && password.length < PASSWORD_MIN_LENGTH;
  const canSubmit =
    email.trim().includes('@') && (signingUp ? password.length >= PASSWORD_MIN_LENGTH && name.trim() : password.length > 0);

  const submit = async () => {
    if (!canSubmit || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (signingUp) await signUp(name, email, password);
      else await signIn(email, password);
    } catch (e) {
      setError(errorMessage(e, 'No se pudo iniciar sesión'));
      setBusy(false); // on success this screen unmounts, so only reset on failure
    }
  };

  return (
    <FormScreen
      title="Smart Pantry"
      subtitle="Lo que tienes en casa, lo que está por caducar y qué cocinar hoy. Compártelo con tu familia.">
      <Segmented
        value={mode}
        onChange={(m) => {
          setMode(m);
          setError(null);
        }}
        options={[
          { value: 'signIn', label: 'Iniciar sesión' },
          { value: 'signUp', label: 'Crear cuenta' },
        ]}
      />

      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <ThemedText type="caption" themeColor="textSecondary">
        {signingUp ? 'Tu nombre lo verán las personas con quienes compartas tu hogar.' : 'Bienvenido de vuelta.'}
      </ThemedText>

      {signingUp ? (
        <TextField
          icon="person"
          placeholder="Tu nombre"
          value={name}
          onChangeText={setName}
          autoComplete="name"
          textContentType="name"
          autoCapitalize="words"
          returnKeyType="next"
          onSubmitEditing={submit}
          maxLength={80}
          accessibilityLabel="Nombre"
        />
      ) : null}
      <TextField
        icon="mail"
        placeholder="Correo electrónico"
        value={email}
        onChangeText={setEmail}
        autoComplete="email"
        textContentType="emailAddress"
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="next"
        onSubmitEditing={submit}
        accessibilityLabel="Correo electrónico"
      />
      <TextField
        icon="lock"
        placeholder={signingUp ? `Contraseña (mín. ${PASSWORD_MIN_LENGTH} caracteres)` : 'Contraseña'}
        value={password}
        onChangeText={setPassword}
        secureTextEntry={!showPassword}
        autoComplete={signingUp ? 'new-password' : 'current-password'}
        textContentType={signingUp ? 'newPassword' : 'password'}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="go"
        onSubmitEditing={submit}
        maxLength={PASSWORD_MAX_LENGTH}
        accessibilityLabel="Contraseña"
        trailing={
          <IconButton
            icon={showPassword ? 'eyeOff' : 'eye'}
            size={32}
            accessibilityLabel={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
            onPress={() => setShowPassword((v) => !v)}
          />
        }
      />
      {passwordTooShort ? (
        <ThemedText type="caption" themeColor="textSecondary">
          Faltan {PASSWORD_MIN_LENGTH - password.length} caracteres.
        </ThemedText>
      ) : null}

      <Button
        label={signingUp ? 'Crear cuenta' : 'Entrar'}
        icon={signingUp ? 'plus' : 'chevronRight'}
        onPress={submit}
        disabled={!canSubmit}
        loading={busy}
      />
    </FormScreen>
  );
}
