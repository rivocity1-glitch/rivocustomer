import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  AppState,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import {
  RIVO_PAYEE_NAME,
  RIVO_UPI_ID,
  UPI_QR_EXPIRY_SECONDS,
  buildUpiPaymentUri,
  formatCountdown,
  generateUpiTransactionRef,
  type UpiPaymentLifecycleState,
} from '../lib/upiPayment';

export interface UpiQrOrderInfo {
  orderNumber: string;
  amount: number;
  storeName: string;
}

interface UpiQrPaymentModalProps {
  visible: boolean;
  orders: UpiQrOrderInfo[];
  onDonePendingVerification: (txnRef: string) => void;
  onCancel: () => void;
}

const STATUS_META: Record<
  UpiPaymentLifecycleState,
  { label: string; bg: string; fg: string; hint: string }
> = {
  PENDING: {
    label: 'PENDING',
    bg: '#F1F5F9',
    fg: '#334155',
    hint: 'Ready to scan with any UPI app.',
  },
  PAYMENT_INITIATED: {
    label: 'PAYMENT INITIATED',
    bg: '#EFF6FF',
    fg: '#1D4ED8',
    hint: 'Complete payment in your UPI app. Returning here does not verify payment automatically.',
  },
  PAYMENT_VERIFICATION: {
    label: 'PAYMENT VERIFICATION PENDING',
    bg: '#FEF3C7',
    fg: '#92400E',
    hint: 'We have not received automated bank confirmation yet. Your order remains pending verification — do not pay twice.',
  },
  PAID: {
    label: 'PAID',
    bg: '#DCFCE7',
    fg: '#166534',
    hint: 'Verified payment received.',
  },
  FAILED: {
    label: 'FAILED',
    bg: '#FEE2E2',
    fg: '#991B1B',
    hint: 'Payment did not complete. You may regenerate a new QR to retry.',
  },
  EXPIRED: {
    label: 'QR EXPIRED',
    bg: '#FEE2E2',
    fg: '#991B1B',
    hint: 'This QR code has expired. Generate a fresh QR code before paying.',
  },
};

export function UpiQrPaymentModal({
  visible,
  orders,
  onDonePendingVerification,
  onCancel,
}: UpiQrPaymentModalProps) {
  const totalAmount = useMemo(
    () => Number(orders.reduce((sum, o) => sum + Number(o.amount || 0), 0).toFixed(2)),
    [orders],
  );
  const orderLabel = useMemo(() => {
    if (orders.length === 1) return orders[0].orderNumber;
    return `${orders.length} Orders (${orders.map((o) => o.orderNumber).join(', ')})`;
  }, [orders]);
  const primaryRef = orders[0]?.orderNumber || 'RIVO';

  const [txnRef, setTxnRef] = useState<string>('');
  const [expiresAtMs, setExpiresAtMs] = useState<number>(0);
  const [secondsLeft, setSecondsLeft] = useState<number>(UPI_QR_EXPIRY_SECONDS);
  const [lifecycle, setLifecycle] = useState<UpiPaymentLifecycleState>('PENDING');
  const [copied, setCopied] = useState(false);

  const startFreshAttempt = () => {
    const freshRef = generateUpiTransactionRef(primaryRef);
    setTxnRef(freshRef);
    setExpiresAtMs(Date.now() + UPI_QR_EXPIRY_SECONDS * 1000);
    setSecondsLeft(UPI_QR_EXPIRY_SECONDS);
    setLifecycle('PENDING');
    setCopied(false);
  };

  useEffect(() => {
    if (visible && orders.length > 0) {
      startFreshAttempt();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, primaryRef]);

  // Accurate countdown that survives app backgrounding/resuming
  useEffect(() => {
    if (!visible || !expiresAtMs) return;

    const tick = () => {
      const remaining = Math.max(0, Math.ceil((expiresAtMs - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (remaining === 0) {
        setLifecycle((prev) => (prev === 'PAYMENT_VERIFICATION' ? prev : 'EXPIRED'));
      }
    };

    tick();
    const interval = setInterval(tick, 1000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') tick();
    });

    return () => {
      clearInterval(interval);
      sub.remove();
    };
  }, [visible, expiresAtMs]);

  const upiUri = useMemo(() => {
    if (!txnRef || totalAmount <= 0) return '';
    try {
      return buildUpiPaymentUri({
        payeeVpa: RIVO_UPI_ID,
        payeeName: RIVO_PAYEE_NAME,
        amount: totalAmount,
        orderNote: `RivoCity ${primaryRef}`,
        txnRef,
      });
    } catch {
      return '';
    }
  }, [txnRef, totalAmount, primaryRef]);

  const handleCopyUpi = async () => {
    await Clipboard.setStringAsync(RIVO_UPI_ID);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleOpenUpiApp = async () => {
    if (!upiUri || lifecycle === 'EXPIRED') return;
    try {
      const canOpen = await Linking.canOpenURL(upiUri);
      if (!canOpen) {
        Alert.alert(
          'No UPI App Detected',
          'Scan the QR code from Google Pay, PhonePe, or Paytm on another device, or copy the UPI ID below.',
        );
        return;
      }
      setLifecycle('PAYMENT_INITIATED');
      await Linking.openURL(upiUri);
    } catch {
      Alert.alert('Unable to Open UPI App', 'Please scan the QR code or copy the UPI ID manually.');
    }
  };

  const handleRequestVerification = () => {
    // SECURITY: Never mark paid client-side. Always keep pending server/admin verification.
    setLifecycle('PAYMENT_VERIFICATION');
    onDonePendingVerification(txnRef);
  };

  const handleCancelPress = () => {
    Alert.alert(
      'Cancel Payment View?',
      'Your order stays saved as pending (unpaid) until verified or cancelled from your Orders screen. No duplicate order will be created.',
      [
        { text: 'Keep Open', style: 'cancel' },
        { text: 'Close', style: 'destructive', onPress: onCancel },
      ],
    );
  };

  const statusMeta = STATUS_META[lifecycle];
  const isExpired = lifecycle === 'EXPIRED';

  return (
    <Modal visible={visible} animationType="slide" transparent>
      <View style={styles.overlay}>
        <View style={styles.sheet}>
          <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
            {/* Brand Header */}
            <View style={styles.headerRow}>
              <View>
                <Text style={styles.brandText}>
                  Rivo<Text style={styles.brandAccent}>City</Text>
                </Text>
                <Text style={styles.headerSub}>Dynamic UPI QR Payment</Text>
              </View>
              <Pressable onPress={handleCancelPress} accessibilityLabel="Close payment modal" style={styles.closeBtn}>
                <Ionicons name="close" size={22} color="#0D0D0D" />
              </Pressable>
            </View>

            {/* Status Pill */}
            <View style={[styles.statusBanner, { backgroundColor: statusMeta.bg }]}>
              <Text style={[styles.statusLabel, { color: statusMeta.fg }]}>{statusMeta.label}</Text>
              <Text style={[styles.statusHint, { color: statusMeta.fg }]}>{statusMeta.hint}</Text>
            </View>

            {/* Amount & Order */}
            <View style={styles.summaryBox}>
              <Text style={styles.orderRef} numberOfLines={2}>
                {orderLabel}
              </Text>
              <Text style={styles.amount}>₹{totalAmount.toFixed(2)}</Text>
              <Text style={styles.txnRefText}>Ref: {txnRef || '—'}</Text>
            </View>

            {/* QR Area */}
            <View style={styles.qrCard}>
              {isExpired || !upiUri ? (
                <View style={styles.expiredBox}>
                  <Ionicons name="time-outline" size={40} color="#DC2626" />
                  <Text style={styles.expiredTitle}>QR Code Expired</Text>
                  <Text style={styles.expiredSub}>
                    Do not scan an outdated QR. Generate a new code with a fresh reference.
                  </Text>
                  <Pressable onPress={startFreshAttempt} style={styles.regenBtn}>
                    <Text style={styles.regenBtnText}>Generate Fresh QR</Text>
                  </Pressable>
                </View>
              ) : (
                <>
                  <QRCode value={upiUri} size={200} color="#0D0D0D" backgroundColor="#FFFFFF" />
                  <View style={styles.timerRow}>
                    <Ionicons name="timer-outline" size={16} color="#475569" />
                    <Text style={styles.timerText}>Expires in {formatCountdown(secondsLeft)}</Text>
                  </View>
                </>
              )}
            </View>

            {/* UPI ID + Copy */}
            <View style={styles.upiRow}>
              <View style={styles.upiInfo}>
                <Text style={styles.upiLabel}>UPI ID</Text>
                <Text style={styles.upiValue} selectable>
                  {RIVO_UPI_ID}
                </Text>
              </View>
              <Pressable onPress={() => void handleCopyUpi()} style={styles.copyBtn}>
                <Ionicons name={copied ? 'checkmark' : 'copy-outline'} size={16} color="#FFFFFF" />
                <Text style={styles.copyBtnText}>{copied ? 'Copied' : 'Copy'}</Text>
              </Pressable>
            </View>

            {/* Instructions */}
            <View style={styles.instructionsBox}>
              <Text style={styles.instructionsTitle}>Payment Instructions</Text>
              <Text style={styles.instructionLine}>
                1. Scan the QR code using Google Pay, PhonePe, Paytm, or any UPI app.
              </Text>
              <Text style={styles.instructionLine}>
                2. Confirm the recipient is <Text style={styles.bold}>RivoCity</Text> and the exact amount is{' '}
                <Text style={styles.bold}>₹{totalAmount.toFixed(2)}</Text>.
              </Text>
              <Text style={styles.instructionLine}>
                3. Do not pay twice if your payment is processing. Return here to request verification.
              </Text>
            </View>

            {/* Actions */}
            {!isExpired && (
              <Pressable onPress={() => void handleOpenUpiApp()} style={styles.openUpiBtn}>
                <Ionicons name="phone-portrait-outline" size={18} color="#FFFFFF" />
                <Text style={styles.openUpiBtnText}>Open UPI App</Text>
              </Pressable>
            )}

            <Pressable onPress={handleRequestVerification} style={styles.verifyBtn}>
              <Text style={styles.verifyBtnText}>I&apos;ve Paid — Keep Pending Verification</Text>
            </Pressable>

            <Pressable onPress={handleCancelPress} style={styles.cancelBtn}>
              <Text style={styles.cancelBtnText}>Cancel Payment</Text>
            </Pressable>

            <Text style={styles.honestyFootnote}>
              Security note: Automated NPCI/bank verification is not yet connected. Orders paid via
              UPI QR remain marked <Text style={styles.bold}>pending</Text> until verified by RivoCity.
            </Text>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(13, 13, 13, 0.6)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '92%',
  },
  content: {
    padding: 20,
    paddingBottom: 32,
    gap: 14,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  brandText: {
    fontSize: 22,
    fontWeight: '800',
    color: '#0D0D0D',
  },
  brandAccent: {
    color: '#2ECC71',
  },
  headerSub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusBanner: {
    borderRadius: 12,
    padding: 12,
    gap: 4,
  },
  statusLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  statusHint: {
    fontSize: 12,
    lineHeight: 17,
  },
  summaryBox: {
    alignItems: 'center',
    paddingVertical: 6,
  },
  orderRef: {
    fontSize: 13,
    fontWeight: '600',
    color: '#475569',
    textAlign: 'center',
  },
  amount: {
    fontSize: 34,
    fontWeight: '900',
    color: '#0D0D0D',
    marginTop: 4,
  },
  txnRefText: {
    fontSize: 11,
    color: '#64748B',
    fontFamily: 'monospace',
    marginTop: 2,
  },
  qrCard: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 20,
    padding: 20,
    gap: 12,
  },
  timerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  timerText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
  expiredBox: {
    alignItems: 'center',
    paddingVertical: 16,
    gap: 8,
  },
  expiredTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#991B1B',
  },
  expiredSub: {
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
    paddingHorizontal: 12,
  },
  regenBtn: {
    marginTop: 6,
    backgroundColor: '#0D0D0D',
    borderRadius: 12,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  regenBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  upiRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 10,
  },
  upiInfo: {
    flex: 1,
  },
  upiLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#64748B',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  upiValue: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0D0D0D',
    marginTop: 2,
  },
  copyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#0D0D0D',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  copyBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  instructionsBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 12,
    gap: 5,
  },
  instructionsTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: '#0D0D0D',
    marginBottom: 2,
  },
  instructionLine: {
    fontSize: 12,
    color: '#475569',
    lineHeight: 17,
  },
  bold: {
    fontWeight: '700',
    color: '#0D0D0D',
  },
  openUpiBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#2ECC71',
    borderRadius: 14,
    paddingVertical: 14,
  },
  openUpiBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  verifyBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0D0D0D',
    borderRadius: 14,
    paddingVertical: 14,
  },
  verifyBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  cancelBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    paddingVertical: 12,
  },
  cancelBtnText: {
    color: '#64748B',
    fontSize: 13,
    fontWeight: '700',
  },
  honestyFootnote: {
    fontSize: 11,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 16,
  },
});
