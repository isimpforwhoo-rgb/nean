import { getSupabase } from './supabase.js';
import { normalizeMime, hashString, pickInitials } from './utils.js';

/* ------------------------------------------------------------------ */
/* Filters (stored per post_media row, applied on display)            */
/* ------------------------------------------------------------------ */
export const FILTERS = [
  { id: 'none', name: 'Original', css: 'none' },
  { id: 'lavender', name: 'Lavender', css: 'sepia(0.22) hue-rotate(215deg) saturate(1.55) contrast(1.02) brightness(1.04)' },
  { id: 'dream', name: 'Dream', css: 'brightness(1.08) contrast(0.9) saturate(1.3) hue-rotate(320deg)' },
  { id: 'golden', name: 'Golden', css: 'sepia(0.42) saturate(1.45) contrast(1.05) brightness(1.04)' },
  { id: 'cool', name: 'Cool', css: 'saturate(1.15) contrast(1.06) brightness(1.03) hue-rotate(-10deg)' },
  { id: 'vintage', name: 'Vintage', css: 'sepia(0.5) contrast(0.9) saturate(0.85) brightness(1.05)' },
  { id: 'mono', name: 'Mono', css: 'grayscale(1) contrast(1.08) brightness(1.02)' },
  { id: 'vivid', name: 'Vivid', css: 'saturate(1.75) contrast(1.12) brightness(1.02)' }
];

export function filterCss(id) {
  return (FILTERS.find((f) => f.id === id) || FILTERS[0]).css;
}

export const LIMITS = {
  imagePost: 15 * 1024 * 1024,
  videoPost: 100 * 1024 * 1024,
  videoPostSec: 60,
  imageChat: 15 * 1024 * 1024,
  videoChat: 50 * 1024 * 1024,
  videoChatSec: 180,
  avatar: 5 * 1024 * 1024,
  audioChat: 25 * 1024 * 1024
};

/* ------------------------------------------------------------------ */
/* Demo artwork + avatars (inline SVG data URIs, no network needed)    */
/* ------------------------------------------------------------------ */
const svgUri = (svg) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.replace(/\s{2,}/g, ' ').trim());

const DEMO_NAMES = { mia: 'Mia Luna', noah: 'Noah Wren', iris: 'Iris Bloom', theo: 'Theo Kite' };
const AVATAR_GRADIENTS = [
  ['#f472b6', '#a855f7'], ['#38bdf8', '#6366f1'], ['#fb923c', '#ec4899'],
  ['#34d399', '#0ea5e9'], ['#f59e0b', '#ef4444'], ['#8b5cf6', '#06b6d4']
];

export function gradientFor(seed) {
  const g = AVATAR_GRADIENTS[hashString(seed || 'papillon') % AVATAR_GRADIENTS.length];
  return `linear-gradient(135deg, ${g[0]}, ${g[1]})`;
}

export function demoAvatar(key) {
  const name = DEMO_NAMES[key] || String(key || '?');
  const g = AVATAR_GRADIENTS[(hashString(key) % AVATAR_GRADIENTS.length)];
  const initials = pickInitials(name);
  return svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${g[0]}"/><stop offset="1" stop-color="${g[1]}"/></linearGradient></defs>
    <rect width="160" height="160" fill="url(#g)"/>
    <circle cx="128" cy="28" r="46" fill="#fff" opacity=".14"/>
    <circle cx="24" cy="140" r="40" fill="#fff" opacity=".10"/>
    <text x="80" y="98" text-anchor="middle" font-family="system-ui,Segoe UI,Arial" font-weight="700" font-size="58" fill="#fff">${initials}</text>
  </svg>`);
}

const ART = {
  sunset: () => svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800">
    <defs>
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2e1065"/><stop offset=".34" stop-color="#7c3aed"/><stop offset=".6" stop-color="#f472b6"/><stop offset=".82" stop-color="#fdba74"/><stop offset="1" stop-color="#fde68a"/></linearGradient>
      <linearGradient id="far" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5b21b6"/><stop offset="1" stop-color="#1e1b4b"/></linearGradient>
      <radialGradient id="glow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff7ed" stop-opacity=".9"/><stop offset="1" stop-color="#fde68a" stop-opacity="0"/></radialGradient>
    </defs>
    <rect width="800" height="800" fill="url(#sky)"/>
    <circle cx="400" cy="540" r="250" fill="url(#glow)"/>
    <circle cx="400" cy="540" r="112" fill="#fff7ed"/>
    <path d="M0 600 L140 470 L250 560 L390 420 L520 570 L650 470 L800 590 L800 800 L0 800 Z" fill="url(#far)" opacity=".9"/>
    <path d="M0 665 L120 600 L250 668 L390 585 L540 685 L690 600 L800 668 L800 800 L0 800 Z" fill="#1e1b4b"/>
    <path d="M0 720 Q200 690 400 720 T800 715 L800 800 L0 800 Z" fill="#0f0a2e"/>
    <g fill="#1e1b4b"><path d="M210 250 q11 -13 22 0 q11 -13 22 0 q-11 11 -22 6 q-11 5 -22 -6z"/><path d="M540 215 q9 -11 18 0 q9 -11 18 0 q-9 9 -18 5 q-9 4 -18 -5z"/><path d="M610 300 q6 -8 12 0 q6 -8 12 0 q-6 6 -12 4 q-6 2 -12 -4z"/></g>
    <g fill="#fde68a" opacity=".8"><circle cx="120" cy="120" r="2.5"/><circle cx="250" cy="70" r="2"/><circle cx="660" cy="90" r="2.5"/><circle cx="700" cy="180" r="1.8"/><circle cx="90" cy="220" r="1.8"/></g>
  </svg>`),

  coffee: () => svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800">
    <defs>
      <radialGradient id="bg" cx=".5" cy=".45" r=".8"><stop offset="0" stop-color="#f7ead8"/><stop offset="1" stop-color="#e2c9a8"/></radialGradient>
      <linearGradient id="cup" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fffaf2"/><stop offset="1" stop-color="#e9d8c2"/></linearGradient>
      <radialGradient id="latte" cx=".45" cy=".4" r=".65"><stop offset="0" stop-color="#c58f5c"/><stop offset="1" stop-color="#8b5a2b"/></radialGradient>
    </defs>
    <rect width="800" height="800" fill="url(#bg)"/>
    <path d="M0 0 H340 Q260 120 0 180 Z" fill="#d9bf9d" opacity=".6"/>
    <circle cx="400" cy="420" r="270" fill="#000" opacity=".08"/>
    <circle cx="400" cy="405" r="262" fill="#fffaf3"/>
    <circle cx="400" cy="405" r="205" fill="url(#cup)"/>
    <circle cx="400" cy="405" r="166" fill="url(#latte)"/>
    <g fill="#f7e6cf" opacity=".92">
      <path d="M400 330 C 360 372, 350 420, 400 470 C 450 420, 440 372, 400 330 Z"/>
      <path d="M400 352 C 380 380, 376 408, 400 436 C 424 408, 420 380, 400 352 Z" fill="#b07b4a"/>
      <path d="M400 374 C 390 390, 388 404, 400 418 C 412 404, 410 390, 400 374 Z" fill="#f7e6cf"/>
      <path d="M400 486 q -26 -16 -52 -6 q 22 26 52 14 z"/>
      <path d="M400 486 q 26 -16 52 -6 q -22 26 -52 14 z"/>
    </g>
    <g transform="rotate(28 640 560)"><rect x="590" y="548" width="170" height="22" rx="11" fill="#c9b8a6"/><ellipse cx="760" cy="559" rx="34" ry="24" fill="#d8c8b6"/></g>
    <g fill="#5b3a1e"><ellipse cx="150" cy="600" rx="26" ry="17" transform="rotate(-25 150 600)"/><path d="M132 588 q20 10 36 24" stroke="#9a6b3f" stroke-width="4" fill="none"/><ellipse cx="110" cy="660" rx="24" ry="16" transform="rotate(15 110 660)"/><path d="M92 668 q22 -12 40 -4" stroke="#9a6b3f" stroke-width="4" fill="none"/><ellipse cx="200" cy="670" rx="22" ry="15" transform="rotate(40 200 670)"/></g>
    <g fill="#6b8f5e"><ellipse cx="690" cy="140" rx="70" ry="26" transform="rotate(-32 690 140)"/><ellipse cx="730" cy="210" rx="62" ry="23" transform="rotate(18 730 210)"/><ellipse cx="630" cy="90" rx="46" ry="19" transform="rotate(-60 630 90)"/></g>
  </svg>`),

  ceramics: () => svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ede9fe"/><stop offset=".55" stop-color="#fbcfe8"/><stop offset="1" stop-color="#fef3c7"/></linearGradient>
      <linearGradient id="v1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a78bfa"/><stop offset="1" stop-color="#6d28d9"/></linearGradient>
      <linearGradient id="v2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f9a8d4"/><stop offset="1" stop-color="#db2777"/></linearGradient>
      <linearGradient id="v3" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fcd34d"/><stop offset="1" stop-color="#d97706"/></linearGradient>
    </defs>
    <rect width="800" height="800" fill="url(#bg)"/>
    <circle cx="150" cy="140" r="110" fill="#fff" opacity=".35"/>
    <circle cx="680" cy="120" r="70" fill="#fff" opacity=".3"/>
    <rect x="0" y="640" width="800" height="160" fill="#c4b5fd"/>
    <rect x="0" y="640" width="800" height="18" fill="#fff" opacity=".4"/>
    <ellipse cx="190" cy="640" rx="110" ry="18" fill="#4c1d95" opacity=".18"/>
    <ellipse cx="430" cy="640" rx="140" ry="20" fill="#4c1d95" opacity=".18"/>
    <ellipse cx="650" cy="640" rx="86" ry="14" fill="#4c1d95" opacity=".18"/>
    <path d="M140 640 C 110 520, 120 420, 150 380 L 230 380 C 260 420, 270 520, 240 640 Z" fill="url(#v1)"/>
    <rect x="142" y="356" width="96" height="34" rx="12" fill="#7c3aed"/>
    <path d="M160 470 q40 26 80 0" stroke="#ede9fe" stroke-width="7" fill="none" opacity=".7" stroke-linecap="round"/>
    <path d="M156 520 q44 22 88 0" stroke="#ede9fe" stroke-width="5" fill="none" opacity=".5" stroke-linecap="round"/>
    <path d="M320 640 C 300 560, 320 470, 430 460 C 540 470, 560 560, 540 640 Z" fill="url(#v2)"/>
    <ellipse cx="430" cy="464" rx="60" ry="14" fill="#be185d"/>
    <path d="M350 540 q80 40 160 0" stroke="#fce7f3" stroke-width="8" fill="none" opacity=".65" stroke-linecap="round"/>
    <path d="M600 640 C 580 560, 590 470, 610 440 L 690 440 C 710 470, 720 560, 700 640 Z" fill="url(#v3)"/>
    <rect x="602" y="414" width="96" height="32" rx="12" fill="#b45309"/>
    <path d="M620 520 q34 20 68 0" stroke="#fef3c7" stroke-width="7" fill="none" opacity=".7" stroke-linecap="round"/>
    <g fill="#fff" opacity=".55"><ellipse cx="172" cy="430" rx="10" ry="46" transform="rotate(8 172 430)"/><ellipse cx="360" cy="520" rx="10" ry="34" transform="rotate(24 360 520)"/><ellipse cx="624" cy="490" rx="8" ry="38" transform="rotate(6 624 490)"/></g>
  </svg>`),

  skate: () => svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b1026"/><stop offset=".55" stop-color="#312e81"/><stop offset="1" stop-color="#7c3aed"/></linearGradient>
      <linearGradient id="deck" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#f472b6"/><stop offset=".5" stop-color="#a855f7"/><stop offset="1" stop-color="#38bdf8"/></linearGradient>
      <linearGradient id="neon" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ec4899"/><stop offset="1" stop-color="#22d3ee"/></linearGradient>
    </defs>
    <rect width="800" height="800" fill="url(#bg)"/>
    <circle cx="610" cy="170" r="86" fill="#fde68a"/>
    <circle cx="640" cy="150" r="80" fill="#1e1b4b" opacity=".92"/>
    <g fill="#fef9c3"><circle cx="90" cy="90" r="3"/><circle cx="200" cy="160" r="2.2"/><circle cx="330" cy="70" r="2.6"/><circle cx="470" cy="140" r="2"/><circle cx="720" cy="90" r="2.4"/><circle cx="140" cy="250" r="1.8"/><circle cx="420" cy="230" r="1.8"/></g>
    <g fill="#1e1b4b">
      <rect x="0" y="420" width="110" height="250"/><rect x="120" y="360" width="90" height="310"/><rect x="225" y="440" width="80" height="230"/><rect x="320" y="330" width="100" height="340"/><rect x="435" y="410" width="80" height="260"/><rect x="530" y="300" width="110" height="370"/><rect x="655" y="390" width="145" height="280"/>
    </g>
    <g fill="#fde68a" opacity=".8"><rect x="140" y="390" width="14" height="18"/><rect x="176" y="420" width="14" height="18"/><rect x="350" y="360" width="14" height="18"/><rect x="382" y="400" width="14" height="18"/><rect x="560" y="330" width="14" height="18"/><rect x="600" y="380" width="14" height="18"/><rect x="690" y="420" width="14" height="18"/><rect x="40" y="450" width="14" height="18"/><rect x="252" y="470" width="14" height="18"/></g>
    <rect x="0" y="660" width="800" height="8" fill="url(#neon)" opacity=".9"/>
    <g transform="rotate(-14 400 560)">
      <rect x="210" y="540" width="380" height="44" rx="22" fill="url(#deck)"/>
      <rect x="210" y="540" width="380" height="44" rx="22" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="3"/>
      <rect x="250" y="590" width="16" height="34" rx="6" fill="#cbd5e1"/><rect x="534" y="590" width="16" height="34" rx="6" fill="#cbd5e1"/>
      <circle cx="258" cy="632" r="24" fill="#f8fafc"/><circle cx="258" cy="632" r="10" fill="#a855f7"/><circle cx="542" cy="632" r="24" fill="#f8fafc"/><circle cx="542" cy="632" r="10" fill="#22d3ee"/>
    </g>
    <g stroke="#f0abfc" stroke-width="6" stroke-linecap="round" opacity=".75"><path d="M90 560 l40 -16"/><path d="M680 520 l44 -10"/><path d="M640 590 l30 12"/></g>
  </svg>`),

  garden: () => svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d9f99d"/><stop offset=".5" stop-color="#86efac"/><stop offset="1" stop-color="#15803d"/></linearGradient>
      <linearGradient id="bf" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a855f7"/><stop offset="1" stop-color="#ec4899"/></linearGradient>
    </defs>
    <rect width="800" height="800" fill="url(#bg)"/>
    <circle cx="640" cy="140" r="90" fill="#fef9c3" opacity=".85"/>
    <g stroke="#166534" stroke-width="14" fill="none" stroke-linecap="round">
      <path d="M180 800 C 160 640, 220 540, 180 420"/><path d="M420 800 C 450 660, 380 560, 430 460"/><path d="M650 800 C 620 660, 690 560, 640 470"/>
    </g>
    <g fill="#22c55e">
      <ellipse cx="130" cy="640" rx="70" ry="26" transform="rotate(-28 130 640)"/><ellipse cx="240" cy="560" rx="66" ry="24" transform="rotate(24 240 560)"/>
      <ellipse cx="380" cy="680" rx="74" ry="26" transform="rotate(-30 380 680)"/><ellipse cx="490" cy="580" rx="64" ry="24" transform="rotate(28 490 580)"/>
      <ellipse cx="610" cy="690" rx="70" ry="26" transform="rotate(-26 610 690)"/><ellipse cx="700" cy="580" rx="62" ry="22" transform="rotate(26 700 580)"/>
    </g>
    <g>
      <circle cx="180" cy="400" r="58" fill="#f472b6"/><circle cx="180" cy="400" r="24" fill="#fde68a"/>
      <circle cx="430" cy="440" r="64" fill="#c084fc"/><circle cx="430" cy="440" r="26" fill="#fef08a"/>
      <circle cx="640" cy="450" r="56" fill="#fb7185"/><circle cx="640" cy="450" r="22" fill="#fde68a"/>
      <circle cx="90" cy="520" r="34" fill="#f9a8d4"/><circle cx="90" cy="520" r="14" fill="#fef08a"/>
    </g>
    <g fill="url(#bf)">
      <g transform="translate(330 180) scale(1.25)"><path d="M0 0 C -22 -40, -70 -52, -74 -22 C -78 2, -40 16, 0 10 Z"/><path d="M0 0 C 22 -40, 70 -52, 74 -22 C 78 2, 40 16, 0 10 Z"/><path d="M0 10 C -34 12, -58 34, -42 48 C -28 60, -8 38, 0 20 Z" opacity=".85"/><path d="M0 10 C 34 12, 58 34, 42 48 C 28 60, 8 38, 0 20 Z" opacity=".85"/><ellipse cx="0" cy="8" rx="5" ry="22" fill="#4c1d95"/></g>
      <g transform="translate(560 250) scale(.85)"><path d="M0 0 C -22 -40, -70 -52, -74 -22 C -78 2, -40 16, 0 10 Z"/><path d="M0 0 C 22 -40, 70 -52, 74 -22 C 78 2, 40 16, 0 10 Z"/><path d="M0 10 C -34 12, -58 34, -42 48 C -28 60, -8 38, 0 20 Z" opacity=".85"/><path d="M0 10 C 34 12, 58 34, 42 48 C 28 60, 8 38, 0 20 Z" opacity=".85"/><ellipse cx="0" cy="8" rx="5" ry="22" fill="#4c1d95"/></g>
    </g>
  </svg>`),

  mountains: () => svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800">
    <defs>
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1e3a8a"/><stop offset=".45" stop-color="#60a5fa"/><stop offset=".8" stop-color="#bfdbfe"/><stop offset="1" stop-color="#e0f2fe"/></linearGradient>
      <linearGradient id="m1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#64748b"/><stop offset="1" stop-color="#334155"/></linearGradient>
      <linearGradient id="m2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#475569"/><stop offset="1" stop-color="#1e293b"/></linearGradient>
    </defs>
    <rect width="800" height="800" fill="url(#sky)"/>
    <circle cx="610" cy="190" r="74" fill="#fef3c7"/>
    <g fill="#fff" opacity=".75"><ellipse cx="170" cy="200" rx="90" ry="24"/><ellipse cx="230" cy="186" rx="60" ry="20"/><ellipse cx="520" cy="300" rx="100" ry="20" opacity=".5"/></g>
    <path d="M0 620 L210 250 L330 450 L470 200 L640 500 L720 380 L800 540 L800 800 L0 800 Z" fill="url(#m1)"/>
    <path d="M210 250 L160 340 L195 330 L215 350 L245 320 L262 342 Z" fill="#f8fafc"/>
    <path d="M470 200 L410 310 L450 296 L472 318 L500 286 L528 300 Z" fill="#f8fafc"/>
    <path d="M720 380 L688 436 L712 428 L730 444 L750 420 Z" fill="#f8fafc"/>
    <path d="M0 720 L150 540 L280 660 L400 520 L560 690 L690 560 L800 660 L800 800 L0 800 Z" fill="url(#m2)"/>
    <g fill="#0f172a"><path d="M90 760 L120 660 L150 760 Z"/><path d="M130 760 L164 640 L198 760 Z"/><path d="M640 770 L676 650 L712 770 Z"/><path d="M690 770 L720 680 L750 770 Z"/></g>
    <rect x="0" y="640" width="800" height="34" fill="#fff" opacity=".22"/>
    <rect x="0" y="700" width="800" height="26" fill="#fff" opacity=".16"/>
  </svg>`),

  ocean: () => svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800">
    <defs>
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fbcfe8"/><stop offset=".5" stop-color="#fed7aa"/><stop offset="1" stop-color="#fef3c7"/></linearGradient>
      <linearGradient id="sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#22d3ee"/><stop offset=".5" stop-color="#0ea5e9"/><stop offset="1" stop-color="#1d4ed8"/></linearGradient>
    </defs>
    <rect width="800" height="800" fill="url(#sky)"/>
    <circle cx="400" cy="330" r="110" fill="#fff7ed"/>
    <circle cx="400" cy="330" r="180" fill="#fdba74" opacity=".28"/>
    <rect x="0" y="430" width="800" height="370" fill="url(#sea)"/>
    <path d="M0 440 Q100 420 200 440 T400 440 T600 440 T800 440 L800 470 L0 470 Z" fill="#fff" opacity=".5"/>
    <g fill="none" stroke="#e0f2fe" stroke-width="8" stroke-linecap="round" opacity=".7">
      <path d="M60 540 q40 -22 80 0 t80 0"/><path d="M480 590 q40 -22 80 0 t80 0"/><path d="M180 670 q40 -22 80 0 t80 0"/><path d="M520 720 q40 -22 80 0 t80 0"/><path d="M80 760 q40 -22 80 0 t80 0"/>
    </g>
    <g><path d="M330 470 L470 470 L430 520 L360 520 Z" fill="#fff"/><path d="M330 470 L470 470 L450 492 L345 492 Z" fill="#f472b6"/><rect x="396" y="330" width="8" height="140" fill="#1e293b"/><path d="M404 340 L404 452 L500 452 Z" fill="#fff"/><path d="M396 360 L396 440 L330 440 Z" fill="#fde68a"/></g>
    <g fill="#1e3a8a" opacity=".55"><path d="M360 505 q40 10 80 0 l-8 16 h-64 z"/></g>
    <g fill="#fff" opacity=".8"><path d="M140 180 q12 -14 24 0 q12 -14 24 0 q-12 12 -24 7 q-12 5 -24 -7z"/><path d="M620 150 q9 -10 18 0 q9 -10 18 0 q-9 9 -18 5 q-9 4 -18 -5z"/></g>
  </svg>`),

  night: () => svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800">
    <defs>
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b1026"/><stop offset=".55" stop-color="#3b0764"/><stop offset="1" stop-color="#7c3aed"/></linearGradient>
      <linearGradient id="hill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2e1065"/><stop offset="1" stop-color="#0b1026"/></linearGradient>
    </defs>
    <rect width="800" height="800" fill="url(#sky)"/>
    <circle cx="560" cy="210" r="100" fill="#fef9c3"/>
    <circle cx="600" cy="180" r="96" fill="#1e1b4b" opacity=".85"/>
    <g fill="#fef9c3"><circle cx="120" cy="120" r="4"/><circle cx="240" cy="220" r="3"/><circle cx="340" cy="90" r="3.5"/><circle cx="700" cy="120" r="3"/><circle cx="160" cy="330" r="2.6"/><circle cx="430" cy="300" r="2.6"/><circle cx="90" cy="470" r="3"/><circle cx="740" cy="360" r="2.4"/><circle cx="300" cy="400" r="2"/></g>
    <path d="M0 640 Q200 540 400 620 T800 600 L800 800 L0 800 Z" fill="url(#hill)"/>
    <g fill="#a855f7" opacity=".55"><circle cx="140" cy="690" r="5"/><circle cx="190" cy="705" r="3"/><circle cx="560" cy="670" r="4"/><circle cx="620" cy="690" r="3"/><circle cx="680" cy="665" r="5"/><circle cx="350" cy="650" r="3.4"/></g>
    <g fill="#0b1026"><path d="M300 640 L370 430 L440 640 Z" opacity=".85"/><rect x="322" y="560" width="96" height="12" rx="4"/><path d="M520 630 L574 470 L628 630 Z" opacity=".85"/></g>
  </svg>`),

  butterfly: () => svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800">
    <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ede9fe"/><stop offset=".5" stop-color="#fbcfe8"/><stop offset="1" stop-color="#fef3c7"/></linearGradient>
    <linearGradient id="bf" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7c3aed"/><stop offset=".55" stop-color="#c026d3"/><stop offset="1" stop-color="#ec4899"/></linearGradient></defs>
    <rect width="800" height="800" fill="url(#bg)"/>
    <circle cx="400" cy="400" r="270" fill="#fff" opacity=".4"/>
    <g transform="translate(400 400) scale(3.1) translate(-60 -62)" fill="url(#bf)">
      <path d="M60 56 C 52 30, 22 12, 14 28 C 6 44, 30 60, 60 62 Z"/><path d="M60 56 C 68 30, 98 12, 106 28 C 114 44, 90 60, 60 62 Z"/>
      <path d="M60 64 C 40 66, 20 76, 26 94 C 32 108, 54 98, 60 78 Z" opacity=".85"/><path d="M60 64 C 80 66, 100 76, 94 94 C 88 108, 66 98, 60 78 Z" opacity=".85"/>
      <ellipse cx="60" cy="62" rx="4.6" ry="21" fill="#4c1d95"/><circle cx="60" cy="37" r="5.2" fill="#4c1d95"/>
    </g>
  </svg>`)
};

export function demoArt(key) {
  const fn = ART[key] || ART.sunset;
  return fn();
}

export function resolveDemo(ref) {
  if (!ref) return '';
  if (ref.startsWith('demo:art/')) return demoArt(ref.slice('demo:art/'.length));
  if (ref.startsWith('demo:avatar/')) return demoAvatar(ref.slice('demo:avatar/'.length));
  return ref;
}

export function avatarSrc(profile) {
  if (!profile || !profile.avatar_url) return '';
  return profile.avatar_url.startsWith('demo:') ? resolveDemo(profile.avatar_url) : profile.avatar_url;
}

export function artKeys() {
  return Object.keys(ART);
}

/* ------------------------------------------------------------------ */
/* Signed URLs for private buckets (posts, chat-media)                 */
/* ------------------------------------------------------------------ */
const signed = new Map(); // `${bucket}:${path}` -> { url, exp }

function cacheKey(bucket, path) {
  return `${bucket}:${path}`;
}

export function cachedSigned(bucket, path) {
  const entry = signed.get(cacheKey(bucket, path));
  return entry && entry.exp > Date.now() + 30000 ? entry.url : null;
}

export async function warmSigned(bucket, paths, expiresIn = 3600 * 6) {
  const need = [...new Set((paths || []).filter((p) => p && !cachedSigned(bucket, p)))];
  if (!need.length) return;
  const sb = getSupabase();
  if (!sb) return;
  for (let i = 0; i < need.length; i += 80) {
    const chunk = need.slice(i, i + 80);
    try {
      const { data, error } = await sb.storage.from(bucket).createSignedUrls(chunk, expiresIn);
      if (error) {
        console.warn('[media] createSignedUrls failed', error.message);
        continue;
      }
      (data || []).forEach((d, idx) => {
        const p = d.path || chunk[idx];
        if (d && d.signedUrl) signed.set(cacheKey(bucket, p), { url: d.signedUrl, exp: Date.now() + expiresIn * 1000 });
      });
    } catch (e) {
      console.warn('[media] createSignedUrls threw', e);
    }
  }
}

export async function signedUrlFor(bucket, path) {
  if (!path) return '';
  const c = cachedSigned(bucket, path);
  if (c) return c;
  await warmSigned(bucket, [path]);
  return cachedSigned(bucket, path) || '';
}

/** Warm signed URLs for an array of posts (each with media: []). */
export async function warmPostsMedia(posts) {
  const paths = [];
  for (const p of posts || []) {
    for (const m of p?.media || []) if (m.storage_path) paths.push(m.storage_path);
  }
  await warmSigned('posts', paths);
}

/** Warm signed URLs for chat messages (own media + shared post media). */
export async function warmMessagesMedia(messages) {
  const chatPaths = [];
  const postPaths = [];
  for (const m of messages || []) {
    if (m.media_path) chatPaths.push(m.media_path);
    for (const pm of m.shared_post?.media || []) if (pm.storage_path) postPaths.push(pm.storage_path);
  }
  await Promise.all([warmSigned('chat-media', chatPaths), warmSigned('posts', postPaths)]);
}

/** Register a signed URL we already have (e.g. freshly uploaded chat media). */
export function seedSigned(bucket, path, url, expiresIn = 3600 * 6) {
  if (!path || !url) return;
  signed.set(cacheKey(bucket, path), { url, exp: Date.now() + expiresIn * 1000 });
}

/** Synchronously resolve a post_media row to a displayable URL (after warming). */
export function postMediaSrc(m) {
  if (!m) return '';
  if (m.external_url) return m.external_url.startsWith('demo:') ? resolveDemo(m.external_url) : m.external_url;
  return cachedSigned('posts', m.storage_path) || '';
}

/** Synchronously resolve a message's media to a displayable URL (after warming). */
export function chatMediaSrc(m) {
  if (!m) return '';
  if (m.media_url) return m.media_url.startsWith('demo:') ? resolveDemo(m.media_url) : m.media_url;
  if (m.media_path) return cachedSigned('chat-media', m.media_path) || '';
  return '';
}

/* ------------------------------------------------------------------ */
/* Storage uploads                                                     */
/* ------------------------------------------------------------------ */
export async function uploadToBucket(bucket, path, blob) {
  const sb = getSupabase();
  const mime = normalizeMime(blob.type) || 'application/octet-stream';
  const { error } = await sb.storage.from(bucket).upload(path, blob, {
    contentType: mime,
    upsert: false,
    cacheControl: '3600'
  });
  if (error) throw error;
  return path;
}

export async function removeFromBucket(bucket, paths) {
  const list = (paths || []).filter(Boolean);
  if (!list.length) return;
  try {
    await getSupabase().storage.from(bucket).remove(list);
  } catch (e) {
    console.warn('[media] remove failed', e);
  }
  list.forEach((p) => signed.delete(cacheKey(bucket, p)));
}

export function publicUrl(bucket, path) {
  const sb = getSupabase();
  if (!sb) return '';
  return sb.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}
