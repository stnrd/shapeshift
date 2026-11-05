// Scanner: a full-screen camera that reads the pairing QR code the computer shows. The code carries
// the same shapeshift://pair link as the deep link (platform/deeplink.ts), so it pairs the same way.
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Linking, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Camera, useCameraDevice, useCameraPermission } from 'react-native-vision-camera';
import { useBarcodeScannerOutput, type Barcode, type TargetBarcodeFormat } from 'react-native-vision-camera-barcode-scanner';
import { parsePairLink, type PairLink } from '../../platform/deeplink';
import { color, radius, space, type } from '../../theme';
import { Button } from '../components';

const FRAME = 240;
// Module-level: the scanner output is memoized on this array, so an inline one would rebuild it every render.
const QR_ONLY: TargetBarcodeFormat[] = ['qr-code'];
// The camera list loads asynchronously; after this long without one, assume there is none (simulator).
const NO_CAMERA_MS = 3000;

export function Scanner({ visible, onScanned, onClose, onManual }: { visible: boolean; onScanned: (link: PairLink) => void; onClose: () => void; onManual: () => void }) {
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      {visible ? <ScannerBody onScanned={onScanned} onClose={onClose} onManual={onManual} /> : null}
    </Modal>
  );
}

function ScannerBody({ onScanned, onClose, onManual }: { onScanned: (link: PairLink) => void; onClose: () => void; onManual: () => void }) {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const { hasPermission, canRequestPermission, requestPermission } = useCameraPermission();
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const [wrongCode, setWrongCode] = useState(false);
  const [noCamera, setNoCamera] = useState(false);
  const done = useRef(false);
  const device = useCameraDevice('back');

  useEffect(() => {
    if (device || !hasPermission) return;
    const t = setTimeout(() => setNoCamera(true), NO_CAMERA_MS);
    return () => clearTimeout(t);
  }, [device, hasPermission]);

  useEffect(() => {
    if (!hasPermission && canRequestPermission) requestPermission();
  }, [hasPermission, canRequestPermission, requestPermission]);

  // Pause the camera in the background (and pick up a permission granted in Settings on return).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => setForeground(st === 'active'));
    return () => sub.remove();
  }, []);

  const onBarcodeScanned = (barcodes: Barcode[]) => {
    if (done.current) return;
    for (const b of barcodes) {
      const link = parsePairLink(b.rawValue);
      if (link) {
        done.current = true;
        onScanned(link);
        return;
      }
    }
    if (barcodes.length) setWrongCode(true);
  };

  // Not vision-camera's <CodeScanner>: it throws on the first render, before the camera list has loaded.
  const scanner = useBarcodeScannerOutput({
    barcodeFormats: QR_ONLY,
    onBarcodeScanned,
    onError: (e) => console.warn('QR scanner error', e),
  });

  const denied = !hasPermission && !canRequestPermission;

  return (
    <View style={styles.full}>
      {hasPermission && device ? (
        <Camera
          style={StyleSheet.absoluteFill}
          isActive={foreground}
          device={device}
          outputs={[scanner]}
          onError={(e) => console.warn('Camera error', e)}
        />
      ) : null}

      <View style={[styles.overlay, { paddingTop: insets.top + space.md, paddingBottom: insets.bottom + space.xl }]}>
        <View style={styles.top}>
          <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button" testID="scan-close">
            <Text style={[type.bodyStrong, styles.light]}>{t('Close')}</Text>
          </Pressable>
        </View>

        {denied ? (
          <View style={styles.denied}>
            <Text style={[type.title, styles.light, styles.center]}>{t('Shapeshift can’t use the camera')}</Text>
            <Text style={[type.body, styles.dim, styles.center]}>{t('Allow camera access in Settings to scan the code on your computer.')}</Text>
            <Button label={t('Open Settings')} variant="primary" onPress={() => Linking.openSettings()} />
          </View>
        ) : hasPermission && !device ? (
          <View style={styles.denied}>
            {noCamera ? (
              <Text style={[type.body, styles.light, styles.center]}>{t('No camera found on this device. Enter the code by hand instead.')}</Text>
            ) : (
              <>
                <ActivityIndicator color="#FFFFFF" />
                <Text style={[type.body, styles.dim, styles.center]}>{t('Starting the camera…')}</Text>
              </>
            )}
          </View>
        ) : (
          <View style={styles.middle}>
            <View style={styles.frame} />
            <Text style={[type.body, styles.light, styles.center]}>
              {wrongCode ? t('That isn’t a Shapeshift code. Scan the one your computer shows.') : t('Point your camera at the code on your computer')}
            </Text>
          </View>
        )}

        <Pressable onPress={onManual} style={styles.link} testID="scan-manual">
          <Text style={[type.small, styles.dim, styles.center]}>{t('Can’t scan? Enter the code by hand')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  full: { flex: 1, backgroundColor: '#000' },
  overlay: { flex: 1, paddingHorizontal: space.xl, justifyContent: 'space-between' },
  top: { flexDirection: 'row', justifyContent: 'flex-end' },
  middle: { alignItems: 'center', gap: space.xl },
  frame: { width: FRAME, height: FRAME, borderRadius: radius.card, borderWidth: 3, borderColor: 'rgba(255,255,255,0.9)' },
  denied: { alignItems: 'center', gap: space.lg },
  light: { color: '#FFFFFF' },
  dim: { color: 'rgba(255,255,255,0.75)' },
  center: { textAlign: 'center' },
  link: { paddingVertical: space.sm },
});
