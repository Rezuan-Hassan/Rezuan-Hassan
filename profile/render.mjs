import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';
import { Blob as HbBlob, Face as HbFace, Font as HbFont, Buffer as HbBuffer, Variation as HbVariation, shape as hbShape } from 'harfbuzzjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(__dirname, 'config.json');
const DATA_PATH = path.join(__dirname, 'data', 'github.json');
const FONTS_DIR = path.join(__dirname, 'fonts');
const CARDS_DIR = path.join(__dirname, 'cards');
const README_PATH = path.join(ROOT_DIR, 'README.md');
const TRACED_FACE_PATH = path.join(__dirname, 'traced-face.svg');

// ---------------------------------------------------------------------------
// Utility helpers
// ---------------------------------------------------------------------------

function esc(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function fmt(n, digits = 2) {
  const s = Number(n).toFixed(digits);
  return s.replace(/\.?0+$/, '') || '0';
}

function pct(seconds, total) {
  return fmt((seconds / total) * 100, 3);
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function formatNumber(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function formatShortDate(iso) {
  if (!iso) return '';
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

function formatMonthDay(iso) {
  if (!iso) return '';
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function wrapText(text, maxChars, maxLines = 4) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines = [];
  let current = words[0];

  for (let i = 1; i < words.length; i += 1) {
    const word = words[i];
    if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  lines.push(current);

  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  let last = kept[maxLines - 1];
  if (last.length > maxChars - 1) {
    last = last.slice(0, Math.max(1, maxChars - 1)).trimEnd();
  }
  kept[maxLines - 1] = `${last}…`;
  return kept;
}

function fitTwoLines(text, maxWidthPx, startFontSize, minFontSize, charWidthRatio = 0.56) {
  for (let size = startFontSize; size >= minFontSize; size -= 0.5) {
    const maxChars = Math.floor(maxWidthPx / (size * charWidthRatio));
    const lines = wrapText(text, maxChars, 99);
    if (lines.length <= 2) {
      return { fontSize: size, lines };
    }
  }
  const maxChars = Math.floor(maxWidthPx / (minFontSize * charWidthRatio));
  return { fontSize: minFontSize, lines: wrapText(text, maxChars, 2) };
}

function approxTextWidth(text, fontSize, ratio = 0.6) {
  return String(text || '').length * fontSize * ratio;
}

function roundedRectPath(x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  return [
    `M${fmt(x + rr)} ${fmt(y)}`,
    `H${fmt(x + w - rr)}`,
    `A${fmt(rr)} ${fmt(rr)} 0 0 1 ${fmt(x + w)} ${fmt(y + rr)}`,
    `V${fmt(y + h - rr)}`,
    `A${fmt(rr)} ${fmt(rr)} 0 0 1 ${fmt(x + w - rr)} ${fmt(y + h)}`,
    `H${fmt(x + rr)}`,
    `A${fmt(rr)} ${fmt(rr)} 0 0 1 ${fmt(x)} ${fmt(y + h - rr)}`,
    `V${fmt(y + rr)}`,
    `A${fmt(rr)} ${fmt(rr)} 0 0 1 ${fmt(x + rr)} ${fmt(y)}`,
    'Z',
  ].join('');
}

// ---------------------------------------------------------------------------
// Icons (simple-icons with clean line-icon fallbacks on a 24x24 viewBox)
// ---------------------------------------------------------------------------

const CUSTOM_LINE_ICONS = {
  java: [
    'M8.5 18.5c-2 0-3.5-.8-3.5-1.8 0-.4.2-.8.6-1.1',
    'M15.5 18.5c2 0 3.5-.8 3.5-1.8 0-.4-.2-.8-.6-1.1',
    'M7 10.5h9.5v4c0 2.5-2 4.2-4.75 4.2S7 17 7 14.5v-4z',
    'M16.5 11.2h1.3a2 2 0 0 1 0 4h-1.3',
    'M9.8 8.2c0-1.1 1-1.3 1-2.5 0-.8-.5-1.2-.8-1.7',
    'M13.2 8.2c0-1.1 1-1.3 1-2.5 0-.8-.5-1.2-.8-1.7',
    'M6 20.5h12',
  ],
  linkedin: [
    'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z',
    'M8 10.2V17',
    'M8 7.1v.2',
    'M11.6 17v-6.8',
    'M11.6 13.1c0-1.7 1.2-2.9 2.7-2.9s2.5 1.1 2.5 2.9V17',
  ],
  email: [
    'M3.5 6.5h17a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 2 16V8a1.5 1.5 0 0 1 1.5-1.5z',
    'M2.6 7.4L12 13.4l9.4-6',
  ],
  repo: [
    'M5.5 3.5h12a1 1 0 0 1 1 1v15.5l-6.5-3.2L5.5 20V4.5a1 1 0 0 1 1-1z',
    'M9 8h6',
    'M9 11.5h4.2',
  ],
  pin: [
    'M12 21.5s-6.5-5.6-6.5-10.7a6.5 6.5 0 0 1 13 0c0 5.1-6.5 10.7-6.5 10.7z',
    'M12 13.2a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2z',
  ],
  commit: [
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    'M3 12h6',
    'M15 12h6',
  ],
  pr: [
    'M6 6.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
    'M6 21.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
    'M18 21.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
    'M6 6.5v11',
    'M12 5h3.5a2.5 2.5 0 0 1 2.5 2.5v10',
    'M14.3 2.7L12 5l2.3 2.3',
  ],
  issue: [
    'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
    'M12 12.6a1.1 1.1 0 1 0 0-2.2 1.1 1.1 0 0 0 0 2.2z',
  ],
  star: [
    'M12 3.2l2.68 5.43 6 .87-4.34 4.23 1.02 5.97L12 16.88 6.64 19.7l1.02-5.97-4.34-4.23 6-.87L12 3.2z',
  ],
  folder: [
    'M3 7.5A2 2 0 0 1 5 5.5h4.2l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-10z',
  ],
  photoshop: [
    'M4.5 4h15a1.5 1.5 0 0 1 1.5 1.5v13a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5v-13A1.5 1.5 0 0 1 4.5 4z',
    'M7.8 16V8.5h2.7a2.1 2.1 0 0 1 0 4.2H7.8',
    'M16.5 11.4c-.5-.5-1.5-.7-2.2-.3-.7.4-.6 1.3.2 1.6l1.4.5c.8.3.9 1.3.1 1.8-.8.5-2 .3-2.6-.3',
  ],
  illustrator: [
    'M4.5 4h15a1.5 1.5 0 0 1 1.5 1.5v13a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5v-13A1.5 1.5 0 0 1 4.5 4z',
    'M7.4 16l2.4-7.5L12.2 16',
    'M8.2 13.7h3.2',
    'M15.8 16v-4.8',
    'M15.8 8.6v.2',
  ],
};

function getIconPaths(slug) {
  const key = String(slug || '').toLowerCase();
  if (CUSTOM_LINE_ICONS[key]) {
    return CUSTOM_LINE_ICONS[key];
  }
  const exportName = `si${key.charAt(0).toUpperCase()}${key.slice(1)}`;
  const icon = simpleIcons[exportName];
  if (icon && icon.path) {
    return [icon.path];
  }
  // Minimal generic geometric fallback so missing slugs never break rendering.
  return ['M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z', 'M12 12l4-2.2'];
}

// ---------------------------------------------------------------------------
// Fonts & subsetting
// ---------------------------------------------------------------------------

async function loadFonts() {
  const [archivoBuf, monoBuf] = await Promise.all([
    fs.readFile(path.join(FONTS_DIR, 'Archivo.ttf')),
    fs.readFile(path.join(FONTS_DIR, 'JetBrainsMono.ttf')),
  ]);
  return { archivoBuf, monoBuf };
}

const fontSubsetCache = new Map();

async function buildFontCss({ archivoBuf, monoBuf }, { archivoText = '', monoText = '' }) {
  const rules = [];
  const entries = [
    { name: 'Archivo', buf: archivoBuf, text: archivoText, weight: '100 900' },
    { name: 'JetBrains Mono', buf: monoBuf, text: monoText, weight: '100 800' },
  ];

  for (const entry of entries) {
    const unique = [...new Set(entry.text)].sort().join('');
    if (!unique) continue;
    const cacheKey = `${entry.name}::${unique}`;
    let b64 = fontSubsetCache.get(cacheKey);
    if (!b64) {
      const subset = await subsetFont(entry.buf, unique, { targetFormat: 'woff2' });
      b64 = Buffer.from(subset).toString('base64');
      fontSubsetCache.set(cacheKey, b64);
    }
    rules.push(
      `@font-face{font-family:'${entry.name}';font-style:normal;font-weight:${entry.weight};src:url(data:font/woff2;base64,${b64}) format('woff2');}`,
    );
  }
  return rules.join('\n');
}

// ---------------------------------------------------------------------------
// Marching squares + RDP + smoothing (shared by portrait & glyph union)
// ---------------------------------------------------------------------------

function rdpSimplify(points, epsilon) {
  if (points.length <= 2) return points;
  let maxDist = 0;
  let maxIdx = 0;
  const [x1, y1] = points[0];
  const [x2, y2] = points[points.length - 1];
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;

  for (let i = 1; i < points.length - 1; i += 1) {
    const [px, py] = points[i];
    let dist;
    if (lenSq === 0) {
      dist = Math.hypot(px - x1, py - y1);
    } else {
      const t = clamp(((px - x1) * dx + (py - y1) * dy) / lenSq, 0, 1);
      dist = Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
    }
    if (dist > maxDist) {
      maxDist = dist;
      maxIdx = i;
    }
  }

  if (maxDist > epsilon) {
    const left = rdpSimplify(points.slice(0, maxIdx + 1), epsilon);
    const right = rdpSimplify(points.slice(maxIdx), epsilon);
    return left.slice(0, -1).concat(right);
  }
  return [points[0], points[points.length - 1]];
}

function chaikinSmooth(points, closed, iterations = 1) {
  let pts = points;
  for (let it = 0; it < iterations; it += 1) {
    if (pts.length < 3) break;
    const next = [];
    if (!closed) next.push(pts[0]);
    const limit = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < limit; i += 1) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[(i + 1) % pts.length];
      next.push([0.75 * x0 + 0.25 * x1, 0.75 * y0 + 0.25 * y1]);
      next.push([0.25 * x0 + 0.75 * x1, 0.25 * y0 + 0.75 * y1]);
    }
    if (!closed) next.push(pts[pts.length - 1]);
    pts = next;
  }
  return pts;
}

function polylineToSmoothPath(points, closed = false, scaleX = 1, scaleY = 1, offX = 0, offY = 0) {
  if (points.length < 2) return '';
  const tx = (p) => fmt(offX + p[0] * scaleX, 2);
  const ty = (p) => fmt(offY + p[1] * scaleY, 2);

  if (points.length === 2) {
    return `M${tx(points[0])} ${ty(points[0])}L${tx(points[1])} ${ty(points[1])}`;
  }

  if (closed) {
    const firstMid = [(points[0][0] + points[1][0]) / 2, (points[0][1] + points[1][1]) / 2];
    let d = `M${tx(firstMid)} ${ty(firstMid)}`;
    for (let i = 1; i <= points.length; i += 1) {
      const curr = points[i % points.length];
      const next = points[(i + 1) % points.length];
      const mid = [(curr[0] + next[0]) / 2, (curr[1] + next[1]) / 2];
      d += `Q${tx(curr)} ${ty(curr)} ${tx(mid)} ${ty(mid)}`;
    }
    return `${d}Z`;
  }

  let d = `M${tx(points[0])} ${ty(points[0])}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const curr = points[i];
    const next = points[i + 1];
    const mid = [(curr[0] + next[0]) / 2, (curr[1] + next[1]) / 2];
    d += `Q${tx(curr)} ${ty(curr)} ${tx(mid)} ${ty(mid)}`;
  }
  const last = points[points.length - 1];
  d += `L${tx(last)} ${ty(last)}`;
  return d;
}

function marchingSquares(field, w, h, iso) {
  const segments = [];

  const interp = (a, b) => {
    const diff = b - a;
    if (Math.abs(diff) < 1e-9) return 0.5;
    return clamp((iso - a) / diff, 0, 1);
  };

  for (let y = 0; y < h - 1; y += 1) {
    const row0 = y * w;
    const row1 = (y + 1) * w;
    for (let x = 0; x < w - 1; x += 1) {
      const v0 = field[row0 + x]; // top-left
      const v1 = field[row0 + x + 1]; // top-right
      const v2 = field[row1 + x + 1]; // bottom-right
      const v3 = field[row1 + x]; // bottom-left

      let idx = 0;
      if (v0 >= iso) idx |= 8;
      if (v1 >= iso) idx |= 4;
      if (v2 >= iso) idx |= 2;
      if (v3 >= iso) idx |= 1;
      if (idx === 0 || idx === 15) continue;

      const top = [x + interp(v0, v1), y];
      const right = [x + 1, y + interp(v1, v2)];
      const bottom = [x + interp(v3, v2), y + 1];
      const left = [x, y + interp(v0, v3)];

      switch (idx) {
        case 1:
        case 14:
          segments.push([left, bottom]);
          break;
        case 2:
        case 13:
          segments.push([bottom, right]);
          break;
        case 3:
        case 12:
          segments.push([left, right]);
          break;
        case 4:
        case 11:
          segments.push([top, right]);
          break;
        case 5: {
          const avg = (v0 + v1 + v2 + v3) * 0.25;
          if (avg >= iso) {
            segments.push([left, top], [bottom, right]);
          } else {
            segments.push([left, bottom], [top, right]);
          }
          break;
        }
        case 6:
        case 9:
          segments.push([top, bottom]);
          break;
        case 7:
        case 8:
          segments.push([left, top]);
          break;
        case 10: {
          const avg = (v0 + v1 + v2 + v3) * 0.25;
          if (avg >= iso) {
            segments.push([left, bottom], [top, right]);
          } else {
            segments.push([left, top], [bottom, right]);
          }
          break;
        }
        default:
          break;
      }
    }
  }

  return chainSegments(segments);
}

function chainSegments(segments) {
  const keyOf = (p) => `${Math.round(p[0] * 100)},${Math.round(p[1] * 100)}`;
  const adj = new Map();

  for (let i = 0; i < segments.length; i += 1) {
    const [a, b] = segments[i];
    const ka = keyOf(a);
    const kb = keyOf(b);
    if (ka === kb) continue;
    if (!adj.has(ka)) adj.set(ka, []);
    if (!adj.has(kb)) adj.set(kb, []);
    adj.get(ka).push({ i, to: b, toKey: kb });
    adj.get(kb).push({ i, to: a, toKey: ka });
  }

  const used = new Uint8Array(segments.length);
  const chains = [];

  for (let i = 0; i < segments.length; i += 1) {
    if (used[i]) continue;
    used[i] = 1;
    const [a, b] = segments[i];
    const line = [a, b];

    // Extend forward
    let currKey = keyOf(b);
    while (true) {
      const neighbors = adj.get(currKey) || [];
      const next = neighbors.find((n) => !used[n.i]);
      if (!next) break;
      used[next.i] = 1;
      line.push(next.to);
      currKey = next.toKey;
    }

    // Extend backward
    currKey = keyOf(a);
    const head = [];
    while (true) {
      const neighbors = adj.get(currKey) || [];
      const next = neighbors.find((n) => !used[n.i]);
      if (!next) break;
      used[next.i] = 1;
      head.push(next.to);
      currKey = next.toKey;
    }

    const full = head.length ? head.reverse().concat(line) : line;
    const closed =
      full.length > 3 && Math.hypot(full[0][0] - full[full.length - 1][0], full[0][1] - full[full.length - 1][1]) < 0.25;
    if (closed) full.pop();
    chains.push({ points: full, closed });
  }

  return chains;
}

function polylineLength(pts) {
  let len = 0;
  for (let i = 1; i < pts.length; i += 1) {
    len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  }
  return len;
}

function gaussianBlurField(src, w, h, sigma) {
  if (!sigma || sigma <= 0) return src;
  const radius = Math.max(1, Math.ceil(sigma * 2.5));
  const kernel = [];
  let sum = 0;
  for (let i = -radius; i <= radius; i += 1) {
    const val = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel.push(val);
    sum += val;
  }
  for (let i = 0; i < kernel.length; i += 1) kernel[i] /= sum;

  const tmp = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      let acc = 0;
      for (let k = -radius; k <= radius; k += 1) {
        const sx = clamp(x + k, 0, w - 1);
        acc += src[row + sx] * kernel[k + radius];
      }
      tmp[row + x] = acc;
    }
  }

  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let acc = 0;
      for (let k = -radius; k <= radius; k += 1) {
        const sy = clamp(y + k, 0, h - 1);
        acc += tmp[sy * w + x] * kernel[k + radius];
      }
      out[y * w + x] = acc;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// HarfBuzz tube-letter outliner with overlap/stray-line removal
// ---------------------------------------------------------------------------

function flattenGlyphCommands(cmds) {
  const polys = [];
  let cur = [];

  for (const cmd of cmds) {
    const v = cmd.values;
    if (cmd.type === 'M') {
      if (cur.length > 2) polys.push(cur);
      cur = [[v[0], v[1]]];
    } else if (cmd.type === 'L') {
      cur.push([v[0], v[1]]);
    } else if (cmd.type === 'Q') {
      const [x0, y0] = cur[cur.length - 1];
      const steps = 10;
      for (let i = 1; i <= steps; i += 1) {
        const t = i / steps;
        const mt = 1 - t;
        cur.push([
          mt * mt * x0 + 2 * mt * t * v[0] + t * t * v[2],
          mt * mt * y0 + 2 * mt * t * v[1] + t * t * v[3],
        ]);
      }
    } else if (cmd.type === 'C') {
      const [x0, y0] = cur[cur.length - 1];
      const steps = 12;
      for (let i = 1; i <= steps; i += 1) {
        const t = i / steps;
        const mt = 1 - t;
        cur.push([
          mt * mt * mt * x0 + 3 * mt * mt * t * v[0] + 3 * mt * t * t * v[2] + t * t * t * v[4],
          mt * mt * mt * y0 + 3 * mt * mt * t * v[1] + 3 * mt * t * t * v[3] + t * t * t * v[5],
        ]);
      }
    } else if (cmd.type === 'Z') {
      if (cur.length > 2) polys.push(cur);
      cur = [];
    }
  }
  if (cur.length > 2) polys.push(cur);
  return polys;
}

function windingNumber(px, py, poly) {
  let wn = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    if (y1 <= py) {
      if (y2 > py && (x2 - x1) * (py - y1) - (px - x1) * (y2 - y1) > 0) wn += 1;
    } else if (y2 <= py && (x2 - x1) * (py - y1) - (px - x1) * (y2 - y1) < 0) {
      wn -= 1;
    }
  }
  return wn;
}

function segmentsProperlyIntersect(a, b, c, d) {
  const cross = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  return ((d1 > 1e-4 && d2 < -1e-4) || (d1 < -1e-4 && d2 > 1e-4)) &&
    ((d3 > 1e-4 && d4 < -1e-4) || (d3 < -1e-4 && d4 > 1e-4));
}

function hasOverlappingContours(polys) {
  if (polys.length === 0) return false;

  // Check pairwise proper segment intersections across contours (fast bbox rejection).
  const edges = [];
  for (let pi = 0; pi < polys.length; pi += 1) {
    const poly = polys[pi];
    for (let i = 0; i < poly.length; i += 1) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.5) continue;
      edges.push({
        pi,
        i,
        len: poly.length,
        a,
        b,
        minX: Math.min(a[0], b[0]),
        maxX: Math.max(a[0], b[0]),
        minY: Math.min(a[1], b[1]),
        maxY: Math.max(a[1], b[1]),
      });
    }
  }

  for (let i = 0; i < edges.length; i += 1) {
    const e1 = edges[i];
    for (let j = i + 1; j < edges.length; j += 1) {
      const e2 = edges[j];
      if (e1.pi === e2.pi) {
        const diff = Math.abs(e1.i - e2.i);
        if (diff <= 1 || diff >= e1.len - 1) continue;
      }
      if (e1.maxX < e2.minX || e2.maxX < e1.minX || e1.maxY < e2.minY || e2.maxY < e1.minY) continue;
      if (segmentsProperlyIntersect(e1.a, e1.b, e2.a, e2.b)) return true;
    }
  }

  // Also detect wholly enclosed duplicate edges (both sides nonzero winding).
  let interiorLen = 0;
  for (const e of edges) {
    const dx = e.b[0] - e.a[0];
    const dy = e.b[1] - e.a[1];
    const elen = Math.hypot(dx, dy);
    if (elen < 4) continue;
    const mx = (e.a[0] + e.b[0]) * 0.5;
    const my = (e.a[1] + e.b[1]) * 0.5;
    const nx = (-dy / elen) * 3.5;
    const ny = (dx / elen) * 3.5;
    let w1 = 0;
    let w2 = 0;
    for (const q of polys) {
      w1 += windingNumber(mx + nx, my + ny, q);
      w2 += windingNumber(mx - nx, my - ny, q);
    }
    if (w1 !== 0 && w2 !== 0) {
      interiorLen += elen;
      if (interiorLen > 12) return true;
    }
  }
  return false;
}

function unionGlyphViaMarchingSquares(polys) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of polys) {
    for (const [x, y] of p) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  const pad = 24;
  minX -= pad;
  minY -= pad;
  maxX += pad;
  maxY += pad;

  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const res = 220;
  const step = Math.max(spanX, spanY) / res;
  const w = Math.ceil(spanX / step) + 1;
  const h = Math.ceil(spanY / step) + 1;
  const field = new Float32Array(w * h);

  // Fast nonzero winding scanline fill per pixel row.
  for (let y = 0; y < h; y += 1) {
    const py = minY + y * step;
    const events = [];
    for (const poly of polys) {
      for (let i = 0; i < poly.length; i += 1) {
        const [x1, y1] = poly[i];
        const [x2, y2] = poly[(i + 1) % poly.length];
        if ((y1 <= py && y2 > py) || (y2 <= py && y1 > py)) {
          const t = (py - y1) / (y2 - y1);
          const ix = x1 + t * (x2 - x1);
          events.push({ x: ix, dir: y2 > y1 ? 1 : -1 });
        }
      }
    }
    events.sort((a, b) => a.x - b.x);
    let wn = 0;
    let ei = 0;
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const px = minX + x * step;
      while (ei < events.length && events[ei].x <= px) {
        wn += events[ei].dir;
        ei += 1;
      }
      field[row + x] = wn !== 0 ? 1 : 0;
    }
  }

  const blurred = gaussianBlurField(field, w, h, 0.7);
  const chains = marchingSquares(blurred, w, h, 0.5);
  const parts = [];
  for (const chain of chains) {
    if (chain.points.length < 4) continue;
    const simplified = rdpSimplify(chain.points, 0.45);
    const smoothed = chaikinSmooth(simplified, chain.closed, 1);
    parts.push(polylineToSmoothPath(smoothed, chain.closed, step, step, minX, minY));
  }
  return parts.join('');
}

function createTubeTextBuilder(archivoBuf) {
  const blob = new HbBlob(archivoBuf);
  const face = new HbFace(blob, 0);
  const font = new HbFont(face);
  font.setVariations([new HbVariation('wght', 760)]);
  const upem = face.upem;
  const glyphCache = new Map();
  let cleanedCount = 0;

  function getCleanGlyphPath(glyphId) {
    if (glyphCache.has(glyphId)) return glyphCache.get(glyphId);
    const cmds = font.glyphToJson(glyphId);
    if (!cmds || cmds.length === 0) {
      glyphCache.set(glyphId, '');
      return '';
    }
    const polys = flattenGlyphCommands(cmds);
    let d;
    if (hasOverlappingContours(polys)) {
      cleanedCount += 1;
      d = unionGlyphViaMarchingSquares(polys);
    } else {
      d = font.glyphToPath(glyphId);
    }
    glyphCache.set(glyphId, d);
    return d;
  }

  function layout(text, fontSize) {
    const buf = new HbBuffer();
    buf.addText(text);
    buf.guessSegmentProperties();
    hbShape(font, buf);
    const scale = fontSize / upem;
    const glyphs = [];
    let cursorX = 0;
    let minY = Infinity;
    let maxY = -Infinity;

    for (const info of buf.getGlyphInfosAndPositions()) {
      const d = getCleanGlyphPath(info.codepoint);
      const x = cursorX + (info.xOffset || 0) * scale;
      const y = -(info.yOffset || 0) * scale;
      const ext = font.glyphExtents(info.codepoint);
      if (ext && d) {
        const top = y - ext.yBearing * scale;
        const bot = top - ext.height * scale;
        if (top < minY) minY = top;
        if (bot > maxY) maxY = bot;
      }
      if (d) {
        glyphs.push({ d, x, y, scale, advance: (info.xAdvance || 0) * scale });
      }
      cursorX += (info.xAdvance || 0) * scale;
    }

    return {
      glyphs,
      width: cursorX,
      capTop: Number.isFinite(minY) ? minY : -fontSize * 0.72,
      bottom: Number.isFinite(maxY) ? maxY : 0,
      scale,
    };
  }

  return {
    layout,
    getCleanedCount: () => cleanedCount,
  };
}

// ---------------------------------------------------------------------------
// Portrait cutout (remove white background + clean neon silhouette outline)
// ---------------------------------------------------------------------------

function floodFillBackground(rgba, w, h, channels, minBrightness, maxSaturation) {
  const bg = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  const isBgPixel = (idx) => {
    const p = idx * channels;
    if (channels >= 4 && rgba[p + 3] < 128) return true;
    const r = rgba[p] / 255;
    const g = rgba[p + 1] / 255;
    const b = rgba[p + 2] / 255;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
    const bright = 0.299 * r + 0.587 * g + 0.114 * b;
    return bright >= minBrightness && sat <= maxSaturation;
  };

  const push = (x, y) => {
    const idx = y * w + x;
    if (bg[idx]) return;
    if (!isBgPixel(idx)) return;
    bg[idx] = 1;
    queue[tail++] = idx;
  };

  for (let x = 0; x < w; x += 1) {
    push(x, 0);
    push(x, h - 1);
  }
  for (let y = 0; y < h; y += 1) {
    push(0, y);
    push(w - 1, y);
  }

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % w;
    const y = (idx - x) / w;
    if (x > 0) push(x - 1, y);
    if (x < w - 1) push(x + 1, y);
    if (y > 0) push(x, y - 1);
    if (y < h - 1) push(x, y + 1);
  }

  return bg;
}

function buildCutoutAlphaAndDecontaminate(rgba, w, h, channels, bgMask) {
  // Compute signed-like distance to background using 2-pass BFS so feathering
  // and white-fringe decontamination only touch the thin edge band.
  const distToBg = new Int16Array(w * h);
  distToBg.fill(-1);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  for (let i = 0; i < w * h; i += 1) {
    if (bgMask[i]) {
      distToBg[i] = 0;
      queue[tail++] = i;
    }
  }

  const maxBand = 4;
  while (head < tail) {
    const idx = queue[head++];
    const d = distToBg[idx];
    if (d >= maxBand) continue;
    const x = idx % w;
    const y = (idx - x) / w;
    const nextD = d + 1;
    if (x > 0 && distToBg[idx - 1] === -1) { distToBg[idx - 1] = nextD; queue[tail++] = idx - 1; }
    if (x < w - 1 && distToBg[idx + 1] === -1) { distToBg[idx + 1] = nextD; queue[tail++] = idx + 1; }
    if (y > 0 && distToBg[idx - w] === -1) { distToBg[idx - w] = nextD; queue[tail++] = idx - w; }
    if (y < h - 1 && distToBg[idx + w] === -1) { distToBg[idx + w] = nextD; queue[tail++] = idx + w; }
  }

  const out = Buffer.from(rgba);
  const alphaField = new Float32Array(w * h);

  for (let i = 0; i < w * h; i += 1) {
    const p = i * channels;
    if (bgMask[i]) {
      out[p + 3] = 0;
      alphaField[i] = 0;
      continue;
    }
    const d = distToBg[i];
    if (d >= 1 && d <= 3) {
      const r = rgba[p];
      const g = rgba[p + 1];
      const b = rgba[p + 2];
      const maxC = Math.max(r, g, b) / 255;
      const minC = Math.min(r, g, b) / 255;
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      const bright = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

      // Softly feather white-blended anti-aliased edge pixels while keeping saturated skin solid.
      let a = 1;
      if (sat < 0.22 && bright > 0.32) {
        a = clamp((0.88 - bright) / 0.56, 0, 1);
      } else if (d === 1) {
        a = 0.88;
      }

      // Un-multiply white background spill from semi-transparent edge pixels.
      if (a > 0.08 && a < 0.99 && sat < 0.25) {
        out[p] = clamp(Math.round((r - 255 * (1 - a)) / a), 0, 255);
        out[p + 1] = clamp(Math.round((g - 255 * (1 - a)) / a), 0, 255);
        out[p + 2] = clamp(Math.round((b - 255 * (1 - a)) / a), 0, 255);
      } else if (d === 1 && sat < 0.18 && bright > 0.55) {
        // Darken pale gray halo fringe right next to dark hair/shoulders.
        const darken = clamp(1 - (bright - 0.55) * 0.85, 0.35, 1);
        out[p] = Math.round(r * darken);
        out[p + 1] = Math.round(g * darken);
        out[p + 2] = Math.round(b * darken);
      }

      // Slight smooth feather right at the 1px rim for clean compositing on dark cards.
      if (d === 1) a = Math.min(a, 0.92);
      out[p + 3] = Math.round(a * 255);
      alphaField[i] = a;
    } else {
      alphaField[i] = out[p + 3] / 255;
    }
  }

  // Smooth the cutout edge alpha slightly (3x3 weighted) on boundary pixels only.
  const finalAlpha = new Float32Array(alphaField);
  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const i = y * w + x;
      const d = distToBg[i];
      if (d < 0 || d > 2) continue;
      let sum = alphaField[i] * 4;
      let wt = 4;
      sum += alphaField[i - 1] * 2 + alphaField[i + 1] * 2 + alphaField[i - w] * 2 + alphaField[i + w] * 2;
      wt += 8;
      sum += alphaField[i - w - 1] + alphaField[i - w + 1] + alphaField[i + w - 1] + alphaField[i + w + 1];
      wt += 4;
      const avg = sum / wt;
      if (bgMask[i]) {
        finalAlpha[i] = 0;
        out[i * channels + 3] = 0;
      } else {
        finalAlpha[i] = avg;
        out[i * channels + 3] = Math.round(clamp(avg, 0, 1) * 255);
      }
    }
  }

  return { rgba: out, alphaField: finalAlpha };
}

async function preparePortrait(config) {
  const portraitPath = path.join(__dirname, config.portrait);
  const tc = config.tracing || {};
  const oc = tc.outline || {};
  // Use a clean crisp working resolution so the embedded cutout stays sharp & lightweight.
  const targetHeight = 520;

  let img = sharp(portraitPath).rotate();
  const meta = await img.metadata();
  if (tc.crop && tc.crop.width && tc.crop.height) {
    img = img.extract({
      left: Math.round(tc.crop.left || 0),
      top: Math.round(tc.crop.top || 0),
      width: Math.round(tc.crop.width),
      height: Math.round(tc.crop.height),
    });
  }

  const { data: raw, info } = await img
    .resize({ height: targetHeight, withoutEnlargement: false })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  const channels = info.channels;

  // Detect real transparency in photo.
  let transparentCount = 0;
  for (let i = 0; i < w * h; i += 1) {
    if (raw[i * channels + 3] < 240) transparentCount += 1;
  }
  const hasTransparency = transparentCount > w * h * 0.01;

  let cutoutRgba;
  let fgField = new Float32Array(w * h);
  let bgMask;

  if (hasTransparency) {
    cutoutRgba = Buffer.from(raw);
    bgMask = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i += 1) {
      const a = raw[i * channels + 3] / 255;
      fgField[i] = a;
      if (a < 0.1) bgMask[i] = 1;
    }
  } else {
    bgMask = floodFillBackground(raw, w, h, channels, oc.bgMinBrightness ?? 0.84, oc.bgMaxSaturation ?? 0.16);
    const cleaned = buildCutoutAlphaAndDecontaminate(raw, w, h, channels, bgMask);
    cutoutRgba = cleaned.rgba;
    for (let i = 0; i < w * h; i += 1) {
      fgField[i] = cleaned.alphaField[i] > 0.35 ? 1 : 0;
    }
  }

  let bgTotal = 0;
  for (let i = 0; i < w * h; i += 1) {
    if (bgMask[i]) bgTotal += 1;
  }
  const bgFraction = bgTotal / (w * h);

  // Tightly crop around the foreground subject (removing blank top/side white space).
  let minX = w;
  let maxX = 0;
  let minY = h;
  let maxY = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (cutoutRgba[(y * w + x) * channels + 3] > 20) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (minX >= maxX || minY >= maxY) {
    minX = 0;
    minY = 0;
    maxX = w - 1;
    maxY = h - 1;
  }

  const cropPadX = 0;
  const cropPadTop = 16;
  const cropLeft = Math.max(0, minX - cropPadX);
  const cropTop = Math.max(0, minY - cropPadTop);
  const cropRight = Math.min(w, maxX + cropPadX + 1);
  const cropBottom = h; // keep shoulders anchored to bottom edge
  const cw = cropRight - cropLeft;
  const ch = cropBottom - cropTop;

  // Build cropped RGBA buffer & cropped foreground field for contour tracing.
  const croppedRgba = Buffer.alloc(cw * ch * 4);
  const croppedFg = new Float32Array(cw * ch);
  for (let y = 0; y < ch; y += 1) {
    const sy = cropTop + y;
    const srcStart = (sy * w + cropLeft) * 4;
    const dstStart = y * cw * 4;
    cutoutRgba.copy(croppedRgba, dstStart, srcStart, srcStart + cw * 4);
    for (let x = 0; x < cw; x += 1) {
      croppedFg[y * cw + x] = fgField[sy * w + (cropLeft + x)];
    }
  }

  // Encode background-removed portrait as PNG data URI (universally supported inside SVG).
  const pngBuf = await sharp(croppedRgba, { raw: { width: cw, height: ch, channels: 4 } })
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toBuffer();
  const dataUri = `data:image/png;base64,${pngBuf.toString('base64')}`;

  // Trace ONLY the outer silhouette edge cleanly using marching squares.
  const smoothFg = gaussianBlurField(croppedFg, cw, ch, 0.9);
  const rawOutline = marchingSquares(smoothFg, cw, ch, 0.5);
  const outlineStrokes = [];
  for (const chain of rawOutline) {
    if (chain.points.length < (oc.minPoints ?? 25)) continue;
    const len = polylineLength(chain.points);
    if (len < 30) continue;
    const simplified = rdpSimplify(chain.points, oc.epsilon ?? 1.0);
    if (simplified.length < 2) continue;
    const smoothed = chaikinSmooth(simplified, chain.closed, oc.smoothIterations ?? 2);
    outlineStrokes.push({
      d: polylineToSmoothPath(smoothed, chain.closed),
      length: len,
      closed: chain.closed,
    });
  }
  outlineStrokes.sort((a, b) => b.length - a.length);

  return {
    width: cw,
    height: ch,
    dataUri,
    pngBytes: pngBuf.length,
    hasTransparency,
    bgFraction,
    sourceSize: `${meta.width}x${meta.height}`,
    outlineStrokes,
  };
}

// ---------------------------------------------------------------------------
// Data loader (real fetched data or clearly labeled sample data)
// ---------------------------------------------------------------------------

function buildSampleData(config) {
  const today = new Date();
  const weeks = [];
  const pattern = [0, 1, 2, 0, 3, 1, 4, 2, 1, 0, 5, 3, 2, 1];
  let total = 0;
  let longest = 0;
  let longestStart = null;
  let longestEnd = null;
  let run = 0;
  let runStart = null;
  const start = new Date(today);
  start.setUTCDate(start.getUTCDate() - 364);
  // Align to Sunday
  start.setUTCDate(start.getUTCDate() - start.getUTCDay());

  for (let wIdx = 0; wIdx < 53; wIdx += 1) {
    const days = [];
    for (let dIdx = 0; dIdx < 7; dIdx += 1) {
      const d = new Date(start);
      d.setUTCDate(start.getUTCDate() + wIdx * 7 + dIdx);
      if (d > today) break;
      const iso = d.toISOString().slice(0, 10);
      let count = pattern[(wIdx * 5 + dIdx * 3) % pattern.length];
      if (wIdx >= 18 && wIdx <= 20) count = Math.max(2, count);
      if (wIdx >= 50) count = dIdx % 2 === 0 ? 3 : 1;
      total += count;
      if (count > 0) {
        if (run === 0) runStart = iso;
        run += 1;
        if (run > longest) {
          longest = run;
          longestStart = runStart;
          longestEnd = iso;
        }
      } else {
        run = 0;
        runStart = null;
      }
      days.push({ date: iso, contributionCount: count, weekday: dIdx });
    }
    if (days.length) weeks.push(days);
  }

  const flat = weeks.flat();
  let current = 0;
  let curStart = null;
  let curEnd = null;
  for (let i = flat.length - 1; i >= 0; i -= 1) {
    if (flat[i].contributionCount > 0) {
      if (!curEnd) curEnd = flat[i].date;
      current += 1;
      curStart = flat[i].date;
    } else if (i < flat.length - 1) {
      break;
    }
  }

  return {
    username: config.username,
    isSample: true,
    fetchedAt: today.toISOString(),
    range: {
      from: flat[0]?.date || '',
      to: flat[flat.length - 1]?.date || '',
    },
    stats: {
      commits: 412,
      pullRequests: 18,
      issues: 9,
      stars: 24,
      repos: 16,
      followers: 12,
    },
    languages: [
      { name: 'Dart', bytes: 38000, percent: 38.0 },
      { name: 'JavaScript', bytes: 26000, percent: 26.0 },
      { name: 'Kotlin', bytes: 17000, percent: 17.0 },
      { name: 'Python', bytes: 10000, percent: 10.0 },
      { name: 'Java', bytes: 6000, percent: 6.0 },
      { name: 'C++', bytes: 3000, percent: 3.0 },
    ],
    contributions: {
      total,
      weeks,
      currentStreak: { count: current, start: curStart, end: curEnd },
      longestStreak: { count: longest, start: longestStart, end: longestEnd },
    },
  };
}

async function loadData(config) {
  try {
    const raw = await fs.readFile(DATA_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return { ...parsed, isSample: false };
  } catch {
    return buildSampleData(config);
  }
}

// ---------------------------------------------------------------------------
// SVG frame & CSS animation generator
// ---------------------------------------------------------------------------

function makeSvg({ id, width, height, palette, isDark, fontCss, cssRules, defsExtra = '', content, alt }) {
  const glowFilter = isDark
    ? `<filter id="${id}-glow" filterUnits="userSpaceOnUse" x="0" y="0" width="${width}" height="${height}">
      <feGaussianBlur in="SourceGraphic" stdDeviation="3.6" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>`
    : '';

  const baseCss = `
    text { font-kerning: normal; }
    .tube {
      fill: none;
      stroke-linecap: round;
      stroke-linejoin: round;
      stroke-dashoffset: 0;
      opacity: 1;
    }
    .core {
      fill: none;
      stroke-linecap: round;
      stroke-linejoin: round;
      stroke-dashoffset: 0;
      opacity: 0.92;
    }
    .reveal { opacity: 1; }
    @media (prefers-reduced-motion: reduce) {
      * { animation: none !important; }
      .tube, .core { opacity: 1 !important; stroke-dashoffset: 0 !important; }
      .reveal { opacity: 1 !important; }
      .clip-anim { width: 100% !important; transform: scaleX(1) !important; }
      .pulse-bar { opacity: 0 !important; }
    }
  `;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(alt)}">
  <title>${esc(alt)}</title>
  <defs>
    ${glowFilter}
    ${defsExtra}
  </defs>
  <style><![CDATA[
${fontCss}
${baseCss}
${cssRules}
  ]]></style>
  <rect x="0.75" y="0.75" width="${width - 1.5}" height="${height - 1.5}" rx="18" fill="${palette.card}" stroke="${palette.edge}" stroke-width="1.5"/>
  ${content}
</svg>
`;
}

function drawTubeKeyframes(name, totalDur, startSec, endSec, offSec, fadeOutDur = 0.55) {
  const s = clamp(startSec / totalDur, 0, 0.98) * 100;
  const e = clamp(endSec / totalDur, (startSec + 0.05) / totalDur, (offSec - 0.05) / totalDur) * 100;
  const offStart = clamp(offSec / totalDur, e / 100 + 0.002, 0.97) * 100;
  const offEnd = clamp((offSec + fadeOutDur) / totalDur, offStart / 100 + 0.005, 0.995) * 100;
  const sPre = Math.max(0, s - 0.05);

  return `@keyframes ${name}{
    0%,${fmt(sPre, 3)}%{stroke-dashoffset:1;opacity:0;}
    ${fmt(s, 3)}%{stroke-dashoffset:1;opacity:1;}
    ${fmt(e, 3)}%,${fmt(offStart, 3)}%{stroke-dashoffset:0;opacity:1;}
    ${fmt(offEnd, 3)}%,100%{stroke-dashoffset:1;opacity:0;}
  }`;
}

function fadeKeyframes(name, totalDur, startSec, endSec, offSec, targetOpacity = 1, fadeOutDur = 0.5) {
  const s = clamp(startSec / totalDur, 0, 0.98) * 100;
  const e = clamp(endSec / totalDur, (startSec + 0.04) / totalDur, (offSec - 0.04) / totalDur) * 100;
  const offStart = clamp(offSec / totalDur, e / 100 + 0.002, 0.97) * 100;
  const offEnd = clamp((offSec + fadeOutDur) / totalDur, offStart / 100 + 0.005, 0.995) * 100;

  return `@keyframes ${name}{
    0%,${fmt(s, 3)}%{opacity:0;}
    ${fmt(e, 3)}%,${fmt(offStart, 3)}%{opacity:${fmt(targetOpacity, 3)};}
    ${fmt(offEnd, 3)}%,100%{opacity:0;}
  }`;
}

function clipWidthKeyframes(name, totalDur, startSec, endSec, offSec, targetWidth, fadeOutDur = 0.5) {
  const s = clamp(startSec / totalDur, 0, 0.98) * 100;
  const e = clamp(endSec / totalDur, (startSec + 0.04) / totalDur, (offSec - 0.04) / totalDur) * 100;
  const offStart = clamp(offSec / totalDur, e / 100 + 0.002, 0.97) * 100;
  const offEnd = clamp((offSec + fadeOutDur) / totalDur, offStart / 100 + 0.005, 0.995) * 100;

  return `@keyframes ${name}{
    0%,${fmt(s, 3)}%{width:0px;}
    ${fmt(e, 3)}%,${fmt(offStart, 3)}%{width:${fmt(targetWidth, 1)}px;}
    ${fmt(offEnd, 3)}%,100%{width:0px;}
  }`;
}

function glowWrap(id, isDark, inner) {
  return isDark ? `<g filter="url(#${id}-glow)">${inner}</g>` : `<g>${inner}</g>`;
}

function renderHeadingBlock({ id, title, x, y, width, palette, isDark, totalDur, offSec, rightLabel = '', sampleBadge = false }) {
  const lineW = Math.min(width, Math.max(92, title.length * 16 + 26));
  const kf = drawTubeKeyframes(`${id}-hln`, totalDur, 0.08, 0.72, offSec);
  const titleKf = fadeKeyframes(`${id}-htxt`, totalDur, 0.02, 0.35, offSec);
  const subKf = rightLabel ? fadeKeyframes(`${id}-hsub`, totalDur, 0.28, 0.75, offSec) : '';
  const tube = `
    <path class="tube" pathLength="1" stroke-dasharray="1 1" d="M${fmt(x)} ${fmt(y + 12)}H${fmt(x + lineW)}" stroke="${palette.tube}" stroke-width="2.6" style="animation:${id}-hln ${totalDur}s linear infinite"/>
    ${isDark ? `<path class="core" pathLength="1" stroke-dasharray="1 1" d="M${fmt(x)} ${fmt(y + 12)}H${fmt(x + lineW)}" stroke="${palette.core}" stroke-width="0.95" style="animation:${id}-hln ${totalDur}s linear infinite"/>` : ''}
  `;
  const text = `<text x="${fmt(x)}" y="${fmt(y)}" font-family="'Archivo',sans-serif" font-size="24" font-weight="700" fill="${palette.text}" class="reveal" style="animation:${id}-htxt ${totalDur}s linear infinite">${esc(title)}</text>`;
  let extra = '';
  if (sampleBadge) {
    const bw = 98;
    const bx = x + width - bw;
    const by = y - 20;
    extra += `
      <g class="reveal" style="animation:${id}-htxt ${totalDur}s linear infinite">
        <rect x="${fmt(bx)}" y="${fmt(by)}" width="${bw}" height="22" rx="11" fill="none" stroke="${palette.soft}" stroke-width="1" opacity="0.7"/>
        <text x="${fmt(bx + bw / 2)}" y="${fmt(by + 15)}" text-anchor="middle" font-family="'JetBrains Mono',monospace" font-size="10.5" fill="${palette.soft}">Sample data</text>
      </g>
    `;
  } else if (rightLabel) {
    extra += `<text x="${fmt(x + width)}" y="${fmt(y - 2)}" text-anchor="end" font-family="'JetBrains Mono',monospace" font-size="12" fill="${palette.secondary}" class="reveal" style="animation:${id}-hsub ${totalDur}s linear infinite">${esc(rightLabel)}</text>`;
  }
  return { css: `${kf}\n${titleKf}\n${subKf}`, tube, text: `${text}${extra}` };
}

function tubeGlyphMarkup({ glyphs, originX, baselineY, strokeWidth, coreWidth, palette, isDark, animPrefix, totalDur, startSec, letterDur, letterStep, offSec, withFill = false, fillOpacity = 0.16, fillStartSec = 0 }) {
  const tubes = [];
  const cores = [];
  const fills = [];
  const css = [];

  glyphs.forEach((g, idx) => {
    const name = `${animPrefix}-g${idx}`;
    const s = startSec + idx * letterStep;
    const e = s + letterDur;
    css.push(drawTubeKeyframes(name, totalDur, s, e, offSec));
    const tf = `translate(${fmt(originX + g.x, 2)},${fmt(baselineY + g.y, 2)}) scale(${fmt(g.scale, 6)},${fmt(-g.scale, 6)})`;
    // Keep strokeWidth in screen pixels regardless of scale.
    const localStroke = fmt(strokeWidth / g.scale, 2);
    const localCore = fmt(coreWidth / g.scale, 2);

    tubes.push(
      `<path class="tube" pathLength="1" stroke-dasharray="1 1" d="${g.d}" transform="${tf}" stroke="${palette.tube}" stroke-width="${localStroke}" style="animation:${name} ${totalDur}s linear infinite"/>`,
    );
    if (isDark && coreWidth > 0) {
      cores.push(
        `<path class="core" pathLength="1" stroke-dasharray="1 1" d="${g.d}" transform="${tf}" stroke="${palette.core}" stroke-width="${localCore}" style="animation:${name} ${totalDur}s linear infinite"/>`,
      );
    }
    if (withFill) {
      fills.push(`<path d="${g.d}" transform="${tf}" fill="${palette.soft}"/>`);
    }
  });

  let fillMarkup = '';
  if (withFill && fills.length) {
    const fname = `${animPrefix}-fill`;
    css.push(fadeKeyframes(fname, totalDur, fillStartSec, fillStartSec + 0.55, offSec, fillOpacity));
    fillMarkup = `<g class="reveal" opacity="${fillOpacity}" style="animation:${fname} ${totalDur}s linear infinite">${fills.join('')}</g>`;
  }

  return {
    css: css.join('\n'),
    tubes: `${tubes.join('\n')}\n${cores.join('\n')}`,
    fills: fillMarkup,
  };
}

// ---------------------------------------------------------------------------
// Card 1: Header (1280x440, 7.2s loop, off at 91.7%)
// ---------------------------------------------------------------------------

async function renderHeaderCard(config, portrait, tubeText, fonts, theme) {
  const isDark = theme === 'dark';
  const palette = config.colors[theme];
  const id = `hdr-${theme}`;
  const W = 1280;
  const H = 440;
  const totalDur = 7.2;
  const offSec = totalDur * 0.917;

  // Fit background-removed portrait flush against the left/bottom card edges.
  const targetH = H - 16;
  const maxW = 430;
  const pScale = Math.min(targetH / portrait.height, maxW / portrait.width);
  const pW = portrait.width * pScale;
  const pH = portrait.height * pScale;
  const pX = 1;
  const pY = H - 1 - pH; // anchor bottom edge cleanly to bottom of card
  const divX = pX + pW;
  const portraitTf = `translate(${fmt(pX, 2)},${fmt(pY, 2)}) scale(${fmt(pScale, 5)})`;

  const css = [];
  const outlineGlowPaths = [];
  const outlineCorePaths = [];

  // Glowing neon silhouette outline draws around the portrait (0.10s -> 2.35s).
  portrait.outlineStrokes.forEach((s, idx) => {
    const startSec = 0.1 + idx * 0.12;
    const endSec = Math.min(startSec + 2.25, offSec - 0.8);
    const kName = `${id}-ol${idx}`;
    css.push(drawTubeKeyframes(kName, totalDur, startSec, endSec, offSec));

    outlineGlowPaths.push(
      `<path class="tube" pathLength="1" stroke-dasharray="1 1" d="${s.d}" stroke="${palette.tube}" stroke-width="${fmt((isDark ? 6.2 : 3.2) / pScale, 2)}" style="animation:${kName} ${totalDur}s linear infinite"/>`,
    );
    if (isDark) {
      outlineCorePaths.push(
        `<path class="core" pathLength="1" stroke-dasharray="1 1" d="${s.d}" stroke="${palette.core}" stroke-width="${fmt(1.35 / pScale, 2)}" style="animation:${kName} ${totalDur}s linear infinite"/>`,
      );
    }
  });

  // Original background-removed portrait reveals smoothly as the neon outline completes.
  const photoRevealStart = 1.15;
  const photoRevealEnd = 2.65;
  const prS = (photoRevealStart / totalDur) * 100;
  const prE = (photoRevealEnd / totalDur) * 100;
  const prOff = (offSec / totalDur) * 100;
  const prOffEnd = ((offSec + 0.52) / totalDur) * 100;
  css.push(fadeKeyframes(`${id}-pfade`, totalDur, photoRevealStart, photoRevealStart + 0.95, offSec, 1, 0.52));
  css.push(`@keyframes ${id}-pwipe{
    0%,${fmt(Math.max(0, prS - 0.05), 3)}%{height:0px;}
    ${fmt(prE, 3)}%,${fmt(prOff, 3)}%{height:${fmt(pH + 10, 1)}px;}
    ${fmt(prOffEnd, 3)}%,100%{height:0px;}
  }`);

  // Big header name in tube letters on the right.
  const rightX = Math.round(divX + 36);
  const rightMaxW = W - rightX - 52;
  let nameSize = 166;
  let laid = tubeText.layout(config.headerName, nameSize);
  if (laid.width > rightMaxW) {
    nameSize = Math.floor((nameSize * rightMaxW) / laid.width);
    laid = tubeText.layout(config.headerName, nameSize);
  }
  const nameStartX = rightX + (rightMaxW - laid.width) * 0.5;
  const nameBaselineY = 212;
  const lettersDrawEnd = 0.5 + (laid.glyphs.length - 1) * 0.36 + 0.72;

  const nameMarkup = tubeGlyphMarkup({
    glyphs: laid.glyphs,
    originX: nameStartX,
    baselineY: nameBaselineY,
    strokeWidth: 3.8,
    coreWidth: 1.15,
    palette,
    isDark,
    animPrefix: `${id}-n`,
    totalDur,
    startSec: 0.5,
    letterDur: 0.72,
    letterStep: 0.36,
    offSec,
    withFill: true,
    fillOpacity: isDark ? 0.16 : 0.11,
    fillStartSec: lettersDrawEnd + 0.05,
  });
  css.push(nameMarkup.css);

  // Subtle tube accent bar under name.
  const barY = 248;
  const barW = Math.min(rightMaxW, laid.width + 24);
  const barX = rightX + (rightMaxW - barW) * 0.5;
  css.push(drawTubeKeyframes(`${id}-bar`, totalDur, lettersDrawEnd + 0.1, lettersDrawEnd + 0.75, offSec));

  // Role types in underneath.
  const roleFontSize = 23;
  const roleY = 294;
  const roleW = rightMaxW;
  const roleStart = lettersDrawEnd + 0.35;
  const roleEnd = Math.min(roleStart + 1.15, offSec - 0.6);
  css.push(clipWidthKeyframes(`${id}-roleclip`, totalDur, roleStart, roleEnd, offSec, roleW));
  css.push(fadeKeyframes(`${id}-rolefade`, totalDur, roleStart - 0.02, roleStart + 0.15, offSec));

  // Map pin draws, then location & @username appear.
  const metaY = 348;
  const locText = `${config.location}`;
  const userText = `@${config.username}`;
  const pinStart = Math.min(roleEnd + 0.15, offSec - 0.55);
  const pinEnd = Math.min(pinStart + 0.45, offSec - 0.2);
  const metaTextStart = Math.min(pinEnd + 0.05, offSec - 0.35);
  const metaTextEnd = Math.min(metaTextStart + 0.45, offSec - 0.1);

  css.push(drawTubeKeyframes(`${id}-pin`, totalDur, pinStart, pinEnd, offSec));
  css.push(fadeKeyframes(`${id}-meta`, totalDur, metaTextStart, metaTextEnd, offSec));

  const metaFontSize = 16.5;
  const totalMetaW = 28 + approxTextWidth(locText, metaFontSize, 0.61) + 34 + approxTextWidth(userText, metaFontSize, 0.61);
  const metaStartX = rightX + Math.max(0, (rightMaxW - totalMetaW) * 0.5);
  const pinSvgPaths = CUSTOM_LINE_ICONS.pin
    .map(
      (d) =>
        `<path class="tube" pathLength="1" stroke-dasharray="1 1" d="${d}" stroke="${palette.tube}" stroke-width="1.8" style="animation:${id}-pin ${totalDur}s linear infinite"/>`,
    )
    .join('');

  // Subtle decorative divider between portrait & text.
  css.push(drawTubeKeyframes(`${id}-div`, totalDur, 0.25, 1.35, offSec));

  const defsExtra = `
    <clipPath id="${id}-cardclip"><rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="17"/></clipPath>
    <clipPath id="${id}-pwc"><rect class="clip-anim-h" x="0" y="${fmt(pY - 6)}" width="${fmt(pW + 4)}" height="${fmt(pH + 10)}" style="animation:${id}-pwipe ${totalDur}s ease-out infinite"/></clipPath>
    <clipPath id="${id}-rc"><rect class="clip-anim" x="${fmt(rightX)}" y="${fmt(roleY - 30)}" width="${fmt(roleW)}" height="46" style="animation:${id}-roleclip ${totalDur}s steps(36,end) infinite"/></clipPath>
  `;

  // Put glowing outer silhouette behind the sharp photo so the face stays 100% crisp
  // and rim-lit, then overlay the razor-thin pale neon core line on the silhouette edge.
  const glowBackLayer = `
    <g clip-path="url(#${id}-cardclip)">
      <g transform="${portraitTf}">
        ${outlineGlowPaths.join('\n')}
      </g>
    </g>
    <path class="tube" pathLength="1" stroke-dasharray="1 1" d="M${fmt(divX, 1)} 28V${H - 1}" stroke="${palette.faint}" stroke-width="1.4" style="animation:${id}-div ${totalDur}s linear infinite"/>
    ${nameMarkup.tubes}
    <path class="tube" pathLength="1" stroke-dasharray="1 1" d="M${fmt(barX)} ${barY}H${fmt(barX + barW)}" stroke="${palette.tube}" stroke-width="2.2" style="animation:${id}-bar ${totalDur}s linear infinite"/>
    ${isDark ? `<path class="core" pathLength="1" stroke-dasharray="1 1" d="M${fmt(barX)} ${barY}H${fmt(barX + barW)}" stroke="${palette.core}" stroke-width="0.85" style="animation:${id}-bar ${totalDur}s linear infinite"/>` : ''}
    <g transform="translate(${fmt(metaStartX)},${fmt(metaY - 17)}) scale(0.9)">${pinSvgPaths}</g>
  `;

  const photoLayer = `
    <g clip-path="url(#${id}-cardclip)">
      <g clip-path="url(#${id}-pwc)" class="reveal" style="animation:${id}-pfade ${totalDur}s linear infinite">
        <image href="${portrait.dataUri}" x="${fmt(pX, 2)}" y="${fmt(pY, 2)}" width="${fmt(pW, 2)}" height="${fmt(pH, 2)}" preserveAspectRatio="xMidYMax meet"/>
      </g>
      ${isDark ? `<g transform="${portraitTf}" opacity="0.85">${outlineCorePaths.join('\n')}</g>` : ''}
    </g>
  `;

  const extraReduced = `@media (prefers-reduced-motion: reduce){ .clip-anim-h { height: 100% !important; } }`;

  const content = `
    ${nameMarkup.fills}
    ${glowWrap(id, isDark, glowBackLayer)}
    ${photoLayer}
    <g clip-path="url(#${id}-rc)" class="reveal" style="animation:${id}-rolefade ${totalDur}s linear infinite">
      <text x="${fmt(rightX + rightMaxW * 0.5)}" y="${roleY}" text-anchor="middle" font-family="'Archivo',sans-serif" font-size="${roleFontSize}" font-weight="500" fill="${palette.text}" letter-spacing="0.4">${esc(config.role)}</text>
    </g>
    <g class="reveal" style="animation:${id}-meta ${totalDur}s linear infinite">
      <text x="${fmt(metaStartX + 28)}" y="${metaY}" font-family="'JetBrains Mono',monospace" font-size="${metaFontSize}" fill="${palette.secondary}">${esc(locText)}</text>
      <circle cx="${fmt(metaStartX + 28 + approxTextWidth(locText, metaFontSize, 0.61) + 17)}" cy="${metaY - 5}" r="2.2" fill="${palette.soft}"/>
      <text x="${fmt(metaStartX + 28 + approxTextWidth(locText, metaFontSize, 0.61) + 34)}" y="${metaY}" font-family="'JetBrains Mono',monospace" font-size="${metaFontSize}" fill="${palette.soft}">${esc(userText)}</text>
    </g>
  `;

  const fontCss = await buildFontCss(fonts, {
    archivoText: config.role,
    monoText: `${locText}${userText}`,
  });

  return makeSvg({
    id,
    width: W,
    height: H,
    palette,
    isDark,
    fontCss,
    cssRules: `${css.join('\n')}\n${extraReduced}`,
    defsExtra,
    content,
    alt: `${config.headerName} — ${config.role} (${config.location})`,
  });
}

// ---------------------------------------------------------------------------
// Card 2: About (1280xH, 6.7s loop, off at 91.8%)
// ---------------------------------------------------------------------------

async function renderAboutCard(config, fonts, theme) {
  const isDark = theme === 'dark';
  const palette = config.colors[theme];
  const id = `abt-${theme}`;
  const W = 1280;
  const totalDur = 6.7;
  const offSec = totalDur * 0.918;
  const padX = 52;
  const spineX = 72;
  const textX = 112;
  const dateColW = 118;
  const entryTextX = textX + dateColW;
  const maxEntryTextW = W - entryTextX - padX;
  const maxChars = Math.floor(maxEntryTextW / (16 * 0.61));

  const entries = config.about.map((item) => ({
    date: item.date,
    lines: wrapText(item.text, maxChars, 3),
  }));

  const rowPositions = [];
  let cursorY = 120;
  for (const e of entries) {
    rowPositions.push(cursorY);
    cursorY += Math.max(46, e.lines.length * 24 + 28);
  }
  const H = cursorY + 26;

  const heading = renderHeadingBlock({
    id,
    title: 'About',
    x: padX,
    y: 62,
    width: W - padX * 2,
    palette,
    isDark,
    totalDur,
    offSec,
  });

  const css = [heading.css];
  const tubeParts = [heading.tube];
  const textParts = [heading.text];
  const clipDefs = [];

  const spineTop = rowPositions[0] - 8;
  const spineBot = rowPositions[rowPositions.length - 1] - 8;
  css.push(drawTubeKeyframes(`${id}-spine`, totalDur, 0.2, 1.35, offSec));
  tubeParts.push(
    `<path class="tube" pathLength="1" stroke-dasharray="1 1" d="M${spineX} ${spineTop}V${spineBot}" stroke="${palette.tube}" stroke-width="2.2" style="animation:${id}-spine ${totalDur}s linear infinite"/>`,
  );
  if (isDark) {
    tubeParts.push(
      `<path class="core" pathLength="1" stroke-dasharray="1 1" d="M${spineX} ${spineTop}V${spineBot}" stroke="${palette.core}" stroke-width="0.75" style="animation:${id}-spine ${totalDur}s linear infinite"/>`,
    );
  }

  const allMonoChars = [];
  const count = entries.length;
  const perEntry = Math.min(1.15, (offSec - 1.2) / Math.max(1, count));

  entries.forEach((entry, i) => {
    const cy = rowPositions[i] - 8;
    const t0 = 0.45 + i * perEntry;
    const ringName = `${id}-r${i}`;
    css.push(drawTubeKeyframes(ringName, totalDur, t0, t0 + 0.35, offSec));

    const r = 8.5;
    const ringD = `M${spineX} ${cy - r}a${r} ${r} 0 1 0 0 ${r * 2}a${r} ${r} 0 1 0 0 -${r * 2}`;
    tubeParts.push(
      `<path class="tube" pathLength="1" stroke-dasharray="1 1" d="${ringD}" stroke="${palette.tube}" stroke-width="2.2" style="animation:${ringName} ${totalDur}s linear infinite"/>`,
    );
    if (i === 0) {
      const dotName = `${id}-d0`;
      css.push(fadeKeyframes(dotName, totalDur, t0 + 0.2, t0 + 0.45, offSec));
      tubeParts.push(
        `<circle cx="${spineX}" cy="${cy}" r="4.1" fill="${isDark ? palette.core : palette.tube}" class="reveal" style="animation:${dotName} ${totalDur}s linear infinite"/>`,
      );
    }

    // Mask spine slightly inside hollow rings so the line looks cleanly interrupted.
    if (i > 0) {
      textParts.unshift(`<circle cx="${spineX}" cy="${cy}" r="7.5" fill="${palette.card}"/>`);
    }

    const dClip = `${id}-dc${i}`;
    const dEnd = Math.min(t0 + 0.42, offSec - 0.3);
    const dWidth = approxTextWidth(entry.date, 13.5, 0.65) + 12;
    css.push(clipWidthKeyframes(dClip, totalDur, t0 + 0.14, dEnd, offSec, dWidth));
    clipDefs.push(
      `<clipPath id="${dClip}-cp"><rect class="clip-anim" x="${textX}" y="${rowPositions[i] - 22}" width="${fmt(dWidth)}" height="28" style="animation:${dClip} ${totalDur}s steps(12,end) infinite"/></clipPath>`,
    );
    textParts.push(
      `<g clip-path="url(#${dClip}-cp)"><text x="${textX}" y="${rowPositions[i] - 2}" font-family="'JetBrains Mono',monospace" font-size="13.5" font-weight="600" fill="${palette.soft}" letter-spacing="0.8">${esc(entry.date)}</text></g>`,
    );
    allMonoChars.push(entry.date);

    entry.lines.forEach((line, li) => {
      const lStart = Math.min(dEnd + li * 0.18, offSec - 0.25);
      const lEnd = Math.min(lStart + 0.52, offSec - 0.1);
      const lClip = `${id}-tc${i}-${li}`;
      const lw = maxEntryTextW + 10;
      css.push(clipWidthKeyframes(lClip, totalDur, lStart, lEnd, offSec, lw));
      const ly = rowPositions[i] - 2 + li * 24;
      clipDefs.push(
        `<clipPath id="${lClip}-cp"><rect class="clip-anim" x="${entryTextX}" y="${ly - 19}" width="${lw}" height="28" style="animation:${lClip} ${totalDur}s steps(28,end) infinite"/></clipPath>`,
      );
      textParts.push(
        `<g clip-path="url(#${lClip}-cp)"><text x="${entryTextX}" y="${ly}" font-family="'JetBrains Mono',monospace" font-size="16" fill="${palette.text}">${esc(line)}</text></g>`,
      );
      allMonoChars.push(line);
    });
  });

  const fontCss = await buildFontCss(fonts, {
    archivoText: 'About',
    monoText: allMonoChars.join(''),
  });

  return makeSvg({
    id,
    width: W,
    height: H,
    palette,
    isDark,
    fontCss,
    cssRules: css.join('\n'),
    defsExtra: clipDefs.join('\n'),
    content: `${glowWrap(id, isDark, tubeParts.join('\n'))}\n${textParts.join('\n')}`,
    alt: `About ${config.headerName}`,
  });
}

// ---------------------------------------------------------------------------
// Card 3: Stack (1280xH, 8 tiles/row, 13s loop, off at 86%)
// ---------------------------------------------------------------------------

async function renderStackCard(config, fonts, theme) {
  const isDark = theme === 'dark';
  const palette = config.colors[theme];
  const id = `stk-${theme}`;
  const W = 1280;
  const cols = 8;
  const padX = 52;
  const gap = 14;
  const tileW = (W - padX * 2 - gap * (cols - 1)) / cols;
  const tileH = 114;
  const items = config.stack.slice(0, 16);
  const rows = Math.ceil(items.length / cols);
  const gridTop = 104;
  const H = gridTop + rows * tileH + Math.max(0, rows - 1) * gap + 42;
  const totalDur = 13;
  const offSec = totalDur * 0.86;

  const heading = renderHeadingBlock({
    id,
    title: 'Stack',
    x: padX,
    y: 62,
    width: W - padX * 2,
    palette,
    isDark,
    totalDur,
    offSec,
    rightLabel: `${items.length} tools`,
  });

  const css = [heading.css];
  const tubeParts = [heading.tube];
  const textParts = [heading.text];
  const monoChars = [`${items.length} tools`];

  items.forEach((item, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const tx = padX + col * (tileW + gap);
    const ty = gridTop + row * (tileH + gap);
    const t0 = 0.45 + i * 0.44;
    const bName = `${id}-b${i}`;
    const iName = `${id}-i${i}`;
    const lName = `${id}-l${i}`;

    css.push(drawTubeKeyframes(bName, totalDur, t0, t0 + 0.55, offSec));
    css.push(drawTubeKeyframes(iName, totalDur, t0 + 0.25, t0 + 1.05, offSec));
    css.push(fadeKeyframes(lName, totalDur, t0 + 0.72, t0 + 1.15, offSec));

    // Faint resting tile frame so the grid reads softly even while drawing.
    textParts.push(
      `<rect x="${fmt(tx)}" y="${fmt(ty)}" width="${fmt(tileW)}" height="${tileH}" rx="14" fill="none" stroke="${palette.faint}" stroke-width="1"/>`,
    );
    tubeParts.push(
      `<path class="tube" pathLength="1" stroke-dasharray="1 1" d="${roundedRectPath(tx, ty, tileW, tileH, 14)}" stroke="${palette.soft}" stroke-width="1.15" opacity="0.72" style="animation:${bName} ${totalDur}s linear infinite"/>`,
    );

    const iconSize = 40;
    const iconScale = iconSize / 24;
    const ix = tx + (tileW - iconSize) / 2;
    const iy = ty + 22;
    const iconPaths = getIconPaths(item.icon);
    const localStroke = fmt(1.25 / iconScale, 2);
    const iconMarkup = iconPaths
      .map(
        (d) =>
          `<path class="tube" pathLength="1" stroke-dasharray="1 1" d="${d}" stroke="${palette.tube}" stroke-width="${localStroke}" style="animation:${iName} ${totalDur}s linear infinite"/>`,
      )
      .join('');
    tubeParts.push(`<g transform="translate(${fmt(ix)},${fmt(iy)}) scale(${fmt(iconScale, 4)})">${iconMarkup}</g>`);

    const labelSize = item.name.length > 10 ? 11.5 : 12.5;
    textParts.push(
      `<text x="${fmt(tx + tileW / 2)}" y="${fmt(ty + 91)}" text-anchor="middle" font-family="'JetBrains Mono',monospace" font-size="${labelSize}" fill="${palette.text}" class="reveal" style="animation:${lName} ${totalDur}s linear infinite">${esc(item.name)}</text>`,
    );
    monoChars.push(item.name);
  });

  const fontCss = await buildFontCss(fonts, {
    archivoText: 'Stack',
    monoText: monoChars.join(''),
  });

  return makeSvg({
    id,
    width: W,
    height: H,
    palette,
    isDark,
    fontCss,
    cssRules: css.join('\n'),
    content: `${glowWrap(id, isDark, tubeParts.join('\n'))}\n${textParts.join('\n')}`,
    alt: `Tech Stack: ${items.map((x) => x.name).join(', ')}`,
  });
}

// ---------------------------------------------------------------------------
// Card 4: Stats (630x340, half width, 11s loop, off at 84%)
// ---------------------------------------------------------------------------

async function renderStatsCard(config, data, tubeText, fonts, theme) {
  const isDark = theme === 'dark';
  const palette = config.colors[theme];
  const id = `sts-${theme}`;
  const W = 630;
  const H = 340;
  const padX = 40;
  const totalDur = 11;
  const offSec = totalDur * 0.84;

  const heading = renderHeadingBlock({
    id,
    title: 'Stats',
    x: padX,
    y: 54,
    width: W - padX * 2,
    palette,
    isDark,
    totalDur,
    offSec,
    sampleBadge: data.isSample,
  });

  const rows = [
    { label: 'Commits (12 mo)', value: formatNumber(data.stats.commits), icon: 'commit' },
    { label: 'Pull Requests', value: formatNumber(data.stats.pullRequests), icon: 'pr' },
    { label: 'Issues', value: formatNumber(data.stats.issues), icon: 'issue' },
    { label: 'Stars', value: formatNumber(data.stats.stars), icon: 'star' },
    { label: 'Repositories', value: formatNumber(data.stats.repos), icon: 'folder' },
  ];

  const css = [heading.css];
  const tubeParts = [heading.tube];
  const textParts = [heading.text];
  const monoChars = [data.isSample ? 'Sample data' : ''];

  const startY = 108;
  const rowStep = 45;

  rows.forEach((row, i) => {
    const y = startY + i * rowStep;
    const t0 = 0.5 + i * 0.95;

    if (i < rows.length - 1) {
      textParts.push(
        `<line x1="${padX}" y1="${y + 15}" x2="${W - padX}" y2="${y + 15}" stroke="${palette.faint}" stroke-width="1"/>`,
      );
    }

    const iName = `${id}-ic${i}`;
    const lName = `${id}-lb${i}`;
    css.push(drawTubeKeyframes(iName, totalDur, t0, t0 + 0.5, offSec));
    css.push(fadeKeyframes(lName, totalDur, t0 + 0.15, t0 + 0.55, offSec));

    const iconPaths = CUSTOM_LINE_ICONS[row.icon] || [];
    const iconSvg = iconPaths
      .map(
        (d) =>
          `<path class="tube" pathLength="1" stroke-dasharray="1 1" d="${d}" stroke="${palette.soft}" stroke-width="1.8" style="animation:${iName} ${totalDur}s linear infinite"/>`,
      )
      .join('');
    tubeParts.push(`<g transform="translate(${padX},${y - 17}) scale(0.92)">${iconSvg}</g>`);

    textParts.push(
      `<text x="${padX + 34}" y="${y}" font-family="'JetBrains Mono',monospace" font-size="15" fill="${palette.secondary}" class="reveal" style="animation:${lName} ${totalDur}s linear infinite">${esc(row.label)}</text>`,
    );
    monoChars.push(row.label);

    const laid = tubeText.layout(row.value, 28);
    const numX = W - padX - laid.width;
    const numMarkup = tubeGlyphMarkup({
      glyphs: laid.glyphs,
      originX: numX,
      baselineY: y + 2,
      strokeWidth: 1.9,
      coreWidth: 0.65,
      palette,
      isDark,
      animPrefix: `${id}-v${i}`,
      totalDur,
      startSec: t0 + 0.25,
      letterDur: 0.52,
      letterStep: 0.18,
      offSec,
    });
    css.push(numMarkup.css);
    tubeParts.push(numMarkup.tubes);
  });

  const fontCss = await buildFontCss(fonts, {
    archivoText: 'Stats',
    monoText: monoChars.join(''),
  });

  return makeSvg({
    id,
    width: W,
    height: H,
    palette,
    isDark,
    fontCss,
    cssRules: css.join('\n'),
    content: `${glowWrap(id, isDark, tubeParts.join('\n'))}\n${textParts.join('\n')}`,
    alt: `GitHub Stats${data.isSample ? ' (Sample data)' : ''}: ${rows.map((r) => `${r.label} ${r.value}`).join(', ')}`,
  });
}

// ---------------------------------------------------------------------------
// Card 5: Languages (630x340, half width, 12s loop, off at 85%)
// ---------------------------------------------------------------------------

async function renderLanguagesCard(config, data, fonts, theme) {
  const isDark = theme === 'dark';
  const palette = config.colors[theme];
  const id = `lng-${theme}`;
  const W = 630;
  const H = 340;
  const padX = 40;
  const totalDur = 12;
  const offSec = totalDur * 0.85;

  const heading = renderHeadingBlock({
    id,
    title: 'Languages',
    x: padX,
    y: 54,
    width: W - padX * 2,
    palette,
    isDark,
    totalDur,
    offSec,
    sampleBadge: data.isSample,
  });

  const langs = (data.languages || []).slice(0, 6);
  const css = [heading.css];
  const trackParts = [];
  const tubeParts = [heading.tube];
  const textParts = [heading.text];
  const monoChars = [data.isSample ? 'Sample data' : ''];

  const startY = 104;
  const stepY = langs.length > 0 ? Math.min(39, (H - startY - 26) / langs.length) : 38;
  const trackW = W - padX * 2;
  const trackH = 8;

  langs.forEach((lang, i) => {
    const y = startY + i * stepY;
    const t0 = 0.55 + i * 0.9;
    const lblName = `${id}-l${i}`;
    const barName = `${id}-b${i}`;
    const targetPct = clamp(Number(lang.percent) || 0, 0, 100);
    const fillRatio = clamp(targetPct / 100, 0.02, 1);
    const barEndX = padX + 4 + (trackW - 8) * fillRatio;

    css.push(fadeKeyframes(lblName, totalDur, t0 - 0.1, t0 + 0.3, offSec));
    css.push(drawTubeKeyframes(barName, totalDur, t0, t0 + 0.95, offSec));

    const pctStr = `${fmt(targetPct, 1)}%`;
    textParts.push(
      `<text x="${padX}" y="${y}" font-family="'JetBrains Mono',monospace" font-size="14" fill="${palette.text}" class="reveal" style="animation:${lblName} ${totalDur}s linear infinite">${esc(lang.name)}</text>`,
      `<text x="${W - padX}" y="${y}" text-anchor="end" font-family="'JetBrains Mono',monospace" font-size="13.5" fill="${palette.soft}" class="reveal" style="animation:${lblName} ${totalDur}s linear infinite">${esc(pctStr)}</text>`,
    );
    trackParts.push(
      `<line x1="${padX + 4}" y1="${y + 13}" x2="${padX + trackW - 4}" y2="${y + 13}" stroke="${palette.faint}" stroke-width="${trackH}" stroke-linecap="round"/>`,
    );
    monoChars.push(lang.name, pctStr);

    const barD = `M${padX + 4} ${y + 13}H${fmt(barEndX, 2)}`;
    tubeParts.push(
      `<path class="tube" pathLength="1" stroke-dasharray="1 1" d="${barD}" stroke="${palette.tube}" stroke-width="${trackH}" style="animation:${barName} ${totalDur}s linear infinite"/>`,
    );
    if (isDark) {
      tubeParts.push(
        `<path class="core" pathLength="1" stroke-dasharray="1 1" d="${barD}" stroke="${palette.core}" stroke-width="2.1" style="animation:${barName} ${totalDur}s linear infinite"/>`,
      );
    }
  });

  const fontCss = await buildFontCss(fonts, {
    archivoText: 'Languages',
    monoText: monoChars.join(''),
  });

  return makeSvg({
    id,
    width: W,
    height: H,
    palette,
    isDark,
    fontCss,
    cssRules: css.join('\n'),
    content: `${trackParts.join('\n')}\n${glowWrap(id, isDark, tubeParts.join('\n'))}\n${textParts.join('\n')}`,
    alt: `Top Languages${data.isSample ? ' (Sample data)' : ''}: ${langs.map((l) => `${l.name} ${l.percent}%`).join(', ')}`,
  });
}

// ---------------------------------------------------------------------------
// Card 6: Contributions (1280x350, full width, 13s loop, off at 78%)
// ---------------------------------------------------------------------------

async function renderContributionsCard(config, data, tubeText, fonts, theme) {
  const isDark = theme === 'dark';
  const palette = config.colors[theme];
  const id = `ctr-${theme}`;
  const W = 1280;
  const H = 350;
  const padX = 52;
  const totalDur = 13;
  const offSec = totalDur * 0.78;

  const heading = renderHeadingBlock({
    id,
    title: 'Contributions',
    x: padX,
    y: 56,
    width: W - padX * 2,
    palette,
    isDark,
    totalDur,
    offSec,
    sampleBadge: data.isSample,
  });

  const weeks = data.contributions.weeks || [];
  const maxCount = Math.max(1, ...weeks.flat().map((d) => d.contributionCount || 0));
  const numWeeks = Math.max(1, weeks.length);

  const gridX = padX;
  const gridY = 126;
  const gridMaxW = 804;
  const cellGap = 3.2;
  const cellSize = Math.min(12.2, (gridMaxW - cellGap * (numWeeks - 1)) / numWeeks);
  const actualGridW = numWeeks * cellSize + (numWeeks - 1) * cellGap;
  const actualGridH = 7 * cellSize + 6 * cellGap;

  const css = [heading.css];
  const tubeParts = [heading.tube];
  const textParts = [heading.text];
  const monoChars = [data.isSample ? 'Sample data' : '', 'LessMore'];

  const levelFillOpacity = isDark
    ? [0, 0.16, 0.34, 0.62, 0.92]
    : [0, 0.16, 0.34, 0.58, 0.88];

  const getLevel = (count) => {
    if (count <= 0) return 0;
    const ratio = count / maxCount;
    if (ratio <= 0.25) return 1;
    if (ratio <= 0.5) return 2;
    if (ratio <= 0.75) return 3;
    return 4;
  };

  // Month labels above heatmap (assign each week by its midpoint day to avoid boundary collisions).
  let lastMonth = -1;
  let lastLabelWeek = -99;
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  weeks.forEach((week, wi) => {
    if (!week.length) return;
    const midDay = week[Math.min(3, week.length - 1)];
    const midDate = new Date(`${midDay.date}T00:00:00Z`);
    const m = midDate.getUTCMonth();
    if (m !== lastMonth && wi < numWeeks - 2 && wi - lastLabelWeek >= 3) {
      lastMonth = m;
      lastLabelWeek = wi;
      const mx = gridX + wi * (cellSize + cellGap);
      const label = monthNames[m];
      textParts.push(
        `<text x="${fmt(mx)}" y="${gridY - 12}" font-family="'JetBrains Mono',monospace" font-size="11" fill="${palette.secondary}">${label}</text>`,
      );
      monoChars.push(label);
    } else if (m !== lastMonth) {
      lastMonth = m;
    }
  });

  // Animate grid week by week across ~5.6 seconds.
  const gridStart = 0.45;
  const gridSpan = 5.4;
  const weekStep = gridSpan / Math.max(1, numWeeks);

  weeks.forEach((week, wi) => {
    const wkName = `${id}-w${wi}`;
    const ws = gridStart + wi * weekStep;
    css.push(fadeKeyframes(wkName, totalDur, ws, ws + 0.32, offSec, 1, 0.5));
    const wx = gridX + wi * (cellSize + cellGap);
    const rects = [];

    week.forEach((day) => {
      const di = day.weekday;
      const wy = gridY + di * (cellSize + cellGap);
      const level = getLevel(day.contributionCount || 0);
      const strokeColor = level === 0 ? palette.faint : level >= 3 ? palette.tube : palette.soft;
      const fillAttr = level === 0 ? 'none' : palette.tube;
      const fillOp = levelFillOpacity[level];
      rects.push(
        `<rect x="${fmt(wx)}" y="${fmt(wy)}" width="${fmt(cellSize)}" height="${fmt(cellSize)}" rx="2.4" fill="${fillAttr}" fill-opacity="${fillOp}" stroke="${strokeColor}" stroke-width="${level >= 3 ? 1.1 : 0.9}"/>`,
      );
    });

    textParts.push(`<g class="reveal" style="animation:${wkName} ${totalDur}s linear infinite">${rects.join('')}</g>`);
  });

  // Legend below grid.
  const legY = gridY + actualGridH + 22;
  const legRight = gridX + actualGridW;
  textParts.push(
    `<text x="${fmt(legRight - 118)}" y="${fmt(legY + 9)}" font-family="'JetBrains Mono',monospace" font-size="11" fill="${palette.secondary}">Less</text>`,
  );
  for (let lv = 0; lv < 5; lv += 1) {
    const lx = legRight - 86 + lv * 13;
    const sc = lv === 0 ? palette.faint : lv >= 3 ? palette.tube : palette.soft;
    textParts.push(
      `<rect x="${fmt(lx)}" y="${fmt(legY)}" width="10" height="10" rx="2" fill="${lv === 0 ? 'none' : palette.tube}" fill-opacity="${levelFillOpacity[lv]}" stroke="${sc}" stroke-width="0.9"/>`,
    );
  }
  textParts.push(
    `<text x="${fmt(legRight - 17)}" y="${fmt(legY + 9)}" font-family="'JetBrains Mono',monospace" font-size="11" fill="${palette.secondary}">More</text>`,
  );

  // Pulse of pale light sweeping across the year after weeks light up.
  const pulseStart = gridStart + gridSpan + 0.1;
  const pulseEnd = Math.min(pulseStart + 1.5, offSec - 0.3);
  const pulseS = (pulseStart / totalDur) * 100;
  const pulseE = (pulseEnd / totalDur) * 100;
  const pulseColor = isDark ? palette.core : palette.soft;

  css.push(`@keyframes ${id}-pulse{
    0%,${fmt(Math.max(0, pulseS - 0.1), 3)}%{transform:translateX(${fmt(gridX - 110)}px);opacity:0;}
    ${fmt(pulseS + 0.4, 3)}%{opacity:${isDark ? 0.48 : 0.35};}
    ${fmt(pulseE - 0.4, 3)}%{opacity:${isDark ? 0.48 : 0.35};}
    ${fmt(pulseE, 3)}%,100%{transform:translateX(${fmt(gridX + actualGridW + 20)}px);opacity:0;}
  }`);

  const defsExtra = `
    <linearGradient id="${id}-pgrad" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="${pulseColor}" stop-opacity="0"/>
      <stop offset="50%" stop-color="${pulseColor}" stop-opacity="1"/>
      <stop offset="100%" stop-color="${pulseColor}" stop-opacity="0"/>
    </linearGradient>
    <clipPath id="${id}-gclip">
      <rect x="${fmt(gridX - 4)}" y="${fmt(gridY - 4)}" width="${fmt(actualGridW + 8)}" height="${fmt(actualGridH + 8)}" rx="4"/>
    </clipPath>
  `;

  textParts.push(
    `<g clip-path="url(#${id}-gclip)"><rect class="pulse-bar" x="0" y="${fmt(gridY - 6)}" width="92" height="${fmt(actualGridH + 12)}" fill="url(#${id}-pgrad)" opacity="0" style="animation:${id}-pulse ${totalDur}s ease-in-out infinite"/></g>`,
  );

  // Right side summary stats with tube digits & streak underline tube.
  const panelX = 910;
  const panelW = W - panelX - padX;
  const divX = 886;
  css.push(drawTubeKeyframes(`${id}-div`, totalDur, 0.35, 1.35, offSec));
  tubeParts.push(
    `<path class="tube" pathLength="1" stroke-dasharray="1 1" d="M${divX} 92V${H - 42}" stroke="${palette.faint}" stroke-width="1.4" style="animation:${id}-div ${totalDur}s linear infinite"/>`,
  );

  const totalRange = `${formatShortDate(data.range.from)} – ${formatShortDate(data.range.to)}`;
  const curS = data.contributions.currentStreak;
  const curRange = curS.count > 0 ? `${formatMonthDay(curS.start)} – ${formatMonthDay(curS.end)}` : 'No active streak';
  const lngS = data.contributions.longestStreak;
  const lngRange = lngS.count > 0 ? `${formatMonthDay(lngS.start)} – ${formatMonthDay(lngS.end)}` : '—';

  const statsList = [
    { label: 'Total Contributions', value: formatNumber(data.contributions.total), sub: totalRange, y: 120, underline: false, t0: 0.9 },
    { label: 'Current Streak', value: `${curS.count}d`, sub: curRange, y: 204, underline: false, t0: 2.2 },
    { label: 'Longest Streak', value: `${lngS.count}d`, sub: lngRange, y: 288, underline: true, t0: 3.4 },
  ];

  statsList.forEach((st, idx) => {
    const laid = tubeText.layout(st.value, 38);
    const numMarkup = tubeGlyphMarkup({
      glyphs: laid.glyphs,
      originX: panelX,
      baselineY: st.y,
      strokeWidth: 2.2,
      coreWidth: 0.72,
      palette,
      isDark,
      animPrefix: `${id}-st${idx}`,
      totalDur,
      startSec: st.t0,
      letterDur: 0.55,
      letterStep: 0.2,
      offSec,
    });
    css.push(numMarkup.css);
    tubeParts.push(numMarkup.tubes);

    const lblAnim = `${id}-sl${idx}`;
    css.push(fadeKeyframes(lblAnim, totalDur, st.t0 - 0.12, st.t0 + 0.35, offSec));
    textParts.push(
      `<text x="${panelX}" y="${st.y - 38}" font-family="'JetBrains Mono',monospace" font-size="11.5" fill="${palette.secondary}" letter-spacing="0.4" class="reveal" style="animation:${lblAnim} ${totalDur}s linear infinite">${esc(st.label.toUpperCase())}</text>`,
      `<text x="${panelX}" y="${st.y + 20}" font-family="'JetBrains Mono',monospace" font-size="12" fill="${palette.secondary}" class="reveal" style="animation:${lblAnim} ${totalDur}s linear infinite">${esc(st.sub)}</text>`,
    );
    monoChars.push(st.label.toUpperCase(), st.sub);

    if (st.underline) {
      const ulW = Math.max(laid.width, Math.min(panelW, 180));
      const ulName = `${id}-ul`;
      css.push(drawTubeKeyframes(ulName, totalDur, st.t0 + 0.65, st.t0 + 1.35, offSec));
      tubeParts.push(
        `<path class="tube" pathLength="1" stroke-dasharray="1 1" d="M${panelX} ${st.y + 32}H${fmt(panelX + ulW)}" stroke="${palette.tube}" stroke-width="2.4" style="animation:${ulName} ${totalDur}s linear infinite"/>`,
      );
      if (isDark) {
        tubeParts.push(
          `<path class="core" pathLength="1" stroke-dasharray="1 1" d="M${panelX} ${st.y + 32}H${fmt(panelX + ulW)}" stroke="${palette.core}" stroke-width="0.85" style="animation:${ulName} ${totalDur}s linear infinite"/>`,
        );
      }
    }
  });

  const fontCss = await buildFontCss(fonts, {
    archivoText: 'Contributions',
    monoText: monoChars.join(''),
  });

  return makeSvg({
    id,
    width: W,
    height: H,
    palette,
    isDark,
    fontCss,
    cssRules: css.join('\n'),
    defsExtra,
    content: `${glowWrap(id, isDark, tubeParts.join('\n'))}\n${textParts.join('\n')}`,
    alt: `Contribution Calendar${data.isSample ? ' (Sample data)' : ''}: ${data.contributions.total} total, longest streak ${lngS.count} days`,
  });
}

// ---------------------------------------------------------------------------
// Card 7: Projects heading + 4 half-width cards (10s loop, off at 90%)
// ---------------------------------------------------------------------------

async function renderProjectsHeadingCard(config, fonts, theme) {
  const isDark = theme === 'dark';
  const palette = config.colors[theme];
  const id = `prjh-${theme}`;
  const W = 1280;
  const H = 84;
  const padX = 52;
  const totalDur = 10;
  const offSec = totalDur * 0.9;

  const rightLabel = `${config.projects.length} featured repositories`;
  const heading = renderHeadingBlock({
    id,
    title: 'Projects',
    x: padX,
    y: 48,
    width: W - padX * 2,
    palette,
    isDark,
    totalDur,
    offSec,
    rightLabel,
  });

  const fontCss = await buildFontCss(fonts, {
    archivoText: 'Projects',
    monoText: rightLabel,
  });

  return makeSvg({
    id,
    width: W,
    height: H,
    palette,
    isDark,
    fontCss,
    cssRules: heading.css,
    content: `${glowWrap(id, isDark, heading.tube)}\n${heading.text}`,
    alt: 'Featured Projects',
  });
}

async function renderProjectCard(project, index, config, fonts, theme) {
  const isDark = theme === 'dark';
  const palette = config.colors[theme];
  const id = `prj${index + 1}-${theme}`;
  const W = 630;
  const H = 204;
  const padX = 36;
  const totalDur = 10;
  const offSec = totalDur * 0.9;
  const delay = index * 0.28;

  const css = [];
  const tubeParts = [];
  const textParts = [];

  // Outer accent top border tube drawing across the card.
  css.push(drawTubeKeyframes(`${id}-b`, totalDur, delay, delay + 0.95, offSec));
  tubeParts.push(
    `<path class="tube" pathLength="1" stroke-dasharray="1 1" d="${roundedRectPath(1.5, 1.5, W - 3, H - 3, 17)}" stroke="${palette.soft}" stroke-width="1.35" opacity="0.55" style="animation:${id}-b ${totalDur}s linear infinite"/>`,
  );

  // Repo icon.
  css.push(drawTubeKeyframes(`${id}-ic`, totalDur, delay + 0.18, delay + 0.78, offSec));
  const repoIcon = CUSTOM_LINE_ICONS.repo
    .map(
      (d) =>
        `<path class="tube" pathLength="1" stroke-dasharray="1 1" d="${d}" stroke="${palette.tube}" stroke-width="1.8" style="animation:${id}-ic ${totalDur}s linear infinite"/>`,
    )
    .join('');
  tubeParts.push(`<g transform="translate(${padX},31) scale(1.05)">${repoIcon}</g>`);

  // Name + description + language.
  const tFade = `${id}-tf`;
  const dFade = `${id}-df`;
  const lFade = `${id}-lf`;
  css.push(fadeKeyframes(tFade, totalDur, delay + 0.2, delay + 0.65, offSec));
  css.push(fadeKeyframes(dFade, totalDur, delay + 0.45, delay + 0.95, offSec));
  css.push(fadeKeyframes(lFade, totalDur, delay + 0.7, delay + 1.15, offSec));

  const nameSize = project.name.length > 20 ? 19 : 22;
  textParts.push(
    `<text x="${padX + 36}" y="51" font-family="'Archivo',sans-serif" font-size="${nameSize}" font-weight="700" fill="${palette.text}" class="reveal" style="animation:${tFade} ${totalDur}s linear infinite">${esc(project.name)}</text>`,
  );

  const descMaxW = W - padX * 2;
  const fitted = fitTwoLines(project.description, descMaxW, 14.5, 11.2, 0.59);
  const lineH = Math.max(19, fitted.fontSize * 1.5);
  fitted.lines.forEach((line, li) => {
    textParts.push(
      `<text x="${padX}" y="${fmt(96 + li * lineH)}" font-family="'JetBrains Mono',monospace" font-size="${fmt(fitted.fontSize, 1)}" fill="${palette.secondary}" class="reveal" style="animation:${dFade} ${totalDur}s linear infinite">${esc(line)}</text>`,
    );
  });

  // Underline + bottom language row.
  css.push(drawTubeKeyframes(`${id}-ul`, totalDur, delay + 0.6, delay + 1.2, offSec));
  tubeParts.push(
    `<path class="tube" pathLength="1" stroke-dasharray="1 1" d="M${padX} 148H${W - padX}" stroke="${palette.faint}" stroke-width="1.2" style="animation:${id}-ul ${totalDur}s linear infinite"/>`,
    `<circle cx="${padX + 5}" cy="171" r="4.5" fill="${palette.tube}" class="reveal" style="animation:${lFade} ${totalDur}s linear infinite"/>`,
  );
  textParts.push(
    `<text x="${padX + 18}" y="175" font-family="'JetBrains Mono',monospace" font-size="12.5" fill="${palette.soft}" class="reveal" style="animation:${lFade} ${totalDur}s linear infinite">${esc(project.language)}</text>`,
    `<text x="${W - padX}" y="175" text-anchor="end" font-family="'JetBrains Mono',monospace" font-size="12.5" fill="${palette.secondary}" class="reveal" style="animation:${lFade} ${totalDur}s linear infinite">Open repo →</text>`,
  );

  const fontCss = await buildFontCss(fonts, {
    archivoText: project.name,
    monoText: `${fitted.lines.join('')}${project.language}Open repo →`,
  });

  return makeSvg({
    id,
    width: W,
    height: H,
    palette,
    isDark,
    fontCss,
    cssRules: css.join('\n'),
    content: `${glowWrap(id, isDark, tubeParts.join('\n'))}\n${textParts.join('\n')}`,
    alt: `${project.name} — ${project.description} (${project.language})`,
  });
}

// ---------------------------------------------------------------------------
// Card 8: Links (4 rounded buttons, 296x116, 10s loop, off at 90%)
// ---------------------------------------------------------------------------

async function renderLinkCard(link, index, config, fonts, theme) {
  const isDark = theme === 'dark';
  const palette = config.colors[theme];
  const id = `lnk${index + 1}-${theme}`;
  const W = 296;
  const H = 116;
  const totalDur = 10;
  const offSec = totalDur * 0.9;
  const delay = index * 0.25;

  const css = [];
  const tubeParts = [];
  const textParts = [];

  css.push(drawTubeKeyframes(`${id}-b`, totalDur, delay, delay + 0.85, offSec));
  css.push(drawTubeKeyframes(`${id}-i`, totalDur, delay + 0.22, delay + 1.05, offSec));
  css.push(fadeKeyframes(`${id}-t`, totalDur, delay + 0.45, delay + 0.95, offSec));

  tubeParts.push(
    `<path class="tube" pathLength="1" stroke-dasharray="1 1" d="${roundedRectPath(2, 2, W - 4, H - 4, 18)}" stroke="${palette.tube}" stroke-width="2" style="animation:${id}-b ${totalDur}s linear infinite"/>`,
  );
  if (isDark) {
    tubeParts.push(
      `<path class="core" pathLength="1" stroke-dasharray="1 1" d="${roundedRectPath(2, 2, W - 4, H - 4, 18)}" stroke="${palette.core}" stroke-width="0.7" style="animation:${id}-b ${totalDur}s linear infinite"/>`,
    );
  }

  const iconSize = 34;
  const scale = iconSize / 24;
  const iconPaths = getIconPaths(link.icon);
  const localStroke = fmt(1.6 / scale, 2);
  const iconSvg = iconPaths
    .map(
      (d) =>
        `<path class="tube" pathLength="1" stroke-dasharray="1 1" d="${d}" stroke="${palette.tube}" stroke-width="${localStroke}" style="animation:${id}-i ${totalDur}s linear infinite"/>`,
    )
    .join('');
  tubeParts.push(`<g transform="translate(26,${fmt((H - iconSize) / 2)}) scale(${fmt(scale, 4)})">${iconSvg}</g>`);

  const handleMaxW = W - 92;
  let handleSize = 11.8;
  while (handleSize > 8.8 && approxTextWidth(link.handle, handleSize, 0.62) > handleMaxW) {
    handleSize -= 0.4;
  }

  textParts.push(
    `<text x="76" y="53" font-family="'Archivo',sans-serif" font-size="20" font-weight="700" fill="${palette.text}" class="reveal" style="animation:${id}-t ${totalDur}s linear infinite">${esc(link.label)}</text>`,
    `<text x="76" y="75" font-family="'JetBrains Mono',monospace" font-size="${fmt(handleSize, 1)}" fill="${palette.secondary}" class="reveal" style="animation:${id}-t ${totalDur}s linear infinite">${esc(link.handle)}</text>`,
  );

  const fontCss = await buildFontCss(fonts, {
    archivoText: link.label,
    monoText: link.handle,
  });

  return makeSvg({
    id,
    width: W,
    height: H,
    palette,
    isDark,
    fontCss,
    cssRules: css.join('\n'),
    content: `${glowWrap(id, isDark, tubeParts.join('\n'))}\n${textParts.join('\n')}`,
    alt: `${link.label}: ${link.handle}`,
  });
}

// ---------------------------------------------------------------------------
// Card 9: Footer (1280x160, 10s loop, off at 88%)
// ---------------------------------------------------------------------------

async function renderFooterCard(config, data, tubeText, fonts, theme) {
  const isDark = theme === 'dark';
  const palette = config.colors[theme];
  const id = `ftr-${theme}`;
  const W = 1280;
  const H = 160;
  const totalDur = 10;
  const offSec = totalDur * 0.88;

  const phrase = config.footer || 'Thanks for stopping by';
  let fontSize = 48;
  let laid = tubeText.layout(phrase, fontSize);
  const maxW = W - 120;
  if (laid.width > maxW) {
    fontSize = Math.floor((fontSize * maxW) / laid.width);
    laid = tubeText.layout(phrase, fontSize);
  }
  const startX = (W - laid.width) * 0.5;
  const baselineY = 82;

  const phraseMarkup = tubeGlyphMarkup({
    glyphs: laid.glyphs,
    originX: startX,
    baselineY,
    strokeWidth: 2.3,
    coreWidth: 0.72,
    palette,
    isDark,
    animPrefix: `${id}-p`,
    totalDur,
    startSec: 0.25,
    letterDur: 0.45,
    letterStep: 0.14,
    offSec,
    withFill: true,
    fillOpacity: isDark ? 0.14 : 0.1,
    fillStartSec: 0.25 + laid.glyphs.length * 0.14 + 0.4,
  });

  const dateLabel = formatShortDate(data.fetchedAt || new Date().toISOString());
  const subText = `Lit up ${dateLabel}. It refreshes every day.`;
  const subStart = Math.min(0.25 + laid.glyphs.length * 0.14 + 0.65, offSec - 0.6);
  const subCss = fadeKeyframes(`${id}-sub`, totalDur, subStart, subStart + 0.55, offSec);
  const lineW = Math.min(laid.width + 64, maxW);
  const lineCss = drawTubeKeyframes(`${id}-ln`, totalDur, 0.2, 1.1, offSec);

  const tubes = `
    ${phraseMarkup.tubes}
    <path class="tube" pathLength="1" stroke-dasharray="1 1" d="M${fmt((W - lineW) / 2)} 102H${fmt((W + lineW) / 2)}" stroke="${palette.faint}" stroke-width="1.3" style="animation:${id}-ln ${totalDur}s linear infinite"/>
  `;

  const content = `
    ${phraseMarkup.fills}
    ${glowWrap(id, isDark, tubes)}
    <text x="${W / 2}" y="130" text-anchor="middle" font-family="'JetBrains Mono',monospace" font-size="13.5" fill="${palette.secondary}" class="reveal" style="animation:${id}-sub ${totalDur}s linear infinite">${esc(subText)}</text>
  `;

  const fontCss = await buildFontCss(fonts, {
    archivoText: '',
    monoText: subText,
  });

  return makeSvg({
    id,
    width: W,
    height: H,
    palette,
    isDark,
    fontCss,
    cssRules: `${phraseMarkup.css}\n${subCss}\n${lineCss}`,
    content,
    alt: `${phrase} — ${subText}`,
  });
}

// ---------------------------------------------------------------------------
// Standalone traced-face SVG (for visual inspection & tuning)
// ---------------------------------------------------------------------------

function renderStandalonePortraitPreview(config, portrait) {
  const palette = config.colors.dark;
  const pad = 24;
  const vw = portrait.width + pad * 2;
  const vh = portrait.height + pad;
  const glowPaths = portrait.outlineStrokes
    .map(
      (s) =>
        `<path d="${s.d}" fill="none" stroke="${palette.tube}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`,
    )
    .join('\n');
  const corePaths = portrait.outlineStrokes
    .map(
      (s) =>
        `<path d="${s.d}" fill="none" stroke="${palette.core}" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/>`,
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="460" height="${Math.round((460 * vh) / vw)}" viewBox="0 0 ${fmt(vw)} ${fmt(vh)}" role="img" aria-label="Portrait cutout preview">
  <title>Portrait cutout preview</title>
  <defs>
    <filter id="pf-glow" filterUnits="userSpaceOnUse" x="0" y="0" width="${fmt(vw)}" height="${fmt(vh)}">
      <feGaussianBlur in="SourceGraphic" stdDeviation="4.5" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
  </defs>
  <rect x="0" y="0" width="${fmt(vw)}" height="${fmt(vh)}" rx="18" fill="${palette.card}"/>
  <g filter="url(#pf-glow)" transform="translate(${pad},${pad})">${glowPaths}</g>
  <image href="${portrait.dataUri}" x="${pad}" y="${pad}" width="${portrait.width}" height="${portrait.height}"/>
  <g transform="translate(${pad},${pad})" opacity="0.85">${corePaths}</g>
</svg>
`;
}

// ---------------------------------------------------------------------------
// README.md generator
// ---------------------------------------------------------------------------

function pictureTag({ fileBase, alt, width }) {
  return `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${fileBase}-dark.svg"><source media="(prefers-color-scheme: light)" srcset="profile/cards/${fileBase}-light.svg"><img alt="${esc(alt)}" src="profile/cards/${fileBase}-dark.svg" width="${width}"></picture>`;
}

function generateReadme(config) {
  const projectPairs = [];
  for (let i = 0; i < config.projects.length; i += 2) {
    const row = config.projects.slice(i, i + 2).map((p, offset) => {
      const idx = i + offset + 1;
      return `<a href="${esc(p.url)}">${pictureTag({
        fileBase: `project-${idx}`,
        alt: `${p.name} — ${p.description}`,
        width: '49%',
      })}</a>`;
    });
    projectPairs.push(`<p align="center">\n  ${row.join('\n  ')}\n</p>`);
  }

  const linkButtons = config.links.map(
    (link, i) =>
      `<a href="${esc(link.url)}">${pictureTag({
        fileBase: `link-${i + 1}`,
        alt: `${link.label}: ${link.handle}`,
        width: '23%',
      })}</a>`,
  );

  return [
    `<p align="center">`,
    `  ${pictureTag({ fileBase: 'header', alt: `${config.headerName} — ${config.role} (${config.location})`, width: '100%' })}`,
    `</p>`,
    ``,
    `<p align="center">`,
    `  ${pictureTag({ fileBase: 'about', alt: `About ${config.headerName}`, width: '100%' })}`,
    `</p>`,
    ``,
    `<p align="center">`,
    `  ${pictureTag({ fileBase: 'stack', alt: `Tech stack: ${config.stack.map((s) => s.name).join(', ')}`, width: '100%' })}`,
    `</p>`,
    ``,
    `<p align="center">`,
    `  ${pictureTag({ fileBase: 'stats', alt: `${config.headerName}'s GitHub stats`, width: '49%' })}`,
    `  ${pictureTag({ fileBase: 'languages', alt: `${config.headerName}'s top languages`, width: '49%' })}`,
    `</p>`,
    ``,
    `<p align="center">`,
    `  ${pictureTag({ fileBase: 'contributions', alt: `${config.headerName}'s GitHub contribution calendar`, width: '100%' })}`,
    `</p>`,
    ``,
    `<p align="center">`,
    `  ${pictureTag({ fileBase: 'projects-heading', alt: 'Featured projects', width: '100%' })}`,
    `</p>`,
    ``,
    ...projectPairs,
    ``,
    `<p align="center">`,
    `  ${linkButtons.join('\n  ')}`,
    `</p>`,
    ``,
    `<p align="center">`,
    `  ${pictureTag({ fileBase: 'footer', alt: config.footer || 'Thanks for stopping by', width: '100%' })}`,
    `</p>`,
    ``,
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Main entry
// ---------------------------------------------------------------------------

async function main() {
  const config = JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8'));
  const data = await loadData(config);
  const fonts = await loadFonts();
  const tubeText = createTubeTextBuilder(fonts.archivoBuf);
  const portrait = await preparePortrait(config);

  console.log(
    `Portrait cutout ${portrait.sourceSize} -> ${portrait.width}x${portrait.height} (transparency=${portrait.hasTransparency}, bgFraction=${(portrait.bgFraction * 100).toFixed(1)}%, png=${(portrait.pngBytes / 1024).toFixed(1)} KB, outlines=${portrait.outlineStrokes.length})`,
  );
  if (!portrait.hasTransparency && (portrait.bgFraction < 0.08 || portrait.bgFraction > 0.92)) {
    console.warn('WARNING: Background flood-fill fraction looks unusual. Check profile/traced-face.svg and tune thresholds.');
  }

  await fs.mkdir(CARDS_DIR, { recursive: true });
  await fs.writeFile(TRACED_FACE_PATH, renderStandalonePortraitPreview(config, portrait), 'utf8');

  const themes = ['dark', 'light'];
  let written = 0;

  for (const theme of themes) {
    const outputs = [
      ['header', await renderHeaderCard(config, portrait, tubeText, fonts, theme)],
      ['about', await renderAboutCard(config, fonts, theme)],
      ['stack', await renderStackCard(config, fonts, theme)],
      ['stats', await renderStatsCard(config, data, tubeText, fonts, theme)],
      ['languages', await renderLanguagesCard(config, data, fonts, theme)],
      ['contributions', await renderContributionsCard(config, data, tubeText, fonts, theme)],
      ['projects-heading', await renderProjectsHeadingCard(config, fonts, theme)],
      ['footer', await renderFooterCard(config, data, tubeText, fonts, theme)],
    ];

    for (let i = 0; i < config.projects.length; i += 1) {
      outputs.push([`project-${i + 1}`, await renderProjectCard(config.projects[i], i, config, fonts, theme)]);
    }
    for (let i = 0; i < config.links.length; i += 1) {
      outputs.push([`link-${i + 1}`, await renderLinkCard(config.links[i], i, config, fonts, theme)]);
    }

    for (const [base, svg] of outputs) {
      await fs.writeFile(path.join(CARDS_DIR, `${base}-${theme}.svg`), svg, 'utf8');
      written += 1;
    }
  }

  await fs.writeFile(README_PATH, generateReadme(config), 'utf8');
  console.log(
    `Rendered ${written} SVG cards (${data.isSample ? 'SAMPLE DATA' : 'LIVE DATA'}), cleaned ${tubeText.getCleanedCount()} overlapping glyph(s), wrote README.md.`,
  );
}

main().catch((err) => {
  console.error('Render failed:', err);
  process.exit(1);
});
