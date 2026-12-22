// Lengths are metres everywhere inside. These turn them into what people read
// and type: millimetres, metres, or feet and inches with fractions.
const FT = 0.3048, IN = 0.0254;
const PER = { mm: 1000, cm: 100, m: 1, ft: 1 / FT, in: 1 / IN };
const SIZE = { mm: 0.001, cm: 0.01, m: 1, ft: FT, feet: FT, foot: FT, "'": FT, in: IN, inch: IN, inches: IN, '"': IN };

export const LENGTHS = { mm: 'Millimetres', cm: 'Centimetres', m: 'Metres', ft: 'Feet and inches', in: 'Inches' };
export const imperial = u => u === 'ft' || u === 'in';

const trim = (v, n) => { const s = v.toFixed(n); return +s === 0 ? (0).toFixed(n) : s; };

function fraction(inches, den) {
  let n = Math.round(inches * den), d = den;
  const whole = Math.floor(n / den);
  n -= whole * den;
  while (n && n % 2 === 0) { n /= 2; d /= 2; }
  return n ? (whole ? whole + ' ' : '') + n + '/' + d : String(whole);
}

/** A length as text. `unit` adds "mm" and the like where feet marks don't already say. */
export function length(v, u = 'mm', { unit = false, den = 16 } = {}) {
  if (!isFinite(v)) return '';
  if (u === 'ft' || u === 'in') {
    const t = Math.round(Math.abs(v) / IN * den) / den, sign = v < 0 && t ? '-' : '';
    if (u === 'in') return sign + fraction(t, den) + '"';
    const ft = Math.floor(t / 12 + 1e-9);
    return sign + (ft ? ft + "' " : '') + fraction(t - ft * 12, den) + '"';
  }
  const s = u === 'mm' ? trim(v * 1000, Math.abs(v * 1000 - Math.round(v * 1000)) > 0.05 ? 1 : 0) : u === 'cm' ? trim(v * 100, 1) : trim(v, 3);
  return unit ? s + ' ' + u : s;
}
export const area = (v, u = 'mm') => imperial(u) ? Math.round(v / (FT * FT)).toLocaleString('en-US') + ' SF' : trim(v, v < 100 ? 2 : 1) + ' m²';
export const volume = (v, u = 'mm') => imperial(u) ? trim(v / FT ** 3, 1) + ' CF' : trim(v, 2) + ' m³';
export const degrees = v => trim(v * 180 / Math.PI, 1).replace(/\.0$/, '') + '°';

function sum(src, u) {
  // Plain arithmetic, for "=3600/2": numbers may carry a unit of their own.
  let i = 0;
  const skip = () => { while (src[i] === ' ') i++; };
  const atom = () => {
    skip();
    if (src[i] === '(') { i++; const v = expr(); skip(); if (src[i++] !== ')') throw 0; return v; }
    if (src[i] === '-') { i++; return -atom(); }
    const m = /^(\d+\.?\d*|\.\d+)\s*(mm|cm|m|feet|foot|ft|inches|inch|in|'|")?/.exec(src.slice(i));
    if (!m) throw 0;
    i += m[0].length;
    return m[2] ? m[1] * SIZE[m[2]] * PER[u] : +m[1];
  };
  const term = () => { let v = atom(); for (;;) { skip(); if (src[i] === '*') { i++; v *= atom(); } else if (src[i] === '/') { i++; v /= atom(); } else return v; } };
  const expr = () => { let v = term(); for (;;) { skip(); if (src[i] === '+') { i++; v += term(); } else if (src[i] === '-') { i++; v -= term(); } else return v; } };
  const v = expr();
  skip();
  if (i < src.length || !isFinite(v)) throw 0;
  return v / PER[u];
}

const INCHES = '(?:(\\d+(?:\\.\\d+)?|\\.\\d+)(?:[\\s-]+(\\d+)\\s*\\/\\s*(\\d+))?|(\\d+)\\s*\\/\\s*(\\d+))';
const FEET = new RegExp(`^(-)?\\s*(\\d+(?:\\.\\d+)?|\\.\\d+)\\s*(?:'|ft|feet|foot)?(?:[\\s-]*${INCHES}\\s*(?:"|in|inches|inch)?)?$`);
const ONLY_IN = new RegExp(`^(-)?\\s*${INCHES}\\s*(?:"|in|inches|inch)$`);
const PLAIN_IN = new RegExp(`^(-)?\\s*${INCHES}\\s*(?:"|in|inches|inch)?$`);
const inches = (w, n, d, n2, d2) => (w ? +w : 0) + (n ? n / d : 0) + (n2 ? n2 / d2 : 0);

/** Text as metres, or NaN. Reads "3500", "3.5m", "12' 6 1/2\"", "12 6", "=3600/2". */
export function parseLength(text, u = 'mm') {
  let s = String(text).trim().toLowerCase().replace(/[′’‘]/g, "'").replace(/[″”“]|''/g, '"').replace(/²|³/g, '');
  if (!s) return NaN;
  s = s.replace(/(\d),(?=\d{3}(\D|$))/g, u === 'm' ? '$1.' : '$1').replace(/(\d),(?=\d)/g, '$1.');
  const eq = s[0] === '=';
  if (eq) s = s.slice(1);
  if (!eq && (imperial(u) || /['"]|ft|in|foot|feet/.test(s))) {
    let m = ONLY_IN.exec(s) || (u === 'in' && PLAIN_IN.exec(s));
    if (m) return (m[1] ? -1 : 1) * inches(m[2], m[3], m[4], m[5], m[6]) * IN;
    m = FEET.exec(s);
    if (m) {
      const bare = !/['fn"]/.test(s) && m[3] === undefined && m[6] === undefined;
      if (!(bare && u === 'in')) return (m[1] ? -1 : 1) * (m[2] * FT + inches(m[3], m[4], m[5], m[6], m[7]) * IN);
    }
  }
  try { return sum(s, u); } catch { return NaN; }
}

/** Handy steps for snapping lengths at this zoom, coarsest that is still useful. */
export function step(u, pxPerMetre) {
  const list = imperial(u) ? [12 * FT, 4 * FT, FT, 6 * IN, IN, IN / 4] : [1, 0.5, 0.1, 0.05, 0.01, 0.005];
  let best = list[0];
  for (const s of list) if (s * pxPerMetre >= 7) best = s;
  return best;
}

export const SCALES = {
  metric: [[10, '1 : 10'], [20, '1 : 20'], [25, '1 : 25'], [50, '1 : 50'], [100, '1 : 100'], [200, '1 : 200'], [500, '1 : 500'], [1000, '1 : 1000']],
  imperial: [[12, '1" = 1\'-0"'], [24, '1/2" = 1\'-0"'], [48, '1/4" = 1\'-0"'], [96, '1/8" = 1\'-0"'], [192, '1/16" = 1\'-0"'], [240, '1" = 20\'-0"'], [480, '1" = 40\'-0"']],
};
export function scaleName(s) {
  for (const list of [SCALES.metric, SCALES.imperial]) for (const [k, n] of list) if (k === s) return n;
  return '1 : ' + s;
}
