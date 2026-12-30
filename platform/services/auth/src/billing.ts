export const BILLING_FEATURES = [
  'inventory',
  'sales',
  'purchases',
  'attendance',
  'staff_payments',
  'accounting',
  'customer_credit',
  'crm_pipeline',
  'supplier_credit',
  'furniture_workshop',
  'tile_calculator',
  'hardware_units',
  'business_reports',
  'ai_chatbot',
  'bill_scanning',
  'ocr',
  'voice_assistant',
  'ai_record_drafts',
] as const;

export type BillingFeature = typeof BILLING_FEATURES[number];
export type DiscountType = 'fixed' | 'percentage';
export type ReceiptContentType = 'image/jpeg' | 'image/png' | 'application/pdf';

export function isBillingFeature(value: unknown): value is BillingFeature {
  return typeof value === 'string' && (BILLING_FEATURES as readonly string[]).includes(value);
}

export function isDecimalAmount(value: unknown): value is string | number {
  return (
    (typeof value === 'string' || typeof value === 'number') &&
    /^\d{1,10}(?:\.\d{1,2})?$/.test(String(value))
  );
}

export function matchesReceiptType(bytes: Uint8Array, contentType: ReceiptContentType): boolean {
  const signature = contentType === 'image/jpeg'
    ? [0xff, 0xd8, 0xff]
    : contentType === 'image/png'
      ? [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
      : [0x25, 0x50, 0x44, 0x46, 0x2d];
  return bytes.length >= signature.length && signature.every((byte, index) => bytes[index] === byte);
}

export function compareDecimalAmounts(left: string | number, right: string | number): -1 | 0 | 1 {
  const leftCents = toCents(left);
  const rightCents = toCents(right);
  return leftCents < rightCents ? -1 : leftCents > rightCents ? 1 : 0;
}

export function calculateDiscount(
  amount: string | number,
  discountType: DiscountType | null,
  discountValue: string | number | null,
): { discount: string; payable: string } {
  const amountCents = toCents(amount);
  if (discountType === null || discountValue === null) {
    return { discount: '0.00', payable: formatCents(amountCents) };
  }

  const value = toCents(discountValue);
  const rawDiscountCents = discountType === 'fixed'
    ? value
    : (amountCents * value + 5000n) / 10000n;
  const discountCents = rawDiscountCents > amountCents ? amountCents : rawDiscountCents;

  return {
    discount: formatCents(discountCents),
    payable: formatCents(amountCents - discountCents),
  };
}

export function calculateNewYearOffer(amount: string | number): { discount: string; payable: string } {
  const amountCents = toCents(amount);
  // Advertised offer prices are whole rupees: 499 -> 250, 999 -> 500, 1999 -> 1000.
  const payableCents = ((amountCents + 100n) / 200n) * 100n;
  const cappedPayableCents = payableCents > amountCents ? amountCents : payableCents;
  return {
    discount: formatCents(amountCents - cappedPayableCents),
    payable: formatCents(cappedPayableCents),
  };
}

function toCents(value: string | number): bigint {
  const normalized = String(value);
  if (!isDecimalAmount(normalized)) {
    throw new Error('Amount must be a non-negative decimal with at most two fractional digits.');
  }
  const [whole, fraction = ''] = normalized.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

function formatCents(value: bigint): string {
  return `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;
}
