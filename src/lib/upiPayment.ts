// Dynamic UPI QR payment helper for RivoCity Customer checkout.
// SECURITY NOTE:
// Generating a UPI QR URI or returning from an external UPI app NEVER confirms payment.
// Client-side code must NEVER mark an order or payment row as 'paid'.

export const RIVO_UPI_ID = 'atharvavedpanditrao-1@okicici';
export const RIVO_PAYEE_NAME = 'RivoCity';
export const RIVO_CURRENCY = 'INR';
export const UPI_QR_EXPIRY_SECONDS = 10 * 60; // 10 minutes per QR attempt

export type UpiPaymentLifecycleState =
  | 'PENDING'
  | 'PAYMENT_INITIATED'
  | 'PAYMENT_VERIFICATION'
  | 'PAID'
  | 'FAILED'
  | 'EXPIRED';

export interface BuildUpiUriParams {
  payeeVpa?: string;
  payeeName?: string;
  amount: number;
  orderNote: string;
  txnRef: string;
}

/**
 * Generates a unique transaction reference (`tr`) for every payment attempt.
 * Keeps characters strictly alphanumeric + hyphen for maximum UPI app compatibility.
 */
export function generateUpiTransactionRef(orderReference: string): string {
  const cleanOrder = String(orderReference || 'ORDER')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .slice(0, 12);
  const ts = Date.now().toString(36).toUpperCase();
  const rand = Math.floor(Math.random() * 0xfffff)
    .toString(16)
    .toUpperCase()
    .padStart(5, '0');
  // Standard UPI tr max length is typically 35 chars
  return `RIVO${cleanOrder}${ts}${rand}`.slice(0, 35);
}

/**
 * Formats an exact INR amount string required by NPCI UPI URI spec (2 decimals).
 */
export function formatUpiAmount(amount: number): string {
  const numeric = Number(amount);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    throw new Error('UPI payment amount must be a positive number.');
  }
  return numeric.toFixed(2);
}

/**
 * Builds a standard NPCI UPI intent URI:
 * upi://pay?pa=...&pn=...&am=...&cu=INR&tn=...&tr=...
 */
export function buildUpiPaymentUri(params: BuildUpiUriParams): string {
  const pa = (params.payeeVpa || RIVO_UPI_ID).trim();
  const pn = (params.payeeName || RIVO_PAYEE_NAME).trim();
  const am = formatUpiAmount(params.amount);
  const tn = params.orderNote.trim().slice(0, 50) || 'RivoCity Order';
  const tr = params.txnRef.trim().replace(/[^A-Za-z0-9-]/g, '').slice(0, 35);

  if (!pa || !pa.includes('@')) {
    throw new Error('Invalid payee UPI ID.');
  }
  if (!tr) {
    throw new Error('A unique transaction reference (tr) is required.');
  }

  const query = [
    `pa=${encodeURIComponent(pa)}`,
    `pn=${encodeURIComponent(pn)}`,
    `am=${encodeURIComponent(am)}`,
    `cu=${RIVO_CURRENCY}`,
    `tn=${encodeURIComponent(tn)}`,
    `tr=${encodeURIComponent(tr)}`,
  ].join('&');

  return `upi://pay?${query}`;
}

export function formatCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
