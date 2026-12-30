import { useId } from 'react';

/**
 * Softvisory logo as inline SVG, redrawn faithfully from Krishna's supplied
 * banner (Softvisory_Green_Tech_Logo_Banner.png): gradient S ribbon mark,
 * divider, two-tone wordmark, green swoosh with pixel squares, and the
 * "Innovate • Build • Grow" tagline. Same artwork, colours and proportions —
 * vector so it stays sharp at any size, transparent background.
 */
export function BrandLogo({ className = '' }: { className?: string }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const mark = `sv-mark-${uid}`;
  const bright = `sv-bright-${uid}`;
  return (
    <svg
      className={`brand-logo ${className}`}
      viewBox="0 0 680 215"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="Softvisory — Innovate, Build, Grow"
    >
      <defs>
        <linearGradient id={mark} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#06333a" />
          <stop offset=".55" stopColor="#065f46" />
          <stop offset="1" stopColor="#16a34a" />
        </linearGradient>
        <linearGradient id={bright} x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#0a9b2e" />
          <stop offset="1" stopColor="#3ddc4e" />
        </linearGradient>
      </defs>
      {/* S ribbon mark */}
      <path d="M54 42 C34 56 26 84 38 106 C48 123 68 132 94 139 L136 150 C154 155 165 144 165 124 L165 104 L100 74 C76 63 61 54 54 42Z" fill={`url(#${mark})`} />
      <path d="M62 64 L103 23 Q111 15 123 21 L155 39 Q164 44 164 55 L164 94 L105 57 Q97 52 89 59 L75 71 Q67 68 62 64Z" fill={`url(#${bright})`} />
      <path d="M32 116 L83 151 Q91 156 99 149 L113 137 Q121 141 123 151 C125 172 107 191 87 197 L57 187 Q33 179 32 154Z" fill={`url(#${bright})`} />
      <rect x="186" y="34" width="3" height="140" fill="#9aa5a1" />
      {/* Swoosh + pixel squares */}
      <path d="M398 76 C478 34 562 22 604 36 C628 44 636 64 628 92 C614 60 576 45 518 49 C472 52 428 63 398 76Z" fill="#0a9b2e" />
      <rect x="632" y="30" width="17" height="17" fill="#0a9b2e" />
      <rect x="655" y="14" width="13" height="13" fill="#3ddc4e" />
      <rect x="632" y="53" width="17" height="17" fill="#0a9b2e" />
      <rect x="659" y="40" width="13" height="13" fill="#0a9b2e" />
      <text x="212" y="132" fontFamily="'Manrope Variable', ui-sans-serif, system-ui, sans-serif" fontSize="82" fontWeight="800" letterSpacing="-2">
        <tspan fill="#06333a">Soft</tspan><tspan fill="#0a9b2e">visory</tspan>
      </text>
      <rect x="216" y="162" width="44" height="3" fill="#0a9b2e" />
      <text x="272" y="171" fontFamily="'Manrope Variable', ui-sans-serif, system-ui, sans-serif" fontSize="21" fontWeight="600" letterSpacing="1.5" fill="#06333a">
        Innovate&#8195;<tspan fill="#0a9b2e">●</tspan>&#8195;Build&#8195;<tspan fill="#0a9b2e">●</tspan>&#8195;Grow
      </text>
      <rect x="618" y="162" width="38" height="3" fill="#0a9b2e" />
    </svg>
  );
}
