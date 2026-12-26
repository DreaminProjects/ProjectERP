import { softvisoryLogoUrl as logoUrl } from './brand-logo-data';

/**
 * Krishna's supplied Softvisory logo, used exactly as supplied.
 * Only placement/background/sizing change here — never redesign, recolor
 * or crop the artwork. The banner has a white background, so it sits on
 * white/near-white surfaces.
 */
export function BrandLogo({ className = '' }: { className?: string }) {
  return (
    <img
      className={`brand-logo ${className}`}
      src={logoUrl}
      alt="Softvisory — Innovate, Build, Grow"
    />
  );
}
