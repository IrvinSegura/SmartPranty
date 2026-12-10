import { createContext, use, useState, type ReactNode } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { IconButton } from '@/components/ui';
import { Elevation, Radius, Spacing } from '@/constants/theme';
import { useCloseOnBrowserBack } from '@/hooks/use-close-on-browser-back';
import { useLayout } from '@/hooks/use-layout';
import { useTheme } from '@/hooks/use-theme';

const isWeb = Platform.OS === 'web';

type SheetContextValue = { onClose: () => void; closeLabel: string };
const SheetContext = createContext<SheetContextValue | null>(null);

/**
 * A screen over the current tab, with its content in a SheetLayout: a card on iOS, the whole screen on Android,
 * a dialog in a browser. Not a route: the tabs are the root navigator, and closing returns to the same place.
 */
export function Sheet({
  visible,
  onClose,
  closeLabel,
  fullScreen = false,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  /** For the X and, in a browser, the dimmed page around the dialog: "Cerrar receta". */
  closeLabel: string;
  /** iOS: a full-screen page instead of a card, for content that must not be swiped away by accident. */
  fullScreen?: boolean;
  children: ReactNode;
}) {
  useCloseOnBrowserBack(visible, onClose);
  const content = <SheetContext value={{ onClose, closeLabel }}>{children}</SheetContext>;

  if (isWeb) {
    return (
      <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
        <WebDialog onClose={onClose} closeLabel={closeLabel}>
          {content}
        </WebDialog>
      </Modal>
    );
  }
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle={Platform.OS === 'ios' && !fullScreen ? 'pageSheet' : 'fullScreen'}
      onRequestClose={onClose}>
      <SafeAreaProvider>{content}</SafeAreaProvider>
    </Modal>
  );
}

/** Title with the close button, the scrolling content, and an optional footer that stays at the bottom. */
export function SheetLayout({ title, footer, children }: { title: string; footer?: ReactNode; children: ReactNode }) {
  const theme = useTheme();
  const sheet = use(SheetContext);
  if (!sheet) throw new Error('SheetLayout must be rendered inside a Sheet');
  const { onClose, closeLabel } = sheet;
  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: theme.background }]} edges={['top', 'bottom']}>
      <View style={[styles.header, { borderBottomColor: theme.border }]}>
        <ThemedText type="title" accessibilityRole="header" style={styles.flex} numberOfLines={2}>
          {title}
        </ThemedText>
        <IconButton icon="close" accessibilityLabel={closeLabel} onPress={onClose} />
      </View>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets>
        {children}
      </ScrollView>
      {footer ? <View style={[styles.footer, { borderTopColor: theme.border }]}>{footer}</View> : null}
    </SafeAreaView>
  );
}

/** The last non-null value, so a sheet closed by nulling its value keeps its content while it animates out. */
export function useRetained<T>(value: T | null): T | null {
  const [kept, setKept] = useState(value);
  if (value !== null && value !== kept) setKept(value);
  return value ?? kept;
}

/** Browser: a centered dialog on a dimmed page when the window is wide, the whole window when it is narrow. */
function WebDialog({ onClose, closeLabel, children }: { onClose: () => void; closeLabel: string; children: ReactNode }) {
  const theme = useTheme();
  const { wide } = useLayout();
  return (
    <View style={[styles.backdrop, wide && styles.backdropWide]}>
      <Pressable accessibilityLabel={closeLabel} style={StyleSheet.absoluteFill} onPress={onClose} />
      <View
        style={[
          styles.dialog,
          wide && [styles.dialogWide, Elevation.floating, { borderColor: theme.border }],
          { backgroundColor: theme.background },
        ]}>
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  screen: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: 'rgba(13, 20, 30, 0.45)' },
  backdropWide: { alignItems: 'center', justifyContent: 'center', padding: Spacing.five },
  dialog: { flex: 1, width: '100%' },
  // flexBasis auto, or the browser takes the basis of `flex: 1` and ignores the height.
  dialogWide: {
    flexGrow: 0,
    flexBasis: 'auto',
    maxWidth: 640,
    height: '100%',
    maxHeight: 820,
    borderRadius: Radius.xl,
    borderWidth: 1,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.three,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  content: { padding: Spacing.three, gap: Spacing.three, paddingBottom: Spacing.five },
  footer: { padding: Spacing.three, borderTopWidth: StyleSheet.hairlineWidth },
});
