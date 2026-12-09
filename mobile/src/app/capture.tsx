import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, View } from 'react-native';

import { BarcodeScanner } from '@/components/barcode-scanner';
import { Icon, type IconName } from '@/components/icon';
import { ThemedText } from '@/components/themed-text';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Grid,
  ErrorBanner,
  IconButton,
  IconTile,
  Screen,
  SectionHeader,
  Segmented,
  TextField,
  listStyles,
} from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useLayout } from '@/hooks/use-layout';
import { useTheme } from '@/hooks/use-theme';
import { api } from '@/lib/api';
import { capitalize, daysUntil, errorMessage, formatQuantity, formatShortDate, LOCATION_ICON, plural, relativeDays, shiftIsoDate } from '@/lib/format';
import { useDictation } from '@/lib/speech';
import { LOCATION_LABELS, type DraftItem, type StorageLocation } from '@/lib/types';

type Mode = 'menu' | 'text';

const LOCATION_OPTIONS = (['fridge', 'freezer', 'pantry'] as StorageLocation[]).map((value) => ({
  value,
  label: LOCATION_LABELS[value],
  icon: LOCATION_ICON[value],
}));

/** Adds a dictated phrase to what is already written, separated like a spoken list. */
function appendPhrase(current: string, phrase: string): string {
  const base = current.trimEnd();
  if (!base) return phrase;
  return /[.,;:]$/.test(base) ? `${base} ${phrase}` : `${base}, ${phrase}`;
}

export default function CaptureScreen() {
  const router = useRouter();
  const { columns } = useLayout();
  const [mode, setMode] = useState<Mode>('menu');
  const [text, setText] = useState('');
  const [drafts, setDrafts] = useState<ReviewDraft[]>([]);
  const [processing, setProcessing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const dictation = useDictation({
    onFinal: (phrase) => setText((current) => appendPhrase(current, phrase)),
    onError: setError,
  });
  const { cancel: cancelDictation } = dictation;

  // Tabs stay mounted, so close the microphone when the user moves to another tab.
  useFocusEffect(useCallback(() => cancelDictation, [cancelDictation]));

  const closeComposer = () => {
    cancelDictation();
    setMode('menu');
  };

  const run = async (task: () => Promise<{ items: DraftItem[] }>) => {
    setProcessing(true);
    setError(null);
    try {
      const result = await task();
      if (!result.items.length) {
        setError('No encontramos productos. Intenta con una foto más clara o describe tu compra con más detalle.');
        return;
      }
      setDrafts((current) => [...current, ...result.items]);
      setText('');
      setMode('menu');
    } catch (e) {
      setError(errorMessage(e, 'No se pudo procesar la captura'));
    } finally {
      setProcessing(false);
    }
  };

  const pickReceipt = async (source: 'camera' | 'library') => {
    if (source === 'camera') {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        setError('Necesitamos acceso a la cámara para leer el ticket. Puedes activarlo en los ajustes del teléfono.');
        return;
      }
    }
    const options: ImagePicker.ImagePickerOptions = { quality: 0.7, mediaTypes: ['images'] };
    const photo = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
    if (photo.canceled) return;
    const asset = photo.assets[0];
    await run(() => api.capture.receipt(asset.uri, asset.mimeType ?? 'image/jpeg'));
  };

  // Scanning the same product twice means two packages: one line with double quantity.
  const addScanned = (draft: DraftItem) =>
    setDrafts((current) => {
      const index = current.findIndex((d) => d.barcode && d.barcode === draft.barcode);
      if (index < 0) return [...current, draft];
      return current.map((d, i) => (i === index ? { ...d, quantity: d.quantity + draft.quantity } : d));
    });

  const update = (index: number, patch: Partial<ReviewDraft>) =>
    setDrafts((current) => current.map((d, i) => (i === index ? { ...d, ...patch } : d)));

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await api.pantry.add(
        drafts.map(({ matched: _matched, estimateOnSave, dateEdited: _dateEdited, ...item }) => ({
          ...item,
          // The draft's date was estimated for the location Claude proposed; the server re-estimates it.
          expires_on: estimateOnSave ? null : item.expires_on,
        })),
      );
      setDrafts([]);
      router.navigate('/');
    } catch (e) {
      setError(errorMessage(e, 'No se pudo guardar'));
    } finally {
      setSaving(false);
    }
  };

  const methods: MethodCardProps[] = [
    {
      icon: 'camera',
      title: 'Foto del ticket',
      description: 'Detectamos productos y cantidades automáticamente.',
      badge: 'IA',
      onPress: () => pickReceipt('camera'),
    },
    {
      icon: 'barcode',
      title: 'Escanear códigos de barras',
      description: 'Uno tras otro, ideal al desempacar el súper.',
      onPress: () => setScanning(true),
    },
    {
      icon: 'receipt',
      title: 'Subir imagen del ticket',
      description: 'Elige una foto que ya tengas en tu galería.',
      onPress: () => pickReceipt('library'),
    },
    {
      icon: 'mic',
      title: 'Dictar o escribir',
      description: dictation.supported
        ? 'Dinos en voz alta qué compraste, o escríbelo.'
        : 'Cuéntanos qué compraste con tus propias palabras.',
      onPress: () => setMode('text'),
    },
  ];

  const composer = processing ? (
    <ProcessingCard />
  ) : mode === 'text' ? (
    <Card>
      <ThemedText type="headline">¿Qué compraste?</ThemedText>
      <TextField
        value={dictation.interim ? appendPhrase(text, dictation.interim) : text}
        onChangeText={setText}
        editable={!dictation.active}
        multiline
        autoFocus={!dictation.supported}
        icon="edit"
        accessibilityLabel="Describe tu compra"
        placeholder="Ej. un kilo de pechuga, medio de jitomate, un cartón de huevos y crema"
      />
      {dictation.supported ? (
        <View style={styles.dictation}>
          {dictation.active ? (
            <Button label="Listo" icon="stop" variant="secondary" onPress={dictation.listening ? dictation.stop : dictation.cancel} />
          ) : (
            <Button label="Dictar" icon="mic" variant="tonal" onPress={dictation.start} />
          )}
          <ThemedText type="caption" themeColor="textSecondary" style={styles.flex} accessibilityLiveRegion="polite">
            {dictation.listening
              ? 'Escuchando… di tus productos con cantidades.'
              : dictation.active
                ? 'Preparando el micrófono…'
                : 'Dicta tu compra o escríbela.'}
          </ThemedText>
        </View>
      ) : (
        <View style={styles.hint}>
          <Icon name="mic" size={14} />
          <ThemedText type="caption" themeColor="textSecondary" style={styles.flex}>
            Usa el micrófono del teclado para dictar.
          </ThemedText>
        </View>
      )}
      <View style={listStyles.row}>
        <Button label="Cancelar" variant="ghost" onPress={closeComposer} style={styles.flex} />
        <Button
          label="Interpretar"
          icon="sparkles"
          onPress={() => run(() => api.capture.text(text))}
          disabled={!text.trim() || dictation.active}
          style={styles.flex}
        />
      </View>
    </Card>
  ) : (
    <Grid
      items={methods}
      columns={Math.min(columns, 2)}
      keyOf={(m) => m.title}
      renderItem={(m) => <MethodCard {...m} />}
    />
  );

  return (
    <Screen title="Agregar" subtitle="Captura tu compra y revísala antes de guardar">
      <ErrorBanner error={error} onDismiss={() => setError(null)} />
      <BarcodeScanner visible={scanning} onClose={() => setScanning(false)} onDraft={addScanned} />
      <FlatList
        // numColumns cannot change on the fly: remount the list when the window crosses a breakpoint.
        key={columns}
        numColumns={columns}
        columnWrapperStyle={columns > 1 ? styles.columns : undefined}
        data={drafts}
        keyExtractor={(_, i) => String(i)}
        contentContainerStyle={listStyles.content}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View style={styles.headerBlock}>
            {composer}
            {drafts.length ? (
              <SectionHeader
                title="Revisa antes de guardar"
                count={drafts.length}
                right={<Button label="Descartar todo" size="sm" variant="ghost" onPress={() => setDrafts([])} />}
              />
            ) : null}
          </View>
        }
        ListEmptyComponent={
          processing || mode === 'text' ? undefined : (
            <EmptyState
              icon="sparkles"
              title="Revisión rápida"
              description="Lo que captures aparecerá aquí. Ajusta ubicación y caducidad antes de guardarlo."
            />
          )
        }
        renderItem={({ item, index }) => (
          <DraftCard
            item={item}
            onRemove={() => setDrafts((c) => c.filter((_, i) => i !== index))}
            onChange={(patch) => update(index, patch)}
          />
        )}
        ListFooterComponent={
          drafts.length ? (
            <Button
              label={`Guardar ${plural(drafts.length, 'producto')}`}
              icon="check"
              onPress={save}
              loading={saving}
              disabled={processing}
              style={styles.save}
            />
          ) : undefined
        }
      />
    </Screen>
  );
}

type MethodCardProps = {
  icon: IconName;
  title: string;
  description: string;
  badge?: string;
  onPress: () => void;
};

function MethodCard({ icon, title, description, badge, onPress }: MethodCardProps) {
  const theme = useTheme();
  return (
    <Card onPress={onPress} accessibilityLabel={`${title}. ${description}`} style={styles.method}>
      <IconTile icon={icon} tone="primary" size={48} />
      <View style={styles.flex}>
        <View style={listStyles.row}>
          <ThemedText type="bodyStrong">{title}</ThemedText>
          {badge ? <Badge label={badge} tone="info" icon="sparkles" /> : null}
        </View>
        <ThemedText type="caption" themeColor="textSecondary">
          {description}
        </ThemedText>
      </View>
      <Icon name="chevronRight" size={18} color={theme.textTertiary} />
    </Card>
  );
}

function ProcessingCard() {
  const theme = useTheme();
  return (
    <Card style={styles.method}>
      <View style={[styles.spinner, { backgroundColor: theme.primarySoft }]}>
        <ActivityIndicator color={theme.primary} />
      </View>
      <View style={styles.flex}>
        <ThemedText type="bodyStrong">Analizando con IA…</ThemedText>
        <ThemedText type="caption" themeColor="textSecondary">
          Identificamos productos, cantidades y caducidad estimada.
        </ThemedText>
      </View>
    </Card>
  );
}

/** A draft on the review screen, plus what the user changed by hand. */
type ReviewDraft = DraftItem & {
  /** The location changed and the date was never edited: let the server estimate it for the new place. */
  estimateOnSave?: boolean;
  dateEdited?: boolean;
};

function DraftCard({
  item,
  onRemove,
  onChange,
}: {
  item: ReviewDraft;
  onRemove: () => void;
  onChange: (patch: Partial<ReviewDraft>) => void;
}) {
  const days = daysUntil(item.expires_on);
  return (
    <Card style={styles.draft}>
      <View style={styles.draftTop}>
        <View style={styles.flex}>
          <View style={[listStyles.row, styles.wrap]}>
            <ThemedText type="bodyStrong">{capitalize(item.display_name)}</ThemedText>
            {!item.matched ? <Badge label="Nuevo" tone="info" /> : null}
          </View>
          <ThemedText type="caption" themeColor="textSecondary">
            {formatQuantity(item.quantity, item.unit)}
          </ThemedText>
        </View>
        <IconButton icon="close" size={36} accessibilityLabel={`Quitar ${item.display_name}`} onPress={onRemove} />
      </View>

      <Segmented
        options={LOCATION_OPTIONS}
        value={item.location}
        onChange={(location) => onChange({ location, estimateOnSave: !item.dateEdited })}
      />

      <View style={styles.expiry}>
        <Icon name="calendar" size={18} />
        <View style={styles.flex}>
          <ThemedText type="caption" themeColor="textSecondary">
            Caduca
          </ThemedText>
          <ThemedText type="bodyStrong">
            {item.estimateOnSave
              ? `Se calcula para ${LOCATION_LABELS[item.location].toLowerCase()} al guardar`
              : `${formatShortDate(item.expires_on)} · ${relativeDays(days)}`}
          </ThemedText>
        </View>
        <IconButton
          icon="minus"
          filled
          size={36}
          disabled={days <= 0}
          accessibilityLabel="Un día antes"
          onPress={() => onChange({ expires_on: shiftIsoDate(item.expires_on, -1), dateEdited: true, estimateOnSave: false })}
        />
        <IconButton
          icon="plus"
          filled
          size={36}
          accessibilityLabel="Un día después"
          onPress={() => onChange({ expires_on: shiftIsoDate(item.expires_on, 1), dateEdited: true, estimateOnSave: false })}
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  wrap: { flexWrap: 'wrap' },
  headerBlock: { gap: Spacing.two },
  columns: { gap: Spacing.two },
  method: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, flex: 1 },
  spinner: { width: 48, height: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  hint: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dictation: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  draft: { gap: Spacing.three, flex: 1 },
  draftTop: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.two },
  expiry: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  save: { marginTop: Spacing.three },
});
