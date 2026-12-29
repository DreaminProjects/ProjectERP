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

/**
 * Trial-request validation. Messages mirror the backend DTO/service wording
 * so the user hears one voice whether frontend or server catches it.
 * Hints (what to type, shown BEFORE typing) live beside the fields.
 */
export interface TrialFormValues {
  companyName: string;
  companyDomain: string;
  businessType: string;
  location: string;
  expectedMonthlySalesNpr: string;
  ownerName: string;
  ownerEmail: string;
  planCode: string;
}

export type TrialFieldErrors = Partial<Record<keyof TrialFormValues, string>>;

const DOMAIN_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Same normalisation the backend applies before checking the domain. */
export function normalizeDomain(value: string): string {
  return value.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
}

export function validateTrialForm(values: TrialFormValues): TrialFieldErrors {
  const errors: TrialFieldErrors = {};
  if (values.companyName.trim().length < 2) {
    errors.companyName = 'Enter your business name (at least 2 characters), e.g. Daunne Furniture.';
  }
  const domain = normalizeDomain(values.companyDomain);
  if (domain && !DOMAIN_PATTERN.test(domain)) {
    errors.companyDomain = 'Enter a valid company domain or leave it blank.';
  }
  if (!['furniture', 'tiles_marble', 'hardware'].includes(values.businessType)) {
    errors.businessType = 'Choose your business type.';
  }
  if (!values.location.trim()) errors.location = 'Enter your location, e.g. Kawasoti-4.';
  // Commas are forgiven (5,00,000 style); the value sent is digits only.
  const sales = values.expectedMonthlySalesNpr.trim().replace(/,/g, '');
  if (sales && !MONEY.test(sales)) {
    errors.expectedMonthlySalesNpr = 'Enter numbers only, e.g. 500000 — or leave it blank.';
  }
  if (!values.ownerName.trim()) errors.ownerName = 'Enter the owner’s full name, e.g. Ram Gaire.';
  if (!EMAIL_PATTERN.test(values.ownerEmail.trim())) {
    errors.ownerEmail = 'Enter a valid email address, e.g. owner@business.com.';
  }
  if (!values.planCode) errors.planCode = 'Choose a plan to continue.';
  return errors;
}

/** Plain message for a native-validity failure — used by the global guard so
 *  no form ever shows the browser's own tooltip ("Please match the format…"). */
export function plainValidityMessage(
  field: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
): string {
  const label = field.labels?.[0]?.textContent?.replace(/\s+/g, ' ').trim()
    || field.getAttribute('aria-label') || field.name || 'This field';
  const name = label.replace(/\(optional\)/i, '').trim();
  if (field.validity.valueMissing) return `${name} is required — please fill it in.`;
  if (field.validity.typeMismatch && field.type === 'email') {
    return 'Enter a valid email address, e.g. owner@business.com.';
  }
  if (field.validity.patternMismatch) return `${name}: check the format shown under the field and try again.`;
  if (field.validity.tooShort) return `${name} is too short.`;
  if (field.validity.rangeUnderflow || field.validity.rangeOverflow) {
    return `${name} is outside the allowed range.`;
  }
  return `${name}: please check this value and try again.`;
}
