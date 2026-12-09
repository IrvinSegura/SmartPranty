import { CameraView, useCameraPermissions, type BarcodeScanningResult, type BarcodeType } from 'expo-camera';
import { useRef, useState } from 'react';
import { Linking, Modal, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import { Icon } from '@/components/icon';
import { ThemedText } from '@/components/themed-text';
import { Banner, Button, Card, IconButton, TextField, listStyles } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api, ApiError } from '@/lib/api';
import { capitalize, errorMessage, formatQuantity, plural } from '@/lib/format';
import type { DraftItem } from '@/lib/types';

// Grocery products only: EAN/UPC. QR codes and shipping labels are ignored.
const BARCODE_TYPES: BarcodeType[] = ['ean13', 'ean8', 'upc_a', 'upc_e'];
const VALID_CODE = /^\d{8,14}$/;
// The camera reports the same code many times per second while it stays in view.
const SAME_CODE_PAUSE_MS = 2500;

type Phase = { kind: 'scanning' } | { kind: 'looking'; code: string } | { kind: 'unknown'; code: string };

/**
 * Full-screen scanner that keeps scanning product after product. Each recognized code becomes a draft for the
 * review list; an unknown code asks what the product is (the household remembers the answer when it is saved).
 */
export function BarcodeScanner({
  visible,
  onClose,
  onDraft,
}: {
  visible: boolean;
  onClose: () => void;
  onDraft: (draft: DraftItem) => void;
}) {
  const theme = useTheme();
  const [permission, requestPermission] = useCameraPermissions();
  const [phase, setPhase] = useState<Phase>({ kind: 'scanning' });
  const [added, setAdded] = useState<DraftItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [typedCode, setTypedCode] = useState('');
  const [productName, setProductName] = useState('');
  const lastScan = useRef({ code: '', at: 0 });

  const reset = () => {
    setPhase({ kind: 'scanning' });
    setAdded([]);
    setError(null);
    setTypedCode('');
    setProductName('');
    lastScan.current = { code: '', at: 0 };
  };

  const close = () => {
    reset();
    onClose();
  };

  const lookup = async (code: string, name?: string) => {
    setPhase({ kind: 'looking', code });
    setError(null);
    try {
      const draft = await api.barcodes.lookup(code, name);
      onDraft(draft);
      setAdded((current) => [draft, ...current]);
      setProductName('');
      setPhase({ kind: 'scanning' });
    } catch (e) {
      if (e instanceof ApiError && e.status === 404 && !name) {
        setPhase({ kind: 'unknown', code });
        return;
      }
      setError(errorMessage(e, 'No se pudo buscar el producto'));
      setPhase(name ? { kind: 'unknown', code } : { kind: 'scanning' });
    }
  };

  const onScanned = ({ data }: BarcodeScanningResult) => {
    const code = data.trim();
    const now = Date.now();
    if (!VALID_CODE.test(code)) return;
    if (code === lastScan.current.code && now - lastScan.current.at < SAME_CODE_PAUSE_MS) return;
    lastScan.current = { code, at: now };
    void lookup(code);
  };

  const submitTypedCode = () => {
    const code = typedCode.replace(/\D/g, '');
    if (!VALID_CODE.test(code)) {
      setError('El código de barras tiene entre 8 y 14 números.');
      return;
    }
    setTypedCode('');
    void lookup(code);
  };

  const camera = !permission ? null : permission.granted ? (
    <View style={[styles.viewport, { backgroundColor: theme.surfaceMuted }]}>
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: BARCODE_TYPES }}
        // Pausing the callback (not the camera) while a code is looked up or named avoids double adds.
        onBarcodeScanned={phase.kind === 'scanning' ? onScanned : undefined}
        onMountError={(e) => setError(e.message || 'No se pudo abrir la cámara.')}
      />
      <View pointerEvents="none" style={[styles.guide, { borderColor: theme.onPrimary }]} />
    </View>
  ) : (
    <Card style={styles.permission}>
      <Icon name="camera" size={28} color={theme.primary} />
      <ThemedText type="bodyStrong">Permite usar la cámara</ThemedText>
      <ThemedText type="caption" themeColor="textSecondary" style={styles.center}>
        La usamos solo para leer el código de barras. También puedes escribir el código abajo.
      </ThemedText>
      {permission.canAskAgain ? (
        <Button label="Permitir cámara" icon="camera" onPress={requestPermission} />
      ) : (
        <Button label="Abrir ajustes" variant="secondary" onPress={() => Linking.openSettings()} />
      )}
    </Card>
  );

  const status =
    phase.kind === 'looking'
      ? 'Buscando el producto…'
      : phase.kind === 'unknown'
        ? null
        : added.length
          ? `Agregaste ${capitalize(added[0].display_name)} (${formatQuantity(added[0].quantity, added[0].unit)}). Escanea el siguiente.`
          : 'Apunta al código de barras del producto.';

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={close}>
      <SafeAreaProvider>
        <SafeAreaView style={[styles.screen, { backgroundColor: theme.background }]}>
          <View style={styles.header}>
            <ThemedText type="title" accessibilityRole="header" style={styles.flex}>
              Escanear productos
            </ThemedText>
            <IconButton icon="close" accessibilityLabel="Cerrar escáner" onPress={close} />
          </View>

          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            {error ? <Banner message={error} onDismiss={() => setError(null)} /> : null}
            {camera}

            {status ? (
              <ThemedText type="body" themeColor="textSecondary" style={styles.center} accessibilityLiveRegion="polite">
                {status}
              </ThemedText>
            ) : null}

            {phase.kind === 'unknown' ? (
              <Card style={styles.unknown}>
                <ThemedText type="headline">No conocemos este código</ThemedText>
                <ThemedText type="caption" themeColor="textSecondary">
                  {phase.code} · Dinos qué es y lo recordaremos la próxima vez.
                </ThemedText>
                <TextField
                  value={productName}
                  onChangeText={setProductName}
                  autoFocus
                  icon="edit"
                  accessibilityLabel="Nombre del producto"
                  placeholder="Ej. galletas de avena"
                  returnKeyType="done"
                  onSubmitEditing={() => productName.trim() && lookup(phase.code, productName.trim())}
                />
                <View style={listStyles.row}>
                  <Button label="Omitir" variant="ghost" onPress={() => setPhase({ kind: 'scanning' })} style={styles.flex} />
                  <Button
                    label="Agregar"
                    icon="plus"
                    disabled={!productName.trim()}
                    onPress={() => lookup(phase.code, productName.trim())}
                    style={styles.flex}
                  />
                </View>
              </Card>
            ) : (
              <View style={styles.manual}>
                <TextField
                  value={typedCode}
                  onChangeText={setTypedCode}
                  keyboardType="number-pad"
                  icon="barcode"
                  accessibilityLabel="Código de barras"
                  placeholder="¿No lo lee? Escribe el código"
                  returnKeyType="search"
                  onSubmitEditing={submitTypedCode}
                  style={styles.flex}
                />
                <Button
                  label="Buscar"
                  variant="secondary"
                  disabled={!typedCode.trim() || phase.kind === 'looking'}
                  onPress={submitTypedCode}
                />
              </View>
            )}
          </ScrollView>

          <View style={styles.footer}>
            <Button
              label={added.length ? `Revisar ${plural(added.length, 'producto')}` : 'Listo'}
              icon={added.length ? 'check' : undefined}
              variant={added.length ? 'primary' : 'secondary'}
              onPress={close}
            />
          </View>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  content: { gap: Spacing.three, padding: Spacing.three },
  viewport: { height: 300, borderRadius: 20, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  guide: { width: '75%', height: 120, borderWidth: 2, borderRadius: 12, opacity: 0.85 },
  permission: { alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.four },
  unknown: { gap: Spacing.two },
  manual: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  footer: { padding: Spacing.three },
});
