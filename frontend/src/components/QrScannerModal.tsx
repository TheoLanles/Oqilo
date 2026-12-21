import React, { useEffect, useRef } from 'react';
import { CameraScanner } from './CameraScanner';

interface Props {
  visible: boolean;
  onClose: () => void;
  onCodeScanned: (code: string) => void;
}

export function parseInviteCode(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Support oqilo://join?code=A7K9M2
  const match = trimmed.match(/[?&]code=([A-Za-z0-9]{4,12})/i);
  if (match && match[1]) {
    return match[1].toUpperCase();
  }

  // Fallback: raw 4-12 char alphanumeric invite code
  if (/^[A-Za-z0-9]{4,12}$/.test(trimmed)) {
    return trimmed.toUpperCase();
  }

  return null;
}

export function QrScannerModal({ visible, onClose, onCodeScanned }: Props) {
  const scannedRef = useRef(false);

  useEffect(() => {
    if (visible) scannedRef.current = false;
  }, [visible]);

  const handleScan = (data: string) => {
    if (scannedRef.current) return;
    const code = parseInviteCode(data);
    if (!code) return;
    scannedRef.current = true;
    onCodeScanned(code);
  };

  return (
    <CameraScanner
      visible={visible}
      onClose={onClose}
      title="Visez le QR code de la famille"
      reason="Elle sert à lire le QR code de votre famille et le code-barres de vos produits. Vous pouvez aussi saisir le code à la main."
      types={['qr']}
      frame={{ width: 250, height: 250 }}
      onScan={handleScan}
    />
  );
}
