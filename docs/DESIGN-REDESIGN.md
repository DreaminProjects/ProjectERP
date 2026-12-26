# ProjectERP redesign brief (2026-12-27)

Krishna: simple clean colors, senior UI/UX quality, landing through every app
page, Maze 21 UX laws. References: Linear (restraint, keyboard-first calm),
Stripe (hierarchy, tabular numbers), Ramp/Mercury (finance trust, green accent,
dense-but-readable tables), Notion (neutral surfaces), Vercel (black/white
confidence), Attio (clean CRM tables/forms).

## System
- Palette: warm neutral base #FAFAF9, surface #FFFFFF, ink #1C1917,
  secondary #57534E, muted #78716C (AA), line #E7E5E4. ONE accent: deep green
  #166534 (hover #14532D, soft #F0FDF4). Semantic only: danger #B42318,
  warning #B54708, success = accent green, info = ink. No purple, no gradients,
  no glows, no glass.
- Type: Inter/system, scale 11/12/13.5/14/16/20/28/40, tight headings,
  tabular numerals for money.
- Space: 4px base. Radii 6/8/12. One shadow for popovers only; cards = border.
- Targets ≥40px, focus ring green, sidebar light neutral (not dark block),
  active nav = soft green pill, tables: 12px uppercase muted headers, row
  hover, right-aligned money.

## 21 laws mapping
Jakob familiar SaaS layout; Hick one primary action/page, grouped nav;
Fitts 40-44px targets; Miller nav chunked 3 groups; Von Restorff single green
CTA; Aesthetic-Usability restraint; Doherty skeletons/busy/toast;
Peak-End success toast + honest errors; Serial Position Overview first,
Settings last; Proximity/Similarity/Common Region card+form grouping;
Postel forgiving inputs/plain errors; Tesler confirm-before-post absorbs
complexity; Zeigarnik/Goal-Gradient setup checklist; Parkinson short forms,
defaults (today, 8h attendance); Pareto overview surfaces 20% used daily;
Occam remove decoration; Law of Prägnanz simple shapes; Uniform Connectedness
borders group records; Closure/Continuity table rhythm; Figure-Ground modal/
assistant elevation only; Selective Attention muted chrome, content first.
