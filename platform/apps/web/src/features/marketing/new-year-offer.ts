/**
 * Limited New Year offer shown on the public landing and trial pages.
 * Regular plan prices still come from the billing plans API; this only
 * derives the advertised first-three-months offer price.
 */
export const NEW_YEAR_OFFER = {
  badge: 'New Year Offer · 50% off',
  headline: 'Limited New Year offer: 50% off all plans',
  terms: '15-day free trial, then 50% off for your first 3 months. Setup is free.',
} as const;

export function newYearOfferPrice(regularMonthlyPriceNpr: string): number | null {
  const regular = Number(regularMonthlyPriceNpr);
  if (!Number.isFinite(regular) || regular <= 0) return null;
  return Math.round(regular / 2);
}
