import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CARDS = path.join(HERE, 'cards');
// Dark-theme portrait ramp. The reference 0.85 gamma flattened this photo's face
// into the wall, so the ramp is lifted here; the light ramp is untouched.
const DARK_GAMMA = 0.55;
const HALF = 630;
const FULL = 1280;

/* ------------------------------------------------------------------ palette */

const THEMES = {
  light: {
    bg: '#FBF3EC',
    border: '#EAD3CC',
    text: '#1E0B0C',
    muted: '#7A5E5A',
    panel: '#F7ECE5',
    glint: '#F08A80',
    shades: ['#F1E2DD', '#F7C6BF', '#F08A80', '#E1141A', '#9A0B10'],
    portrait: ['#F1E2DD', '#F7C6BF', '#F3A79F', '#F08A80', '#E1141A', '#B70E14', '#9A0B10'],
  },
  dark: {
    portraitWhite: true,
    portraitPanel: '#FFFFFF',
    bg: '#140A0B',
    border: '#2E1A1C',
    text: '#FBF3EC',
    muted: '#A98F8B',
    panel: '#1C0F10',
    glint: '#FF5A5E',
    shades: ['#24100F', '#5A0D12', '#9A1218', '#E1141A', '#FF5A5E'],
    portrait: ['#24100F', '#5A0D12', '#7A1015', '#9A1218', '#C41419', '#E1141A', '#FF5A5E'],
  },
};

// Alternative dark palettes, same tonal ramp as `dark`: near-black ground, a
// dark mid step, a saturated bright step, and a lighter accent for the glint.
THEMES.green = {
  portraitWhite: true,
  portraitPanel: '#FFFFFF',
  bg: '#07110A',
  border: '#172A1D',
  text: '#F4FBF6',
  muted: '#8CA898',
  panel: '#0B170E',
  glint: '#57FF9B',
  shades: ['#0A140C', '#0C3A18', '#0F6B2B', '#18B84E', '#57FF9B'],
  portrait: ['#0A140C', '#0C3315', '#0F4E20', '#12682C', '#158A3A', '#1BBF55', '#57FF9B'],
};

THEMES.blue = {
  portraitWhite: true,
  portraitPanel: '#FFFFFF',
  bg: '#071019',
  border: '#172736',
  text: '#F2F8FD',
  muted: '#8DA0B2',
  panel: '#0B151F',
  glint: '#5CC6FF',
  shades: ['#0A131C', '#0C2F46', '#115A82', '#1687C8', '#5CC6FF'],
  portrait: ['#0A131C', '#0C2A40', '#0F3F5E', '#12567C', '#1570A0', '#1B9FD6', '#5CC6FF'],
};

/* ---------- blend palettes: perceptual ramp helpers (preview) ---------- */
function oklchToHex(L, C, hDeg) {
  const enc = (x) => {
    x = x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(Math.max(x, 0), 1 / 2.4) - 0.055;
    return Math.round(Math.min(1, Math.max(0, x)) * 255);
  };
  const at = (c) => {
    const h = (hDeg * Math.PI) / 180;
    const a = c * Math.cos(h);
    const b = c * Math.sin(h);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s2 = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s2,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s2,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s2,
    ];
  };
  let c = C;
  for (let k = 0; k < 24; k += 1) {
    const rgb = at(c);
    if (rgb.every((v) => v >= -0.0015 && v <= 1.0015)) break;
    c *= 0.94;
  }
  const [r, g, b] = at(c);
  return `#${[enc(r), enc(g), enc(b)].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}
// hue path red -> yellow -> green -> cyan -> blue: keeps chroma up, no brown mid
const RAMP_H0 = 27, RAMP_H1 = 258;
const rampHue = (t) => RAMP_H0 + (RAMP_H1 - RAMP_H0) * Math.min(1, Math.max(0, t));

THEMES.ramp = {
  bg: '#0A0A0C',
  border: '#23232B',
  text: '#F4F4F7',
  muted: '#9AA1AC',
  panel: '#111114',
  glint: '#FFFFFF',
  nameGradient: true,
  shades: ['#1C1C20', '#3A3A42', '#6E6E78', '#A9A9B2', '#F2F2F5'],
  portrait: [0, 1, 2, 3, 4, 5, 6].map((i) =>
    oklchToHex([0.2, 0.31, 0.4, 0.48, 0.57, 0.65, 0.76][i], [0.12, 0.14, 0.15, 0.16, 0.16, 0.15, 0.13][i], rampHue(i / 6))
  ),
  nameColorFn: (t) => oklchToHex(0.72, 0.17, rampHue(t)),
  glintColorFn: (t) => oklchToHex(0.9, 0.09, rampHue(t)),
  portraitColorFn: (level, t) =>
    oklchToHex([0.2, 0.31, 0.4, 0.48, 0.57, 0.65, 0.76][level], [0.12, 0.14, 0.15, 0.16, 0.16, 0.15, 0.13][level], rampHue(t)),
};

THEMES.rampLight = {
  bg: '#F8F5F3',
  border: '#E1DAD5',
  text: '#17181C',
  muted: '#5A6068',
  panel: '#FFFFFF',
  glint: '#111111',
  nameGradient: true,
  shades: ['#E6E1DC', '#C9C2BC', '#9C948C', '#6B635B', '#2A2A2E'],
  portrait: [0, 1, 2, 3, 4, 5, 6].map((i) =>
    oklchToHex([0.93, 0.84, 0.74, 0.64, 0.55, 0.47, 0.38][i], [0.06, 0.09, 0.12, 0.14, 0.15, 0.15, 0.13][i], rampHue(i / 6))
  ),
  nameColorFn: (t) => oklchToHex(0.63, 0.17, rampHue(t)),
  glintColorFn: (t) => oklchToHex(0.4, 0.12, rampHue(t)),
  portraitColorFn: (level, t) =>
    oklchToHex([0.93, 0.84, 0.74, 0.64, 0.55, 0.47, 0.38][level], [0.06, 0.09, 0.12, 0.14, 0.15, 0.15, 0.13][level], rampHue(t)),
};

// Take B: three hues kept apart. name red, portrait green, small accents blue.
// Take D: the subject lifted onto a white ground, red ramp on him, name in the
// deep mixed ramp. Two grounds: the light card, and the dark card carrying a
// white portrait panel like a print on a dark wall.
THEMES.mixWhite = {
  bg: '#FFFFFF',
  border: '#E9E9EC',
  text: '#17181C',
  muted: '#6A6A72',
  panel: '#FFFFFF',
  glint: '#111111',
  portraitWhite: true,
  nameGradient: true,
  shades: ['#E6E1DC', '#C9C2BC', '#9C948C', '#6B635B', '#2A2A2E'],
  portrait: THEMES.dark.portrait,
  nameColorFn: (t) => oklchToHex(0.42, 0.1, rampHueC(t)),
  glintColorFn: (t) => oklchToHex(0.6, 0.08, rampHueC(t)),
};

THEMES.mixWhiteDark = {
  ...THEMES.dark,
  panel: '#FFFFFF',
  border: '#2E2E36',
  portraitWhite: true,
  nameGradient: true,
  nameColorFn: (t) => oklchToHex(0.72, 0.17, rampHue(t)),
  glintColorFn: (t) => oklchToHex(0.9, 0.09, rampHue(t)),
};

// Take C: the pick. Red portrait as it is live, name on the OKLCH spectrum ramp.
THEMES.mix = {
  ...THEMES.dark,
  portraitWhite: true,
  portraitPanel: '#FFFFFF',
  nameGradient: true,
  nameColorFn: (t) => oklchToHex(0.72, 0.17, rampHue(t)),
  glintColorFn: (t) => oklchToHex(0.9, 0.09, rampHue(t)),
};

// compressed hue path: the yellow band is where cream turns everything to
// mustard, so it gets a short stretch of the name instead of a third of it.
const RAMP_STOPS = [[0, 27], [0.18, 52], [0.34, 140], [0.58, 196], [1, 258]];
function rampHueC(t) {
  const x = Math.min(1, Math.max(0, t));
  for (let i = 1; i < RAMP_STOPS.length; i += 1) {
    const t1 = RAMP_STOPS[i][0];
    const h1 = RAMP_STOPS[i][1];
    const t0 = RAMP_STOPS[i - 1][0];
    const h0 = RAMP_STOPS[i - 1][1];
    if (x <= t1) return h0 + ((h1 - h0) * (x - t0)) / (t1 - t0);
  }
  return RAMP_STOPS[RAMP_STOPS.length - 1][1];
}

// light: the ramp has to sit on cream, so it is darkened and pulled back in
// chroma. Yellow at low lightness is the olive trap, so the two candidates
// below differ only in how far that is taken.
THEMES.mixLightA = {
  ...THEMES.light,
  nameGradient: true,
  nameColorFn: (t) => oklchToHex(0.45, 0.11, rampHue(t)),
  glintColorFn: (t) => oklchToHex(0.6, 0.09, rampHue(t)),
};
THEMES.mixLightB = {
  ...THEMES.light,
  nameGradient: true,
  nameColorFn: (t) => oklchToHex(0.42, 0.09, rampHueC(t)),
  glintColorFn: (t) => oklchToHex(0.58, 0.08, rampHueC(t)),
};
THEMES.mixLightC = {
  ...THEMES.light,
  nameGradient: true,
  nameColorFn: (t) => oklchToHex(0.5, 0.12, rampHueC(t)),
  glintColorFn: (t) => oklchToHex(0.64, 0.1, rampHueC(t)),
};

THEMES.voices = {
  bg: '#0A0A0C',
  border: '#1C2A3A',
  text: '#F2F5F8',
  muted: '#6FA6CC',
  panel: '#0E1216',
  glint: '#5CC6FF',
  shades: ['#24100F', '#5A0D12', '#9A1218', '#E1141A', '#FF5A5E'],
  portrait: ['#0A140C', '#0C3315', '#0F4E20', '#12682C', '#158A3A', '#1BBF55', '#57FF9B'],
};

THEMES.voicesLight = {
  bg: '#FAF6F3',
  border: '#D8E0E8',
  text: '#17181C',
  muted: '#3E7CA6',
  panel: '#FFFFFF',
  glint: '#1687C8',
  shades: ['#F1E2DD', '#F7C6BF', '#F08A80', '#E1141A', '#B70E14'],
  portrait: ['#E9F8EE', '#C8EED6', '#9ADFB2', '#62C98A', '#2FA968', '#17824A', '#0B5C33'],
};


/* ------------------------------------------------------------------ helpers */

const MONO = 0.6;
const r2 = (n) => Math.round(n * 100) / 100;
const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const textW = (s, size) => String(s).length * size * MONO;

function cut(s, maxW, size) {
  let str = String(s);
  if (textW(str, size) <= maxW) return str;
  while (str.length > 1 && textW(str + '…', size) > maxW) str = str.slice(0, -1);
  return str.replace(/\s+$/, '') + '…';
}

function wrap(s, size, maxW, maxLines) {
  const words = String(s).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (textW(next, size) <= maxW) {
      line = next;
    } else {
      if (line) lines.push(line);
      line = word;
    }
    if (lines.length === maxLines) break;
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (lines.length === maxLines) {
    const joined = lines.join(' ');
    if (joined.length < String(s).length) {
      lines[maxLines - 1] = cut(lines[maxLines - 1] + ' …', maxW, size).replace(/ …$/, '…');
    }
  }
  return lines.slice(0, maxLines);
}

const delays = (ms) => ` style="animation-delay:${Array.isArray(ms) ? ms.map((m) => `${m}ms`).join(',') : `${ms}ms`}"`;

function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

const hash7 = (s) => fnv1a(String(s)).toString(16).padStart(8, '0').slice(0, 7);

function rng(seedStr) {
  let x = fnv1a(seedStr) || 0x9e3779b9;
  return () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 0x100000000;
  };
}

function sq(x, y, size, fill, o = {}) {
  const { rx = 2, h = size, stroke = null, sw = 1, cls = null, delay = null, opacity = null } = o;
  const f = fill ? ` fill="${fill}"` : '';
  const st = stroke ? ` stroke="${stroke}" stroke-width="${sw}"` : '';
  const c = cls ? ` class="${cls}"` : '';
  const d = delay != null ? delays(delay) : '';
  const op = opacity != null ? ` opacity="${opacity}"` : '';
  return `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(size)}" height="${r2(h)}" rx="${rx}"${f}${st}${c}${d}${op}/>`;
}

function txt(x, y, s, o = {}) {
  const { size = 13, fill = '#fff', weight = null, anchor = null, cls = null, delay = null, ls = null } = o;
  const w = weight ? ` font-weight="${weight}"` : '';
  const a = anchor ? ` text-anchor="${anchor}"` : '';
  const c = cls ? ` class="${cls}"` : '';
  const d = delay != null ? delays(delay) : '';
  const l = ls != null ? ` letter-spacing="${ls}"` : '';
  return `<text x="${r2(x)}" y="${r2(y)}" font-size="${size}" fill="${fill}"${w}${a}${c}${d}${l}>${esc(s)}</text>`;
}

/* ------------------------------------------------------------------ font */

let TTF = null;
const fontCache = new Map();

async function fontFace(text) {
  if (!TTF) TTF = await readFile(path.join(HERE, 'fonts', 'JetBrainsMono-Regular.ttf'));
  const chars = [...new Set(String(text).split(''))].sort().join('');
  if (fontCache.has(chars)) return fontCache.get(chars);
  const woff2 = await subsetFont(TTF, chars, { targetFormat: 'woff2' });
  const css =
    `@font-face{font-family:JBM;src:url(data:font/woff2;base64,${woff2.toString('base64')}) format('woff2');` +
    `font-style:normal;font-weight:400}`;
  fontCache.set(chars, css);
  return css;
}

/* ------------------------------------------------------------------ motion */

const KEYFRAMES = `
@keyframes pop{
  0%{opacity:0;transform:scale(.2);animation-timing-function:cubic-bezier(.16,1,.3,1)}
  7%{opacity:1;transform:scale(1.12);animation-timing-function:cubic-bezier(.175,.885,.32,1.275)}
  13%{opacity:1;transform:scale(1)}
  88%{opacity:1;transform:scale(1);animation-timing-function:cubic-bezier(.4,0,1,1)}
  94%{opacity:0;transform:scale(.62)}
  100%{opacity:0;transform:scale(.2)}
}
@keyframes drop{
  0%{opacity:0;transform:translateY(-26px);animation-timing-function:cubic-bezier(.16,1,.3,1)}
  8%{opacity:1;transform:translateY(0)}
  88%{opacity:1;transform:translateY(0);animation-timing-function:cubic-bezier(.4,0,1,1)}
  95%,100%{opacity:0;transform:translateY(-26px)}
}
@keyframes flip{
  0%{opacity:0;transform:scaleX(.04);animation-timing-function:cubic-bezier(.16,1,.3,1)}
  7%{opacity:1;transform:scaleX(1)}
  88%{opacity:1;transform:scaleX(1);animation-timing-function:cubic-bezier(.4,0,1,1)}
  95%,100%{opacity:0;transform:scaleX(.04)}
}
@keyframes fade{
  0%{opacity:0;animation-timing-function:cubic-bezier(.2,0,0,1)}
  8%{opacity:1}
  88%{opacity:1;animation-timing-function:cubic-bezier(.4,0,1,1)}
  94%,100%{opacity:0}
}
@keyframes row{
  0%{opacity:0;transform:translateY(14px);animation-timing-function:cubic-bezier(.16,1,.3,1)}
  8%{opacity:1;transform:translateY(0)}
  88%{opacity:1;transform:translateY(0);animation-timing-function:cubic-bezier(.4,0,1,1)}
  95%,100%{opacity:0;transform:translateY(14px)}
}`;

function baseCss() {
  return `text{font-family:JBM,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre}
.pop,.drop,.flip,.fade,.row,.name{transform-box:fill-box;transform-origin:center}
${KEYFRAMES}
@media (prefers-reduced-motion:reduce){
  .pop,.drop,.flip,.fade,.row,.glint,.name,.noise,.sweep,.bar,.note,.line,.scan{animation:none!important}
}`;
}

function animCss(D) {
  return `.pop{animation:pop ${D}s linear infinite}
.drop{animation:drop ${D}s linear infinite}
.flip{animation:flip ${D}s linear infinite}
.fade{animation:fade ${D}s linear infinite}
.row{animation:row ${D}s linear infinite}`;
}

/* ------------------------------------------------------------------ card shell */

async function card({ w, h, theme, body, css, label }) {
  const text = body.replace(/<[^>]*>/g, '');
  const face = await fontFace(text);
  const style = `${face}\n${baseCss()}\n${css ?? ''}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">
<style>${style}</style>
<rect x="0.5" y="0.5" width="${r2(w - 1)}" height="${r2(h - 1)}" rx="18" fill="${theme.bg}" stroke="${theme.border}" stroke-width="1"/>
${body}
</svg>`;
}

/* ------------------------------------------------------------------ icons */

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
const ICONS = new Map();
for (const [key, value] of Object.entries(simpleIcons)) {
  if (!key.startsWith('si') || !value || !value.path) continue;
  ICONS.set(slug(value.title ?? key), value);
}
// evidenced tool names that simple-icons stores under a different title
ICONS.set('java', simpleIcons.siOpenjdk);

const LINE_ICONS = {
  mail: '<path d="M3.5 6.5h17v11h-17V6.5zM3.5 6.8l8.5 6 8.5-6"/>',
  linkedin:
    '<rect x="3" y="3" width="18" height="18" rx="3" fill="none" stroke="%C%" stroke-width="1.6"/>' +
    '<circle cx="7.7" cy="8" r="1.25" fill="%C%" stroke="none"/>' +
    '<rect x="6.5" y="10.6" width="2.4" height="7" rx=".3" fill="%C%" stroke="none"/>' +
    '<path d="M11.7 17.6v-7h2.3v1c.5-.75 1.3-1.2 2.3-1.2 1.85 0 2.85 1.15 2.85 3.2v4h-2.4v-3.7c0-1-.45-1.55-1.25-1.55-.85 0-1.4.6-1.4 1.7v3.55z" fill="%C%" stroke="none"/>',
  reactnative: '<path d="M8 3.5h8v17H8zM10.5 17.5h3"/>',
  codex: '<path d="M4.4 7.2 9.2 12l-4.8 4.8M12.6 17h7"/>',
  powershell: '<path d="M3.5 5.5h17v13h-17zM6.6 9.2 9.6 12l-3 2.8M12.4 15h4.4"/>',
};

function icon(name, x, y, size, color) {
  const s = slug(name);
  const brand = ICONS.get(s);
  if (brand) {
    return `<g transform="translate(${r2(x)} ${r2(y)}) scale(${r2(size / 24)})"><path d="${brand.path}" fill="${color}"/></g>`;
  }
  const line = LINE_ICONS[s];
  if (line) {
    return `<g transform="translate(${r2(x)} ${r2(y)}) scale(${r2(size / 24)})" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${line.replace(/%C%/g, color)}</g>`;
  }
  return `<g transform="translate(${r2(x)} ${r2(y)}) scale(${r2(size / 24)})" fill="none"><rect x="3" y="3" width="18" height="18" rx="4.5" stroke="${color}" stroke-width="1.6"/><rect x="9.5" y="9.5" width="5" height="5" rx="1" fill="${color}"/></g>`;
}

/* ------------------------------------------------------------------ pixel font (header name) */

const PIXEL = {
  A: '.###.,#...#,#...#,#####,#...#,#...#,#...#',
  B: '####.,#...#,#...#,####.,#...#,#...#,####.',
  C: '.###.,#...#,#....,#....,#....,#...#,.###.',
  D: '####.,#...#,#...#,#...#,#...#,#...#,####.',
  E: '#####,#....,#....,####.,#....,#....,#####',
  F: '#####,#....,#....,####.,#....,#....,#....',
  G: '.###.,#...#,#....,#.###,#...#,#...#,.###.',
  H: '#...#,#...#,#...#,#####,#...#,#...#,#...#',
  I: '#####,..#..,..#..,..#..,..#..,..#..,#####',
  J: '..###,...#.,...#.,...#.,...#.,#..#.,.##..',
  K: '#...#,#..#.,#.#..,##...,#.#..,#..#.,#...#',
  L: '#....,#....,#....,#....,#....,#....,#####',
  M: '#...#,##.##,#.#.#,#...#,#...#,#...#,#...#',
  N: '#...#,##..#,#.#.#,#..##,#...#,#...#,#...#',
  O: '.###.,#...#,#...#,#...#,#...#,#...#,.###.',
  P: '####.,#...#,#...#,####.,#....,#....,#....',
  Q: '.###.,#...#,#...#,#...#,#.#.#,#..#.,.##.#',
  R: '####.,#...#,#...#,####.,#.#..,#..#.,#...#',
  S: '.####,#....,#....,.###.,....#,....#,####.',
  T: '#####,..#..,..#..,..#..,..#..,..#..,..#..',
  U: '#...#,#...#,#...#,#...#,#...#,#...#,.###.',
  V: '#...#,#...#,#...#,#...#,#...#,.#.#.,..#..',
  W: '#...#,#...#,#...#,#.#.#,#.#.#,##.##,#...#',
  X: '#...#,#...#,.#.#.,..#..,.#.#.,#...#,#...#',
  Y: '#...#,#...#,.#.#.,..#..,..#..,..#..,..#..',
  Z: '#####,....#,...#.,..#..,.#...,#....,#####',
  0: '.###.,#...#,#..##,#.#.#,##..#,#...#,.###.',
  1: '..#..,.##..,..#..,..#..,..#..,..#..,.###.',
  2: '.###.,#...#,....#,...#.,..#..,.#...,#####',
  3: '####.,....#,....#,.###.,....#,....#,####.',
  4: '...#.,..##.,.#.#.,#..#.,#####,...#.,...#.',
  5: '#####,#....,####.,....#,....#,#...#,.###.',
  6: '.###.,#....,#....,####.,#...#,#...#,.###.',
  7: '#####,....#,...#.,..#..,.#...,.#...,.#...',
  8: '.###.,#...#,#...#,.###.,#...#,#...#,.###.',
  9: '.###.,#...#,#...#,.####,....#,....#,.###.',
  ' ': '.....,.....,.....,.....,.....,.....,.....',
  '.': '.....,.....,.....,.....,.....,.....,..#..',
  '-': '.....,.....,.....,.###.,.....,.....,.....',
  ':': '..#..,..#..,.....,.....,..#..,..#..,.....',
  '@': '.###.,#...#,#.###,#.#.#,#.###,#....,.###.',
  '/': '....#,....#,...#.,..#..,.#...,#....,#....',
  '#': '.#.#.,.#.#.,#####,.#.#.,#####,.#.#.,.#.#.',
  '>': '#....,.#...,..#..,...#.,..#..,.#...,#....',
  '<': '...#.,..#..,.#...,#....,.#...,..#..,...#.',
  '!': '..#..,..#..,..#..,..#..,..#..,.....,..#..',
  '?': '.###.,#...#,....#,...#.,..#..,.....,..#..',
  '+': '.....,..#..,..#..,#####,..#..,..#..,.....',
  '%': '#...#,...#.,..#..,..#..,.#...,#...#,.....',
  // lowercase: x-height glyphs sit on rows 2-6, ascenders start at row 0.
  // Only the letters a name needs are defined; anything else falls back to '?'.
  e: '.....,.....,.###.,#...#,#####,#....,.###.',
  o: '.....,.....,.###.,#...#,#...#,#...#,.###.',
  r: '.....,.....,#.##.,##..#,#....,#....,#....',
  d: '....#,....#,.####,#...#,#...#,#...#,.####',
  l: '##...,.#...,.#...,.#...,.#...,.#...,.###.',
};

const glyph = (ch) => (PIXEL[ch] ?? PIXEL['?']).split(',');

/* ------------------------------------------------------------------ photo */

async function portraitLevels(file, cols = 40) {
  const meta = await sharp(file).metadata();
  const rows = Math.max(1, Math.round((cols * meta.height) / meta.width));
  const { data, info } = await sharp(file)
    .resize(cols, rows, { fit: 'cover' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const lums = [];
  for (let i = 0; i < cols * rows; i += 1) {
    const r = data[i * info.channels];
    const g = data[i * info.channels + 1];
    const b = data[i * info.channels + 2];
    lums.push(0.2126 * r + 0.7152 * g + 0.0722 * b);
  }
  const sorted = [...lums].sort((a, b) => a - b);
  const pick = (p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)))];
  const lo = pick(0.01);
  const hi = pick(0.99);
  const span = Math.max(1, hi - lo);
  const levels = [];
  for (let row = 0; row < rows; row += 1) {
    const line = [];
    for (let col = 0; col < cols; col += 1) {
      const v = lums[row * cols + col];
      line.push(Math.min(1, Math.max(0, (v - lo) / span)));
    }
    levels.push(line);
  }
  return levels;
}

// Portrait lifted off its backdrop: same 40-column grid, plus a per-cell mask
// and percentile contrast so the face keeps its features at grid resolution.
async function portraitCut(file, cols = 40) {
  const meta = await sharp(file).metadata();
  const rows = Math.max(1, Math.round((cols * meta.height) / meta.width));
  const { data, info } = await sharp(file)
    .resize(cols, rows, { fit: 'cover' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const n = cols * rows;
  const lum = new Array(n);
  const on = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const o = i * info.channels;
    on[i] = data[o + 3] / 255 > 0.45;
    lum[i] = 0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2];
  }
  const seen = new Uint8Array(n);
  let keep = new Set();
  for (let i = 0; i < n; i += 1) {
    if (!on[i] || seen[i]) continue;
    const stack = [i];
    const comp = [];
    seen[i] = 1;
    while (stack.length) {
      const k = stack.pop();
      comp.push(k);
      const r = Math.floor(k / cols);
      const c = k % cols;
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
        const q = nr * cols + nc;
        if (on[q] && !seen[q]) { seen[q] = 1; stack.push(q); }
      }
    }
    if (comp.length > keep.size) keep = new Set(comp);
  }
  // prune nubs: a cell with fewer than two orthogonal neighbours is a speck,
  // not a shoulder. Two passes is enough for anything the matte leaves behind.
  for (let pass = 0; pass < 2; pass += 1) {
    const drop = [];
    for (const k of keep) {
      const r = Math.floor(k / cols);
      const c = k % cols;
      let n = 0;
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
        if (keep.has(nr * cols + nc)) n += 1;
      }
      if (n < 2) drop.push(k);
    }
    if (!drop.length) break;
    for (const k of drop) keep.delete(k);
  }
  // Contrast window from the upper part of the frame only: with a full-frame
  // portrait the suit is half the cells and would flatten the face into two levels.
  const upperRows = Math.round(rows * 0.55);
  const upper = [...keep].filter((k) => Math.floor(k / cols) < upperRows);
  const windowKeys = upper.length > 60 ? upper : [...keep];
  const sorted = windowKeys.map((k) => lum[k]).sort((a, b) => a - b);
  const at = (p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)))];
  const lo = at(0.08);
  const hi = at(0.88);
  const span = Math.max(1, hi - lo);
  const levels = [];
  for (let row = 0; row < rows; row += 1) {
    const line = [];
    for (let col = 0; col < cols; col += 1) {
      const k = row * cols + col;
      line.push(keep.has(k) ? Math.min(1, Math.max(0, (lum[k] - lo) / span)) : -1);
    }
    levels.push(line);
  }
  return levels;
}

/* ------------------------------------------------------------------ cards */

const CARD_LABELS = new Map();

function headerCard(theme, cfg, photoLevels) {
  const D = 12;
  const W = FULL;
  const pcols = 40;
  const prows = photoLevels.length;
  const cell = 7.8;
  const pad = 1.4;
  const px = 40;
  const py = 15;
  // The card grows with the portrait so the whole frame fits uncropped.
  const H = Math.max(420, Math.round(py + prows * cell + 16 + 24));
  const parts = [];

  parts.push(
    `<rect x="${r2(px - 8)}" y="${r2(py - 8)}" width="${r2(pcols * cell + 16)}" height="${r2(prows * cell + 16)}" rx="12" fill="${theme.portraitPanel || theme.panel}" stroke="${theme.border}" stroke-width="1.5"/>`
  );

  for (let c = 0; c < pcols; c += 1) {
    const cells = [];
    for (let r = 0; r < prows; r += 1) {
      const norm = photoLevels[r][c];
      if (theme.portraitWhite && norm < 0) continue;
      const level = theme.portraitWhite
        ? Math.round(Math.min(1, Math.max(0, norm)) * 6)
        : theme === THEMES.dark
          ? Math.round(Math.pow(norm, DARK_GAMMA) * 6)
          : Math.round((1 - norm) * 6);
      const pfill = theme.portraitColorFn ? theme.portraitColorFn(level, c / (pcols - 1)) : theme.portrait[level];
      cells.push(sq(px + c * cell, py + r * cell, cell - pad, pfill, { rx: 1.7 }));
    }
    parts.push(`<g class="pop"${delays(c * 20)}>${cells.join('')}</g>`);
  }

  // Continuous, low amplitude: a soft scan bar crossing the portrait so the card
  // is never completely still during the long hold. One element, 12s, no flash.
  const scanW = 92;
  const scanX0 = px - 8;
  const scanSpan = pcols * cell + 16;
  parts.push(
    `<defs><linearGradient id="scan" x1="0" y1="0" x2="1" y2="0">` +
      `<stop offset="0" stop-color="${theme.glint}" stop-opacity="0"/>` +
      `<stop offset="0.5" stop-color="${theme.glint}" stop-opacity="0.26"/>` +
      `<stop offset="1" stop-color="${theme.glint}" stop-opacity="0"/>` +
      `</linearGradient></defs>` +
      `<g class="scan"><rect x="${r2(scanX0 - scanW * 1.5)}" y="${r2(py - 8)}" width="${scanW}" height="${r2(prows * cell + 16)}" fill="url(#scan)"/></g>`
  );

  const avail = W - 440 - 40;
  const nx = 440;
  const nameFull = String(cfg.name).slice(0, 16);
  const colsOf = (str) => str.length * 6 - 1;
  const fit = (str) => Math.min(18, Math.floor(avail / colsOf(str)));
  // The whole name on one line, cells sized so it always fits the 800px column.
  const nameLines = [nameFull];
  const ncell = Math.min(...nameLines.map(fit));
  const lineGap = 18;
  const lineH = 7 * ncell;
  const blockH = nameLines.length * lineH + (nameLines.length - 1) * lineGap;
  const midY = Math.round(H / 2);
  const ny = Math.round(midY - blockH / 2 - 34);
  const roleY = ny + blockH + 60;
  const locY = roleY + 34;
  const noiseRng = rng(`graph:${cfg.username}`);

  let columnBase = 0;
  nameLines.forEach((line, li) => {
    const lineY = ny + li * (lineH + lineGap);
    const cols = colsOf(line);
    for (let c = 0; c < cols; c += 1) {
      const cells = [];
      for (let r = 0; r < 7; r += 1) {
        const shade = Math.floor(noiseRng() * 5);
        cells.push(sq(nx + c * ncell, lineY + r * ncell, ncell - 2.2, theme.shades[shade], { rx: 2.2 }));
      }
      parts.push(`<g class="noise" opacity="0"${delays((columnBase + c) * 14)}>${cells.join('')}</g>`);
    }
    for (let c = 0; c < cols; c += 1) {
      const gi = Math.floor(c / 6);
      const gc = c % 6;
      if (gc === 5) continue;
      const rows = glyph(line[gi]);
      const cells = [];
      for (let r = 0; r < 7; r += 1) {
        if (rows[r][gc] !== '#') continue;
        cells.push(sq(nx + c * ncell, lineY + r * ncell, ncell - 2.2, null, { rx: 2.2 }));
      }
      if (!cells.length) continue;
      const delay = [(700 + (columnBase + c) * 26), (2500 + (columnBase + c) * 26)];
      const dl = Array.isArray(delay) ? delay.map((m) => `${m}ms`).join(',') : `${delay}ms`;
      let fillAttr = `fill="${theme.shades[4]}" style="animation-delay:${dl}"`;
      if (theme.nameColorFn) {
        const t = cols > 1 ? c / (cols - 1) : 0;
        fillAttr = `fill="${theme.nameColorFn(t)}" style="--c:${theme.nameColorFn(t)};--g:${theme.glintColorFn(t)};animation-delay:${dl}"`;
      }
      parts.push(`<g class="name" ${fillAttr}>${cells.join('')}</g>`);
    }
    columnBase += cols + 1;
  });

  parts.push(txt(440, roleY, cut(cfg.role, 780, 22), { size: 22, fill: theme.text, cls: 'fade', delay: 1500 }));
  parts.push(txt(440, locY, cfg.location, { size: 17, fill: theme.muted, cls: 'fade', delay: 1650 }));

  const css = `${animCss(D)}
.name{animation:${theme.nameColorFn ? `pop ${D}s linear infinite` : `pop ${D}s linear infinite,glint ${D}s linear infinite`}}
.noise{animation:noise ${D}s linear infinite}
@keyframes glint{${theme.nameColorFn ? '0%,24%{fill:var(--c)}29%{fill:var(--g)}34%,100%{fill:var(--c)}' : `0%,24%{fill:${theme.shades[4]}}29%{fill:${theme.glint}}34%,100%{fill:${theme.shades[4]}}`}}
@keyframes noise{0%{opacity:0}4%{opacity:.95}24%{opacity:.95}32%,100%{opacity:0}}
.scan{animation:scan ${D}s linear infinite}
@keyframes scan{0%{transform:translateX(0)}100%{transform:translateX(${r2(scanSpan + 2 * scanW)}px)}}`;

  return {
    name: 'header',
    w: W,
    h: H,
    theme,
    body: parts.join('\n'),
    css,
    label: `${cfg.name} — ${cfg.role}, ${cfg.location}`,
  };
}

/* ------------------------------------------- hero card: the photograph itself */
// The hero card carries George's own photograph beside his name. The JPEG is
// embedded byte for byte at its natural size: no resampling, no crop of the
// subject. The screenshot he sent has a strip of phone UI across the top; that
// strip is clipped out of the viewport, the file itself is untouched.
function headerCardReal(theme, cfg, photo) {
  const D = 12;
  const pad = photo.bare ? 0 : 26;
  const px = 36;
  const py = 36;
  const scale = photo.scale || 1;
  const pw = Math.round(photo.w * scale);
  const ph = Math.round(photo.h * scale);
  const clipTop = Math.round((photo.clipTop || 0) * scale);
  const visH = ph - clipTop;
  const panelW = pw + pad * 2;
  const panelH = visH + pad * 2;
  const H = py * 2 + panelH;
  const nx = px + panelW + 56;
  const nameFull = String(cfg.name).slice(0, 16);
  const colsOf = (str) => str.length * 6 - 1;
  const widest = colsOf(nameFull);
  const W = photo.cardW || Math.round(nx + 44 + widest * (photo.cell || 11));
  const avail = W - nx - 44;
  const parts = [];

  parts.push(
    `<rect x="${px}" y="${py}" width="${panelW}" height="${panelH}" rx="12" fill="${photo.bare ? theme.panel : '#FFFFFF'}" stroke="${theme.border}" stroke-width="1.5"/>` +
      `<defs><clipPath id="photo"><rect x="${px + pad + 1}" y="${py + pad + 1}" width="${pw - 2}" height="${visH - 2}" rx="11"/></clipPath></defs>` +
      `<g clip-path="url(#photo)"><image x="${px + pad}" y="${py + pad - clipTop}" width="${pw}" height="${ph}" preserveAspectRatio="none" href="data:image/jpeg;base64,${photo.b64}"/></g>`
  );

  // The whole name on one line, cells sized so it always fits the column.
  const nameLines = [nameFull];
  const ncell = Math.min(18, Math.floor(avail / widest));
  const lineH = 7 * ncell;
  const lineGap = 0;
  // Name, role and place read as one block, centred on the card's height.
  const blockH = lineH + 62 + 36;
  const midY = Math.round(H / 2);
  const ny = Math.round(midY - blockH / 2);
  const roleY = ny + lineH + 62;
  const locY = roleY + 36;
  const noiseRng = rng(`graph:${cfg.username}`);

  let columnBase = 0;
  nameLines.forEach((line, li) => {
    const lineY = ny + li * (lineH + lineGap);
    const cols = colsOf(line);
    for (let c = 0; c < cols; c += 1) {
      const cells = [];
      for (let r = 0; r < 7; r += 1) {
        const shade = Math.floor(noiseRng() * 5);
        cells.push(sq(nx + c * ncell, lineY + r * ncell, ncell - 2.2, theme.shades[shade], { rx: 2.2 }));
      }
      parts.push(`<g class="noise" opacity="0"${delays((columnBase + c) * 14)}>${cells.join('')}</g>`);
    }
    for (let c = 0; c < cols; c += 1) {
      const gi = Math.floor(c / 6);
      const gc = c % 6;
      if (gc === 5) continue;
      const rows = glyph(line[gi]);
      const cells = [];
      for (let r = 0; r < 7; r += 1) {
        if (rows[r][gc] !== '#') continue;
        cells.push(sq(nx + c * ncell, lineY + r * ncell, ncell - 2.2, null, { rx: 2.2 }));
      }
      if (!cells.length) continue;
      const dl = `${700 + (columnBase + c) * 26}ms,${2500 + (columnBase + c) * 26}ms`;
      let fillAttr = `fill="${theme.shades[4]}" style="animation-delay:${dl}"`;
      if (theme.nameColorFn) {
        const t = cols > 1 ? c / (cols - 1) : 0;
        fillAttr = `fill="${theme.nameColorFn(t)}" style="--c:${theme.nameColorFn(t)};--g:${theme.glintColorFn(t)};animation-delay:${dl}"`;
      }
      parts.push(`<g class="name" ${fillAttr}>${cells.join('')}</g>`);
    }
    columnBase += cols + 1;
  });

  parts.push(txt(nx, roleY, cut(cfg.role, W - nx - 44, 24), { size: 24, fill: theme.text, cls: 'fade', delay: 1500 }));
  parts.push(txt(nx, locY, cfg.location, { size: 18, fill: theme.muted, cls: 'fade', delay: 1650 }));

  const css = `${animCss(D)}
.name{animation:${theme.nameColorFn ? `pop ${D}s linear infinite` : `pop ${D}s linear infinite,glint ${D}s linear infinite`}}
.noise{animation:noise ${D}s linear infinite}
@keyframes glint{${theme.nameColorFn ? '0%,24%{fill:var(--c)}29%{fill:var(--g)}34%,100%{fill:var(--c)}' : `0%,24%{fill:${theme.shades[4]}}29%{fill:${theme.glint}}34%,100%{fill:${theme.shades[4]}}`}}
@keyframes noise{0%{opacity:0}4%{opacity:.95}24%{opacity:.95}32%,100%{opacity:0}}`;

  return {
    name: 'header',
    w: W,
    h: H,
    theme,
    body: parts.join('\n'),
    css,
    label: `${cfg.name} — ${cfg.role}, ${cfg.location}`,
  };
}

function aboutCard(theme, cfg) {
  const D = 11;
  const W = FULL;
  const H = 320;
  const rows = cfg.about.slice(0, 5);
  const top = 100;
  const step = 56;
  const lineX = 52;
  const firstY = top - 6;
  const lastY = top + (rows.length - 1) * step - 6;
  const len = Math.max(0, lastY - firstY);
  const parts = [];

  parts.push(txt(40, 52, 'git log --graph --oneline', { size: 15, fill: theme.muted }));
  parts.push(
    `<line x1="40" y1="70" x2="${W - 40}" y2="70" stroke="${theme.border}" stroke-width="1"/>`
  );
  parts.push(
    `<line class="line" x1="${lineX}" y1="${r2(firstY)}" x2="${lineX}" y2="${r2(lastY)}" stroke="${theme.shades[1]}" stroke-width="2" stroke-linecap="round"/>`
  );

  rows.forEach((row, i) => {
    const y = top + i * step;
    const inner = [];
    inner.push(sq(lineX - 4.5, y - 6 - 4.5, 9, theme.shades[4], { rx: 2 }));
    inner.push(txt(76, y, hash7(row.message), { size: 15, fill: theme.shades[4] }));
    if (i === 0) inner.push(txt(160, y, '(HEAD -> main)', { size: 14, fill: theme.muted }));
    inner.push(txt(310, y, cut(row.message, 780, 17), { size: 17, fill: theme.text }));
    inner.push(txt(W - 40, y, row.date, { size: 14, fill: theme.muted, anchor: 'end' }));
    parts.push(`<g class="row"${delays(320 + i * 140)}>${inner.join('')}</g>`);
  });

  const css = `${animCss(D)}
.line{stroke-dasharray:${r2(len)};stroke-dashoffset:0;animation:draw ${D}s linear infinite}
@keyframes draw{0%{stroke-dashoffset:${r2(len)};animation-timing-function:cubic-bezier(.16,1,.3,1)}14%{stroke-dashoffset:0}88%{stroke-dashoffset:0;animation-timing-function:cubic-bezier(.4,0,1,1)}94%,100%{stroke-dashoffset:${r2(len)}}}`;

  return {
    name: 'about',
    w: W,
    h: H,
    theme,
    body: parts.join('\n'),
    css,
    label: 'About — recent work as a git log graph',
  };
}

function stackCard(theme, cfg) {
  const D = 12;
  const items = cfg.stack.slice(0, 16);
  const pad = 36;
  const gap = 12;
  const cols = 8;
  const tileW = (FULL - 72 - 84) / 8;
  const tileH = 112;
  const rows = Math.ceil(items.length / 8);
  const H = pad * 2 + rows * tileH + (rows - 1) * gap;
  const parts = [];

  items.forEach((item, i) => {
    const col = i % 8;
    const row = Math.floor(i / 8);
    const x = pad + col * (tileW + gap);
    const y = pad + row * (tileH + gap);
    const inner = [];
    inner.push(sq(x, y, tileW, theme.panel, { rx: 14, h: tileH, stroke: theme.border, sw: 1 }));
    inner.push(icon(item, x + (tileW - 26) / 2, y + 24, 26, theme.text));
    inner.push(
      txt(x + tileW / 2, y + 86, cut(item, tileW - 16, 13), { size: 13, fill: theme.muted, anchor: 'middle' })
    );
    parts.push(`<g class="flip"${delays(120 + i * 70)}>${inner.join('')}</g>`);
  });

  return {
    name: 'stack',
    w: FULL,
    h: H,
    theme,
    body: parts.join('\n'),
    css: animCss(D),
    label: `Stack — ${items.length} tools`,
  };
}

function sampleBadge(theme, x, y) {
  const w = textW('Sample data', 10) + 18;
  return (
    sq(x - w, y - 13, w, theme.panel, { rx: 6, h: 20, stroke: theme.border, sw: 1 }) +
    txt(x - w / 2, y + 1, 'Sample data', { size: 10, fill: theme.muted, anchor: 'middle' })
  );
}

function statsCard(theme, cfg, data) {
  const D = 11;
  const W = HALF;
  const H = 320;
  const items = [
    { label: 'commits', value: data.commits },
    { label: 'PRs', value: data.pullRequests },
    { label: 'issues', value: data.issues },
    { label: 'stars', value: data.stars },
    { label: 'repos', value: data.repoCount },
  ];
  const max = Math.max(...items.map((i) => i.value));
  const blocks = (v) =>
    max <= 0 ? 1 : Math.max(1, Math.round((Math.log10(v + 1) / Math.log10(max + 1)) * 9));
  const colW = (W - 56) / 5;
  const bottom = 268;
  const pitch = 17;
  const parts = [];

  parts.push(txt(28, 40, 'GitHub stats · last 12 months', { size: 13, fill: theme.muted }));
  if (data.sample) parts.push(sampleBadge(theme, W - 28, 40));

  items.forEach((item, i) => {
    const cx = 28 + i * colW + colW / 2;
    const n = blocks(item.value);
    for (let b = 0; b < n; b += 1) {
      parts.push(
        sq(cx - 23, bottom - (b + 1) * pitch, 46, theme.shades[4], {
          rx: 3,
          h: 13,
          cls: 'drop',
          delay: 200 + i * 80 + b * 45,
        })
      );
    }
    const delay = 200 + i * 80 + n * 45 + 120;
    parts.push(
      txt(cx, bottom - n * pitch - 12, String(item.value), {
        size: 24,
        fill: theme.text,
        weight: 700,
        anchor: 'middle',
        cls: 'fade',
        delay,
      })
    );
    parts.push(
      txt(cx, bottom + 26, item.label, { size: 12, fill: theme.muted, anchor: 'middle', cls: 'fade', delay })
    );
  });

  return {
    name: 'stats',
    w: W,
    h: H,
    theme,
    body: parts.join('\n'),
    css: animCss(D),
    label: `Stats — ${items.map((i) => `${i.value} ${i.label}`).join(', ')}`,
  };
}

function languagesCard(theme, cfg, data) {
  const D = 11;
  const W = HALF;
  const H = 320;
  const pad = 28;
  const total = data.languages.reduce((n, l) => n + l.size, 0) || 1;
  const ranked = data.languages.map((l) => ({ name: l.name, pct: (l.size / total) * 100 }));
  const top = ranked.slice(0, 4);
  const restPct = ranked.slice(4).reduce((n, l) => n + l.pct, 0);
  const legend = restPct > 0.5 ? [...top, { name: 'other', pct: restPct }] : top;
  const legendShade = (i) => (i < 4 ? theme.shades[4 - i] : theme.muted);
  const bounds = [];
  let acc = 0;
  for (const entry of legend) {
    acc += entry.pct;
    bounds.push(Math.round(acc));
  }
  const cellShade = (i) => {
    for (let k = 0; k < bounds.length; k += 1) if (bounds[k] > i) return legendShade(k);
    return theme.shades[0];
  };

  const parts = [];
  parts.push(txt(28, 38, 'Languages · by code size', { size: 13, fill: theme.muted }));
  if (data.sample) parts.push(sampleBadge(theme, W - 28, 38));

  const x0 = 28;
  const y0 = 64;
  const gpitch = 24;
  const gsize = 19.5;
  for (let i = 0; i < 100; i += 1) {
    const r = Math.floor(i / 10);
    const c = i % 10;
    parts.push(
      sq(x0 + c * gpitch, y0 + r * gpitch, gsize, cellShade(i), {
        rx: 3,
        cls: 'pop',
        delay: 260 + i * 12,
      })
    );
  }

  legend.forEach((entry, i) => {
    const y = 80 + i * 27;
    parts.push(sq(pad + 272, y - 11, 12, legendShade(i), { rx: 2.5 }));
    parts.push(txt(pad + 292, y, cut(entry.name, 190, 13), { size: 13, fill: theme.text }));
    parts.push(
      txt(W - pad, y, `${entry.pct.toFixed(1)}%`, { size: 12, fill: theme.muted, anchor: 'end' })
    );
  });

  return {
    name: 'languages',
    w: W,
    h: H,
    theme,
    body: parts.join('\n'),
    css: animCss(D),
    label: `Languages — ${legend.map((l) => `${l.name} ${l.pct.toFixed(1)}%`).join(', ')}`,
  };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function streakCard(theme, cfg, data) {
  const D = 14;
  const W = FULL;
  const H = 300;
  const weeks = data.calendar.weeks;
  const x0 = 64;
  const y0 = 96;
  const pitch = 16;
  const size = 13.5;
  const max = Math.max(1, ...weeks.flat().map((d) => d.count));
  const level = (c) => (c === 0 ? 0 : Math.min(4, 1 + Math.floor((c / max) * 3.999)));
  const longest = data.streaks?.longest ?? { start: null, end: null };
  const parts = [];

  parts.push(txt(44, 40, 'Contributions · last 12 months', { size: 13, fill: theme.muted }));
  if (data.sample) parts.push(sampleBadge(theme, W - 44, 40));

  // month labels
  let lastLabelX = -999;
  weeks.forEach((week, w) => {
    const first = week[0];
    if (!first) return;
    const month = new Date(`${first.date}T00:00:00Z`).getUTCMonth();
    const prev = w > 0 && weeks[w - 1][0] ? new Date(`${weeks[w - 1][0].date}T00:00:00Z`).getUTCMonth() : null;
    if (month === prev) return;
    const x = x0 + w * pitch;
    if (x - lastLabelX < 34) return;
    lastLabelX = x;
    parts.push(txt(x, 84, MONTHS[month], { size: 10.5, fill: theme.muted }));
  });

  ['Mon', 'Wed', 'Fri'].forEach((label, i) => {
    parts.push(
      txt(x0 - 10, y0 + (1 + i * 2) * pitch + size / 2 - 2, label, {
        size: 10.5,
        fill: theme.muted,
        anchor: 'end',
      })
    );
  });

  const inStreak = (date) => longest.start && date >= longest.start && date <= longest.end;
  let streakIndex = 0;

  weeks.forEach((week, w) => {
    const cells = [];
    week.forEach((day, d) => {
      const base = level(day.count);
      const glow = inStreak(day.date);
      const fill = glow ? theme.shades[Math.max(base, 2)] : theme.shades[base];
      const opts = { rx: 2.5 };
      if (glow) {
        opts.cls = 'glint';
        opts.delay = 1800 + streakIndex * 40;
        streakIndex += 1;
      }
      cells.push(sq(x0 + w * pitch, y0 + d * pitch, size, fill, opts));
    });
    parts.push(`<g class="pop"${delays(w * 18)}>${cells.join('')}</g>`);
  });

  // scale legend
  const legendY = 236;
  const legend = [];
  legend.push(txt(x0, legendY + 4, 'less', { size: 10.5, fill: theme.muted, cls: 'fade', delay: 1100 }));
  for (let i = 0; i < 5; i += 1) {
    legend.push(
      sq(x0 + 34 + i * pitch, legendY - 6, 12, theme.shades[i], { rx: 2.5, cls: 'fade', delay: 1100 })
    );
  }
  legend.push(
    txt(x0 + 34 + 5 * pitch + 8, legendY + 4, 'more', { size: 10.5, fill: theme.muted, cls: 'fade', delay: 1100 })
  );
  parts.push(legend.join(''));

  const current = data.streaks?.current ?? { days: 0, start: null, end: null };
  const stats = [
    {
      label: 'TOTAL CONTRIBUTIONS',
      value: String(data.totalContributions),
      sub: 'in the last year',
    },
    {
      label: 'CURRENT STREAK',
      value: `${current.days} ${current.days === 1 ? 'day' : 'days'}`,
      sub: current.start ? `${current.start} → ${current.end}` : 'no active streak',
    },
    {
      label: 'LONGEST STREAK',
      value: `${longest.days ?? 0} ${(longest.days ?? 0) === 1 ? 'day' : 'days'}`,
      sub: longest.start ? `${longest.start} → ${longest.end}` : 'no streak yet',
    },
  ];
  stats.forEach((stat, i) => {
    const y = 84 + i * 72;
    const delay = 900 + i * 180;
    parts.push(
      txt(980, y, stat.label, { size: 10.5, fill: theme.muted, cls: 'fade', delay, ls: 0.6 })
    );
    parts.push(
      txt(980, y + 30, stat.value, { size: 27, fill: theme.shades[4], weight: 700, cls: 'fade', delay: delay + 60 })
    );
    parts.push(txt(980, y + 50, stat.sub, { size: 10.5, fill: theme.muted, cls: 'fade', delay: delay + 120 }));
  });

  const css = `${animCss(D)}
.glint{animation:glow ${D}s linear infinite}
@keyframes glow{0%,20%{stroke:transparent;stroke-width:0;animation-timing-function:cubic-bezier(.2,0,0,1)}27%{stroke:${theme.shades[4]};stroke-width:2.4}35%,100%{stroke:transparent;stroke-width:0}}`;

  return {
    name: 'streak',
    w: W,
    h: H,
    theme,
    body: parts.join('\n'),
    css,
    label: `Contributions — ${data.totalContributions} total, current streak ${current.days} days, longest ${longest.days ?? 0} days`,
  };
}

function projectsHeadingCard(theme, cfg) {
  const D = 10;
  const W = FULL;
  const H = 120;
  const parts = [
    txt(40, 74, 'Projects', { size: 26, fill: theme.text, weight: 700, cls: 'fade' }),
    txt(W - 40, 72, `${cfg.projects.length} repositories`, {
      size: 13,
      fill: theme.muted,
      anchor: 'end',
      cls: 'fade',
      delay: 200,
    }),
  ];
  return {
    name: 'projects',
    w: W,
    h: H,
    theme,
    body: parts.join('\n'),
    css: animCss(D),
    label: `Projects — ${cfg.projects.length} repositories`,
  };
}

function projectCard(theme, project, index) {
  const D = 10;
  const W = HALF;
  const H = 200;
  const parts = [];

  parts.push(
    txt(28, 48, cut(project.name, 574, 19), {
      size: 19,
      fill: theme.shades[4],
      weight: 700,
      cls: 'fade',
      delay: 60,
    })
  );
  wrap(project.description, 13.5, W - 56, 2).forEach((line, i) => {
    parts.push(txt(28, 80 + i * 21, line, { size: 13.5, fill: theme.muted, cls: 'fade', delay: 140 + i * 60 }));
  });
  parts.push(
    `<g class="fade"${delays(320)}>${sq(28, 130, 9, theme.shades[4], { rx: 2 })}${txt(44, 138, project.language, { size: 12.5, fill: theme.muted })}</g>`
  );

  let x = 28;
  project.tags.slice(0, 3).forEach((tag, i) => {
    const label = cut(tag, 120, 10.5);
    const w = textW(label, 10.5) + 18;
    parts.push(
      `<g class="fade"${delays(380 + i * 60)}>${sq(x, 156, w, theme.panel, { rx: 6, h: 22, stroke: theme.border, sw: 1 })}${txt(x + w / 2, 171, label, { size: 10.5, fill: theme.muted, anchor: 'middle' })}</g>`
    );
    x += w + 8;
  });

  return {
    name: `project-${index + 1}`,
    w: W,
    h: H,
    theme,
    body: parts.join('\n'),
    css: animCss(D),
    label: `${project.name} — ${project.description}`,
  };
}

const LINK_META = {
  instagram: { label: 'Instagram', icon: 'Instagram' },
  github: { label: 'GitHub', icon: 'GitHub' },
  linkedin: { label: 'LinkedIn', icon: 'LinkedIn' },
  email: { label: 'Email', icon: 'Mail' },
};

function linkCard(theme, key, url) {
  const D = 10;
  const W = 300;
  const H = 130;
  const meta = LINK_META[key] ?? { label: key, icon: key };
  const body = `<g class="pop">${sq(16, 16, 268, theme.panel, { rx: 14, h: 98, stroke: theme.border, sw: 1 })}${icon(
    meta.icon,
    W / 2 - 16,
    32,
    32,
    theme.text
  )}${txt(W / 2, 96, meta.label, { size: 14, fill: theme.text, anchor: 'middle' })}</g>`;
  return {
    name: `link-${key}`,
    w: W,
    h: H,
    theme,
    body,
    css: animCss(D),
    label: `${meta.label} — ${url}`,
  };
}

function footerCard(theme, cfg) {
  const D = 12;
  const W = FULL;
  const H = 150;
  const parts = [];
  parts.push(txt(45, 58, '$ git push origin main', { size: 19, fill: theme.text, cls: 'fade' }));
  parts.push(
    txt(W - 45, 58, 'Everything up-to-date', {
      size: 15,
      fill: theme.shades[4],
      anchor: 'end',
      cls: 'note',
    })
  );
  const n = 46;
  const gap = 6;
  const size = 20;
  const width = n * (size + gap) - gap;
  const x0 = (W - width) / 2;
  for (let i = 0; i < n; i += 1) {
    parts.push(
      sq(x0 + i * (size + gap), 86, size, theme.shades[4], { rx: 3, cls: 'bar', delay: 200 + i * 18 })
    );
  }
  const css = `${animCss(D)}
.bar{animation:bar ${D}s linear infinite}
.note{animation:note ${D}s linear infinite}
@keyframes bar{0%{fill:${theme.shades[0]}}22%{fill:${theme.shades[4]}}88%{fill:${theme.shades[4]}}94%,100%{fill:${theme.shades[0]}}}
@keyframes note{0%,30%{opacity:0;animation-timing-function:cubic-bezier(.16,1,.3,1)}36%{opacity:1}88%{opacity:1;animation-timing-function:cubic-bezier(.4,0,1,1)}94%,100%{opacity:0}}`;
  return {
    name: 'footer',
    w: W,
    h: H,
    theme,
    body: parts.join('\n'),
    css,
    label: 'Footer — git push origin main, everything up-to-date',
  };
}

/* ------------------------------------------------------------------ data */

function streaksFrom(weeks) {
  const days = weeks.flat();
  let longest = { days: 0, start: null, end: null };
  let run = 0;
  let runStart = null;
  for (const d of days) {
    if (d.count > 0) {
      if (run === 0) runStart = d.date;
      run += 1;
      if (run > longest.days) longest = { days: run, start: runStart, end: d.date };
    } else {
      run = 0;
      runStart = null;
    }
  }
  let current = { days: 0, start: null, end: null };
  let i = days.length - 1;
  if (i >= 0 && days[i].count === 0) i -= 1;
  if (i >= 0 && days[i].count > 0) {
    const end = days[i].date;
    let n = 0;
    let start = end;
    for (; i >= 0 && days[i].count > 0; i -= 1) {
      n += 1;
      start = days[i].date;
    }
    current = { days: n, start, end };
  }
  return { current, longest };
}

function sampleData(cfg) {
  const rand = rng(`sample:${cfg.username}`);
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const days = [];
  for (let i = 370; i >= 0; i -= 1) {
    const d = new Date(today.getTime() - i * 86400000);
    const weekend = d.getUTCDay() === 0 || d.getUTCDay() === 6;
    let count = 0;
    if (weekend) {
      if (rand() > 0.62) count = 1 + Math.floor(rand() * 3);
    } else if (rand() > 0.3) {
      count = 1 + Math.floor(rand() * 7);
    }
    days.push({ date: d.toISOString().slice(0, 10), count });
  }
  for (let i = days.length - 47; i < days.length - 20; i += 1) days[i].count = Math.max(days[i].count, 1 + Math.floor(rand() * 4));
  for (let i = days.length - 6; i < days.length; i += 1) days[i].count = Math.max(days[i].count, 1 + Math.floor(rand() * 3));

  const weeks = [];
  let week = [];
  for (const day of days) {
    const dow = new Date(`${day.date}T00:00:00Z`).getUTCDay();
    if (dow === 0 && week.length) {
      weeks.push(week);
      week = [];
    }
    week.push(day);
  }
  if (week.length) weeks.push(week);

  return {
    sample: true,
    login: cfg.username,
    followers: 4,
    repoCount: 10,
    stars: 17,
    commits: 486,
    pullRequests: 38,
    issues: 21,
    totalContributions: 612,
    languages: [
      { name: 'TypeScript', size: 412000 },
      { name: 'CSS', size: 96000 },
      { name: 'JavaScript', size: 74000 },
      { name: 'HTML', size: 38000 },
      { name: 'Python', size: 12000 },
      { name: 'Shell', size: 4000 },
    ],
    repos: [],
    calendar: { weeks },
    streaks: streaksFrom(weeks),
  };
}

async function loadData(cfg) {
  const file = path.join(HERE, 'data', 'github.json');
  try {
    await access(file);
    const data = JSON.parse(await readFile(file, 'utf8'));
    if (!data.calendar?.weeks?.length) throw new Error('calendar missing');
    data.streaks = data.streaks ?? streaksFrom(data.calendar.weeks);
    for (const project of cfg.projects) {
      const repo = (data.repos ?? []).find((r) => r.name.toLowerCase() === project.name.toLowerCase());
      if (repo?.language) project.language = repo.language;
    }
    return { ...data, sample: false };
  } catch {
    console.log('No usable profile/data/github.json — using sample data.');
    return sampleData(cfg);
  }
}

/* ------------------------------------------------------------------ README */

function picture(name, alt, width, scheme) {
  if (scheme) {
    return `<img src="profile/cards/${name}-${scheme}.svg" alt="${esc(alt)}" width="${width}">`;
  }
  return `<picture>
  <source media="(prefers-color-scheme: light)" srcset="profile/cards/${name}-light.svg">
  <img src="profile/cards/${name}-dark.svg" alt="${esc(alt)}" width="${width}">
</picture>`;
}

function readmeBody(cfg, labels, scheme) {
  const alt = (name) => labels.get(name) ?? name;
  const blocks = [];
  const line = (inner) => `<p align="center">\n${inner}\n</p>`;

  blocks.push(line(picture('header', alt('header'), '100%', scheme || HEADER_SCHEME)));
  const PAGES = 'https://georgeadel84.github.io/GeOrGeAdel84/docs/';
  blocks.push(
    line(
      SWATCHES.map(
        ([key]) =>
          `<a href="${PAGES}?palette=${key}"><img src="profile/cards/swatch-${key}.svg" width="34" height="34" alt="${key}"></a>`
      ).join('&nbsp;&nbsp;')
    )
  );
  blocks.push(
    line(`<a href="${PAGES}">These cards come in four colours, pick yours</a>`)
  );
  blocks.push(line(picture('about', alt('about'), '100%', scheme)));
  blocks.push(line(picture('stack', alt('stack'), '100%', scheme)));
  blocks.push(
    line(
      `${picture('stats', alt('stats'), '49%', scheme)}\n${picture('languages', alt('languages'), '49%', scheme)}`
    )
  );
  blocks.push(line(picture('streak', alt('streak'), '100%', scheme)));
  blocks.push(line(picture('projects', alt('projects'), '100%', scheme)));

  for (let i = 0; i < cfg.projects.length; i += 2) {
    const pair = cfg.projects.slice(i, i + 2).map((project, j) => {
      const name = `project-${i + j + 1}`;
      return `<a href="${esc(project.url)}">${picture(name, alt(name), '49%', scheme)}</a>`;
    });
    blocks.push(line(pair.join('\n')));
  }

  const links = Object.entries(cfg.links).slice(0, 4).map(([key, url]) =>
    `<a href="${esc(url)}">${picture(`link-${key}`, alt(`link-${key}`), '23%', scheme)}</a>`
  );
  blocks.push(line(links.join('\n')));
  blocks.push(line(picture('footer', alt('footer'), '100%', scheme)));

  return blocks.join('\n\n') + '\n';
}

function previewPage(cfg, labels) {
  const panel = (scheme) => `<section class="panel ${scheme}">${readmeBody(cfg, labels, scheme)}</section>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Profile cards — light and dark</title>
<style>
  :root{color-scheme:dark light}
  body{margin:0;background:#0b0b0c;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
  .wrap{display:flex;gap:24px;justify-content:center;padding:24px;align-items:flex-start;flex-wrap:wrap}
  .panel{width:1012px;padding:16px 0;border-radius:12px}
  .panel.dark{background:#0d1117}
  .panel.light{background:#ffffff}
  .panel p{margin:8px 0;text-align:center}
  img{vertical-align:middle}
  h2{color:#8b949e;font-size:13px;text-align:center;margin:8px 0 0}
</style></head>
<body><div class="wrap">
<div><h2>dark</h2>${panel('dark')}</div>
<div><h2>light</h2>${panel('light')}</div>
</div></body></html>
`;
}

/* ------------------------------------------------------------------ main */

const cfg = JSON.parse(await readFile(path.join(HERE, 'config.json'), 'utf8'));
const data = await loadData(cfg);
const photoLevels = await portraitLevels(path.join(ROOT, cfg.photo), 40);
const photoCut = await portraitCut(path.join(ROOT, cfg.photoCut || cfg.photo), 40);
// The hero card's photograph: the original file, natural size, embedded as-is.
const REAL_PHOTO = { file: 'profile/assets/photo-portrait.jpg', w: 943, h: 945, clipTop: 0, bare: true };
const realPhoto = {
  ...REAL_PHOTO,
  scale: Number(process.env.PHOTO_SCALE || 1),
  b64: (await readFile(path.join(ROOT, REAL_PHOTO.file))).toString('base64'),
};

await mkdir(CARDS, { recursive: true });
if (process.env.CARDS_DIR) await mkdir(process.env.CARDS_DIR, { recursive: true });

const PALETTE = process.env.PALETTE; // preview only: render a single theme name

// The profile README's hero card carries the white-ground portrait in both
// themes: the light card is white-on-white, the dark card frames it as a print.
// The colour switcher's palette sets keep their own palette.
const headerTheme = (t) => (PALETTE ? t : t === THEMES.dark ? THEMES.mixWhiteDark : t === THEMES.light ? THEMES.mixWhite : t);
const HEADER_SCHEME = 'dark'; // the hero card is the dark one for everyone

const builders = [
  (theme) => {
    const t = headerTheme(theme);
    return headerCardReal(t, cfg, realPhoto);
  },
  (theme) => aboutCard(theme, cfg),
  (theme) => stackCard(theme, cfg),
  (theme) => statsCard(theme, cfg, data),
  (theme) => languagesCard(theme, cfg, data),
  (theme) => streakCard(theme, cfg, data),
  (theme) => projectsHeadingCard(theme, cfg),
  ...cfg.projects.map((project, i) => (theme) => projectCard(theme, project, i)),
  ...Object.entries(cfg.links)
    .slice(0, 4)
    .map(([key, url]) => (theme) => linkCard(theme, key, url)),
  (theme) => footerCard(theme, cfg),
];

const labels = new Map();
const pngDir = process.env.PREVIEW_PNG;
if (pngDir) await mkdir(pngDir, { recursive: true });

let count = 0;
let bytes = 0;

const CARDS_DIR = process.env.CARDS_DIR || CARDS; // palette sets for the Pages switcher
const SUFFIX = process.env.SUFFIX || null; // output filename suffix for palette sets
const ONLY = process.env.ONLY; // preview only: render cards whose name starts with this
const themeNames = PALETTE ? [PALETTE] : ['light', 'dark'];

for (const themeName of themeNames) {
  const theme = THEMES[themeName];
  for (const build of builders) {
    const spec = build(theme);
    if (ONLY && !spec.name.startsWith(ONLY)) continue;
    labels.set(spec.name, spec.label);
    const svg = await card(spec);
    const image = sharp(Buffer.from(svg));
    const meta = await image.metadata();
    if (meta.width !== spec.w || meta.height !== spec.h) {
      throw new Error(`${spec.name}-${themeName}.svg is ${meta.width}x${meta.height}, expected ${spec.w}x${spec.h}`);
    }
    const out = path.join(CARDS_DIR, `${spec.name}-${SUFFIX || themeName}.svg`);
    await writeFile(out, svg);
    bytes += Buffer.byteLength(svg);
    count += 1;
    if (pngDir) await image.png().toFile(path.join(pngDir, `${spec.name}-${themeName}.png`));
  }
}

// Small colour squares for the README, one per palette, each linking to that
// palette on the switcher page. GitHub strips scripts from a README, so a real
// button cannot live there; these are links that open the page already set.
const SWATCHES = [
  ['red', '#E1141A'],
  ['green', '#18B84E'],
  ['blue', '#1687C8'],
  ['mix', null],
];
function swatchSvg(colour) {
  const fill = colour
    ? `<rect x="1.5" y="1.5" width="37" height="37" rx="10" fill="${colour}"/>`
    : `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#E1141A"/><stop offset=".5" stop-color="#18B84E"/><stop offset="1" stop-color="#1687C8"/></linearGradient></defs><rect x="1.5" y="1.5" width="37" height="37" rx="10" fill="url(#g)"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40" role="img" aria-label="colour palette"><title>colour palette</title>${fill}<rect x="1.5" y="1.5" width="37" height="37" rx="10" fill="none" stroke="#000" stroke-opacity=".16" stroke-width="1"/></svg>`;
}

if (!PALETTE && !ONLY) {
  await writeFile(path.join(ROOT, 'README.md'), readmeBody(cfg, labels, null));
  await writeFile(path.join(ROOT, 'preview.html'), previewPage(cfg, labels));
  for (const [key, colour] of SWATCHES) {
    await writeFile(path.join(CARDS, `swatch-${key}.svg`), swatchSvg(colour));
  }
}

console.log(`Rendered ${count} SVGs → profile/cards/ (${Math.round(bytes / 1024)} KB total)`);
console.log(`Wrote README.md and preview.html${data.sample ? ' (sample data)' : ''}`);
