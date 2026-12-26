/**
 * Inline validation for the money forms (sale / purchase / document lines).
 * Pure functions so the rules are unit-tested once and reused by every form;
 * the UI renders results with FieldError + aria-invalid/aria-describedby.
 * Postel: forgiving about format (trim, decimals), strict about meaning
 * (quantity must be > 0, rate must be present and >= 0, party required).
 */

export interface MoneyLineInput {
  productId?: string;
  productName?: string;
  quantity: string;
  unitPriceNpr: string;
}

export interface MoneyFormErrors {
  party?: string;
  /** Per-line errors keyed `${index}.quantity` / `${index}.rate` / `${index}.product`. */
  lines: Record<string, string>;
  paidNpr?: string;
}

const DECIMAL = /^(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,4})?$/;
const MONEY = /^(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?$/;

export function validateQuantity(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return 'Enter a quantity greater than 0.';
  if (!DECIMAL.test(trimmed) || Number(trimmed) <= 0) return 'Quantity must be greater than 0.';
  return '';
}

export function validateRate(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return 'Enter a rate (0 is allowed for a free item).';
  if (!MONEY.test(trimmed) || Number(trimmed) < 0) return 'Rate must be 0 or more, with up to two decimals.';
  return '';
}

export function validatePaidAmount(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return 'Enter how much was paid now (0 if nothing was paid).';
  if (!MONEY.test(trimmed) || Number(trimmed) < 0) return 'Paid amount must be 0 or more.';
  return '';
}

export function validateMoneyForm(input: {
  lines: MoneyLineInput[];
  partyRequired: boolean;
  partySelected: boolean;
  partyLabel?: string;
  productRequired?: boolean;
  paidNpr?: string;
}): MoneyFormErrors {
  const errors: MoneyFormErrors = { lines: {} };
  if (input.partyRequired && !input.partySelected) {
    errors.party = `Select a ${input.partyLabel ?? 'party'} or add a new ${input.partyLabel ?? 'party'} contact.`;
  }
  if (input.lines.length === 0) {
    errors.lines['0.quantity'] = 'Add at least one item line.';
  }
  input.lines.forEach((line, index) => {
    if (input.productRequired && !line.productId && !line.productName?.trim()) {
      errors.lines[`${index}.product`] = 'Select a product for this line.';
    }
    const quantity = validateQuantity(line.quantity);
    if (quantity) errors.lines[`${index}.quantity`] = quantity;
    const rate = validateRate(line.unitPriceNpr);
    if (rate) errors.lines[`${index}.rate`] = rate;
  });
  if (input.paidNpr !== undefined) {
    const paid = validatePaidAmount(input.paidNpr);
    if (paid) errors.paidNpr = paid;
  }
  return errors;
}

export function hasMoneyFormErrors(errors: MoneyFormErrors): boolean {
  return Boolean(errors.party || errors.paidNpr || Object.keys(errors.lines).length > 0);
}

/** First invalid field id, for moving focus to the problem (in form order). */
export function firstInvalidFieldId(errors: MoneyFormErrors, prefix: string): string | null {
  if (errors.party) return `${prefix}-party`;
  const lineKeys = Object.keys(errors.lines).sort((a, b) => {
    const [aIndex, aField] = a.split('.');
    const [bIndex, bField] = b.split('.');
    const order = { product: 0, quantity: 1, rate: 2 } as Record<string, number>;
    return Number(aIndex) - Number(bIndex) || (order[aField] ?? 9) - (order[bField] ?? 9);
  });
  if (lineKeys.length > 0) {
    const [index, field] = lineKeys[0].split('.');
    return `${prefix}-line-${index}-${field}`;
  }
  if (errors.paidNpr) return `${prefix}-paid`;
  return null;
}
