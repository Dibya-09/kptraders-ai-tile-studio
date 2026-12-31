// Splits every multi-tile Sekol catalogue sheet into:
//   1. A clean combined wall/set preview -> public/tiles/rooms/sekol-pXX-set.jpg (used as catalogue card imageUrl)
//   2. Clean individual SINGLE tiles -> public/tiles/swatches/sekol-pXX-*.jpg (used in modal, 3D inspector & AI studio)
// Preserves Kothari and 2x2-dc entries untouched.
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as mupdf from 'mupdf';

const RAW_DIR = path.resolve('public', 'tiles', 'sekol');
const OUT_SWATCH_DIR = path.resolve('public', 'tiles', 'swatches');
const OUT_ROOM_DIR = path.resolve('public', 'tiles', 'rooms');
const OUT_AI_DIR = path.resolve('..', 'ai-dataset', 'tiles');
const CAT_PATH = path.resolve('src', 'data', 'generatedCatalogue.js');

fs.mkdirSync(OUT_SWATCH_DIR, { recursive: true });
fs.mkdirSync(OUT_ROOM_DIR, { recursive: true });
fs.mkdirSync(OUT_AI_DIR, { recursive: true });

function loadRgbPixmap(filePath) {
  const buf = fs.readFileSync(filePath);
  const img = new mupdf.Image(buf);
  const raw = img.toPixmap();
  let rgb = raw;
  try {
    if (raw.getNumberOfComponents() !== 3) {
      rgb = raw.convertToColorSpace(mupdf.ColorSpace.DeviceRGB, false);
    }
  } catch {
    rgb = raw;
  }
  return {
    pix: rgb,
    cleanup() {
      if (rgb !== raw) rgb.destroy();
      raw.destroy();
      img.destroy();
    },
  };
}

function getPx(pix, x, y) {
  const n = pix.getNumberOfComponents();
  const d = pix.getPixels();
  const cx = Math.max(0, Math.min(pix.getWidth() - 1, x));
  const cy = Math.max(0, Math.min(pix.getHeight() - 1, y));
  const i = cy * pix.getStride() + cx * n;
  return [d[i], d[i + 1], d[i + 2]];
}

function saveCrop(srcPix, x0, y0, x1, y1, outPath, maxDim = 800, quality = 91) {
  const sw = srcPix.getWidth();
  const sh = srcPix.getHeight();
  const cx0 = Math.max(0, Math.min(sw - 2, Math.round(x0)));
  const cy0 = Math.max(0, Math.min(sh - 2, Math.round(y0)));
  const cx1 = Math.max(cx0 + 1, Math.min(sw, Math.round(x1)));
  const cy1 = Math.max(cy0 + 1, Math.min(sh, Math.round(y1)));
  const cw = cx1 - cx0;
  const ch = cy1 - cy0;
  const scale = Math.min(1, maxDim / Math.max(cw, ch));
  const dw = Math.max(1, Math.round(cw * scale));
  const dh = Math.max(1, Math.round(ch * scale));

  const n = srcPix.getNumberOfComponents();
  const srcStride = srcPix.getStride();
  const srcData = srcPix.getPixels();

  const dstPix = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, dw, dh], false);
  const dstStride = dstPix.getStride();
  const dstData = dstPix.getPixels();

  for (let y = 0; y < dh; y++) {
    const sy = cy0 + Math.min(ch - 1, Math.floor((y / dh) * ch));
    for (let x = 0; x < dw; x++) {
      const sx = cx0 + Math.min(cw - 1, Math.floor((x / dw) * cw));
      const si = sy * srcStride + sx * n;
      const di = y * dstStride + x * 3;
      dstData[di] = srcData[si];
      dstData[di + 1] = srcData[si + 1];
      dstData[di + 2] = srcData[si + 2];
    }
  }

  const jpg = Buffer.from(dstPix.asJPEG(quality));
  dstPix.destroy();
  fs.writeFileSync(outPath, jpg);
  return jpg;
}

// Find tight bounding box of a single large non-white panel on a white Sekol page,
// trimming off soft drop shadows on the right/bottom edges.
function findMainPanelBox(pix, searchX0Frac = 0.06, searchY0Frac = 0.19, searchX1Frac = 0.96, searchY1Frac = 0.92) {
  const w = pix.getWidth();
  const h = pix.getHeight();
  const sx0 = Math.round(w * searchX0Frac);
  const sy0 = Math.round(h * searchY0Frac);
  const sx1 = Math.round(w * searchX1Frac);
  const sy1 = Math.round(h * searchY1Frac);

  // Measure fraction of row/col that is clearly darker than white (skip tiny text by requiring >= 30% width/height)
  const isStrongNonWhite = (p) => (p[0] < 248 || p[1] < 248 || p[2] < 248);
  // Drop shadow tends to be very uniform pale grey (r=g=b in 195..248) only 10-35px past right/bottom edge.
  const isShadowLike = (p) => Math.abs(p[0] - p[1]) < 6 && Math.abs(p[1] - p[2]) < 6 && p[0] > 185 && p[0] <= 248;

  const rowScore = (y) => {
    let hit = 0;
    let total = 0;
    for (let x = sx0; x < sx1; x += 12) {
      if (isStrongNonWhite(getPx(pix, x, y))) hit++;
      total++;
    }
    return hit / Math.max(1, total);
  };

  // Use middle y band to find panel left/right accurately (ignores small left margin labels like "LT", "HL1", "DK")
  let y0 = sy0;
  let y1 = sy1;
  while (y0 < sy1 && rowScore(y0) < 0.25) y0 += 4;
  while (y1 > y0 && rowScore(y1) < 0.25) y1 -= 4;

  const colScore = (x) => {
    let hit = 0;
    let total = 0;
    for (let y = y0 + 20; y < y1 - 20; y += 12) {
      if (isStrongNonWhite(getPx(pix, x, y))) hit++;
      total++;
    }
    return hit / Math.max(1, total);
  };

  let x0 = sx0;
  let x1 = sx1;
  while (x0 < sx1 && colScore(x0) < 0.35) x0 += 4;
  while (x1 > x0 && colScore(x1) < 0.35) x1 -= 4;

  // Trim pure-grey drop shadow strip from right & bottom edges
  const isColMostlyShadow = (x) => {
    let s = 0;
    let t = 0;
    for (let y = y0 + 20; y < y1 - 20; y += 16) {
      const p = getPx(pix, x, y);
      if (isShadowLike(p) || !isStrongNonWhite(p)) s++;
      t++;
    }
    return t > 0 && s / t > 0.92;
  };
  const isRowMostlyShadow = (y) => {
    let s = 0;
    let t = 0;
    for (let x = x0 + 20; x < x1 - 20; x += 16) {
      const p = getPx(pix, x, y);
      if (isShadowLike(p) || !isStrongNonWhite(p)) s++;
      t++;
    }
    return t > 0 && s / t > 0.92;
  };

  let trimRight = 0;
  while (x1 > x0 + 200 && trimRight < 60 && isColMostlyShadow(x1)) {
    x1 -= 2;
    trimRight += 2;
  }
  let trimBottom = 0;
  while (y1 > y0 + 200 && trimBottom < 60 && isRowMostlyShadow(y1)) {
    y1 -= 2;
    trimBottom += 2;
  }

  // Tiny 4px safe inset to guarantee zero edge halo
  return { x0: x0 + 4, y0: y0 + 4, x1: x1 - 4, y1: y1 - 4 };
}

// Per-page exact layout specs verified directly against the raw Sekol PDF pages.
// All fractional box coordinates are normalized to the full raw page image [0..1]
// UNLESS inside `panel` (relative to detected main panel box [0..1]).
const SEKOL_SPECS = {
  // 2x2 grids of 300x300 repeated tiles (limit searchY1 to exclude SKU label + bottom icon strip)
  'sekol-p02': { kind: 'panel-grid', cols: 2, rows: 2, pick: [{ label: 'Single Tile', c: 0, r: 0, key: 't1' }], inset: 0.015, searchY0: 0.21, searchY1: 0.82 },
  'sekol-p03': { kind: 'panel-grid', cols: 2, rows: 2, pick: [{ label: 'Single Tile', c: 0, r: 0, key: 't1' }], inset: 0.015, searchY0: 0.21, searchY1: 0.82 },
  'sekol-p04': { kind: 'panel-grid', cols: 2, rows: 2, pick: [{ label: 'Single Tile', c: 0, r: 0, key: 't1' }], inset: 0.015, searchY0: 0.21, searchY1: 0.82 },

  // 2x3 repeated wall tile sheets
  'sekol-p05': { kind: 'panel-grid', cols: 2, rows: 3, pick: [{ label: 'Single Tile', c: 0, r: 0, key: 't1' }], inset: 0.008 },
  'sekol-p06': { kind: 'panel-grid', cols: 2, rows: 3, pick: [{ label: 'Single Tile', c: 0, r: 0, key: 't1' }], inset: 0.004 },

  // Multi-SKU bordered card sheet: Pooja Room 10069 (no text, exact card boxes)
  'sekol-p07': {
    kind: 'manual',
    setBox: [0.135, 0.135, 0.865, 0.505],
    tiles: [
      { key: 'lt', label: 'Light (10069-LT)', box: [0.163, 0.149, 0.484, 0.308] },
      { key: 'hl5', label: 'Highlighter Bells (10069-HL5)', box: [0.163, 0.332, 0.484, 0.491] },
      { key: 'hl6', label: 'Highlighter Kalash (10069-HL6)', box: [0.516, 0.332, 0.837, 0.491] },
    ],
  },

  // Stacked 3-row concept sets (LT / HL1 / DK, 2 columns side-by-side)
  'sekol-p08': {
    kind: 'panel-grid', cols: 2, rows: 3,
    pick: [
      { label: 'Light (LT)', c: 0, r: 0, key: 'lt' },
      { label: 'Highlighter (HL1)', c: 0, r: 1, key: 'hl' },
      { label: 'Dark (DK)', c: 0, r: 2, key: 'dk' },
    ],
    searchY0: 0.27,
  },
  'sekol-p09': {
    kind: 'panel-grid', cols: 2, rows: 3,
    pick: [
      { label: 'Light (LT)', c: 0, r: 0, key: 'lt' },
      { label: 'Highlighter (HL1)', c: 0, r: 1, key: 'hl' },
      { label: 'Dark (DK)', c: 0, r: 2, key: 'dk' },
    ],
    searchY0: 0.27,
  },
  'sekol-p10': {
    kind: 'panel-grid', cols: 2, rows: 3,
    pick: [
      { label: 'Light (LT)', c: 0, r: 0, key: 'lt' },
      { label: 'Highlighter (HL1)', c: 0, r: 1, key: 'hl' },
      { label: 'Dark (DK)', c: 0, r: 2, key: 'dk' },
    ],
    searchY0: 0.27,
  },

  // Single seamless tile / wall pattern
  'sekol-p11': { kind: 'panel-grid', cols: 2, rows: 3, pick: [{ label: 'Single Tile', c: 0, r: 0, key: 't1' }], searchY0: 0.26 },
  'sekol-p13': { kind: 'panel-grid', cols: 2, rows: 2, pick: [{ label: 'Single Tile', c: 0, r: 0, key: 't1' }], searchY0: 0.26 },
  'sekol-p19': { kind: 'panel-grid', cols: 2, rows: 3, pick: [{ label: 'Single Tile', c: 0, r: 0, key: 't1' }], searchY0: 0.26 },

  // Stacked 4-row concept sets (2 columns side-by-side)
  'sekol-p12': {
    kind: 'panel-grid', cols: 2, rows: 4,
    pick: [
      { label: 'Light (LT)', c: 0, r: 0, key: 'lt' },
      { label: 'Highlighter B (HL1-B)', c: 0, r: 1, key: 'hlb' },
      { label: 'Highlighter A (HL1-A)', c: 0, r: 2, key: 'hla' },
      { label: 'Dark (DK)', c: 0, r: 3, key: 'dk' },
    ],
    searchY0: 0.22,
  },
  'sekol-p17': {
    kind: 'panel-grid', cols: 2, rows: 4,
    pick: [
      { label: 'Light (LT)', c: 0, r: 0, key: 'lt' },
      { label: 'Highlighter A (HL1-A)', c: 0, r: 1, key: 'hla' },
      { label: 'Highlighter B (HL1-B)', c: 0, r: 2, key: 'hlb' },
      { label: 'Dark (DK)', c: 0, r: 3, key: 'dk' },
    ],
    searchY0: 0.22,
  },
  'sekol-p23': {
    kind: 'panel-grid', cols: 2, rows: 4,
    pick: [
      { label: 'Light (LT)', c: 0, r: 0, key: 'lt' },
      { label: 'Highlighter 1 (HL1)', c: 0, r: 1, key: 'hl1' },
      { label: 'Highlighter 2 (HL2)', c: 0, r: 2, key: 'hl2' },
      { label: 'Dark (DK)', c: 0, r: 3, key: 'dk' },
    ],
    searchY0: 0.22,
  },

  // Stacked 3-row sets (continued)
  'sekol-p14': {
    kind: 'panel-grid', cols: 2, rows: 3,
    pick: [
      { label: 'Light (LT)', c: 0, r: 0, key: 'lt' },
      { label: 'Highlighter (HL1)', c: 0, r: 1, key: 'hl' },
      { label: 'Dark (DK)', c: 0, r: 2, key: 'dk' },
    ],
    searchY0: 0.27,
  },
  'sekol-p15': {
    kind: 'panel-grid', cols: 2, rows: 3,
    pick: [
      { label: 'Light (LT)', c: 0, r: 0, key: 'lt' },
      { label: 'Highlighter (HL1)', c: 0, r: 1, key: 'hl' },
      { label: 'Dark (DK)', c: 0, r: 2, key: 'dk' },
    ],
    searchY0: 0.27,
  },
  'sekol-p16': {
    kind: 'panel-grid', cols: 2, rows: 3,
    pick: [
      { label: 'Light (LT)', c: 0, r: 0, key: 'lt' },
      { label: 'Highlighter (HL1)', c: 0, r: 1, key: 'hl' },
      { label: 'Dark (DK)', c: 0, r: 2, key: 'dk' },
    ],
    searchY0: 0.27,
  },
  'sekol-p18': {
    kind: 'panel-grid', cols: 2, rows: 3,
    pick: [
      { label: 'Light (LT)', c: 0, r: 0, key: 'lt' },
      { label: 'Highlighter (HL1)', c: 0, r: 1, key: 'hl' },
      { label: 'Dark (DK)', c: 0, r: 2, key: 'dk' },
    ],
    searchY0: 0.27,
  },
  'sekol-p20': {
    kind: 'panel-grid', cols: 2, rows: 3,
    pick: [
      { label: 'Light (LT)', c: 0, r: 0, key: 'lt' },
      { label: 'Highlighter (HL1)', c: 0, r: 1, key: 'hl' },
      { label: 'Dark (DK)', c: 0, r: 2, key: 'dk' },
    ],
    searchY0: 0.27,
  },
  'sekol-p21': {
    kind: 'panel-grid', cols: 2, rows: 3,
    pick: [
      { label: 'Light (LT)', c: 0, r: 0, key: 'lt' },
      { label: 'Highlighter (HL1)', c: 0, r: 1, key: 'hl' },
      { label: 'Dark (DK)', c: 0, r: 2, key: 'dk' },
    ],
    searchY0: 0.27,
  },

  // Multi-SKU bordered card sheet: Kitchen 19024 / 19025 (zero text!)
  'sekol-p22': {
    kind: 'manual',
    setBox: [0.125, 0.145, 0.875, 0.905],
    tiles: [
      { key: '19024-dk', label: 'Dark (19024-DK)', box: [0.143, 0.159, 0.471, 0.322] },
      { key: '19024-hl1', label: 'Teapot Flowers (19024-HL1)', box: [0.526, 0.159, 0.855, 0.322] },
      { key: '19024-hl2', label: 'Coffee Set (19024-HL2)', box: [0.526, 0.354, 0.855, 0.517] },
      { key: '19025-hl1', label: 'Blue Teapot (19025-HL1)', box: [0.143, 0.564, 0.471, 0.727] },
    ],
  },

  // Special Color single solid pages (top = 1 single tile, bottom = 2x2 set)
  'sekol-p24': { kind: 'solid-color' },
  'sekol-p25': { kind: 'solid-color' },
  'sekol-p26': { kind: 'solid-color' },
  'sekol-p27': { kind: 'solid-color' },
  'sekol-p30': { kind: 'solid-color' },
  'sekol-p32': { kind: 'solid-color' },

  // Elevation 2x3 already-split grids: just generate clean combined set preview for home screen!
  'sekol-p28': { kind: 'keep-swatches-add-set', setBox: [0.075, 0.155, 0.925, 0.848] },
  'sekol-p29': { kind: 'keep-swatches-add-set', setBox: [0.075, 0.155, 0.925, 0.848] },

  // Fish Collection 10520: 2 vertical 4-tile concept stacks side-by-side
  'sekol-p31': {
    kind: 'manual',
    setBox: [0.078, 0.152, 0.922, 0.866],
    tiles: [
      { key: 'lt', label: 'Light (10520-LT)', box: [0.088, 0.160, 0.432, 0.330] },
      { key: 'p1a', label: 'Dolphins Poster A', box: [0.088, 0.336, 0.432, 0.506] },
      { key: 'p1b', label: 'Fish Poster B', box: [0.088, 0.512, 0.432, 0.682] },
      { key: 'hl2a', label: 'Floral Hanging HL2-A', box: [0.568, 0.336, 0.912, 0.506] },
      { key: 'hl2b', label: 'Birds & Lotus HL2-B', box: [0.568, 0.512, 0.912, 0.682] },
      { key: 'dk', label: 'Dark Water (10520-DK)', box: [0.088, 0.688, 0.432, 0.858] },
    ],
  },
};

const rawCat = fs.readFileSync(CAT_PATH, 'utf-8');
const header = rawCat.split('\n')[0];
const tiles = JSON.parse(rawCat.slice(rawCat.indexOf('['), rawCat.lastIndexOf(']') + 1));

let updatedPages = 0;
let totalSwatches = 0;

for (const tile of tiles) {
  const spec = SEKOL_SPECS[tile.id];
  if (!spec) continue;

  const num = tile.id.replace('sekol-', '');
  const srcPath = path.join(RAW_DIR, `main-${num}.jpg`);
  if (!fs.existsSync(srcPath)) {
    console.warn('[MISSING RAW]', srcPath);
    continue;
  }

  const { pix, cleanup } = loadRgbPixmap(srcPath);
  const w = pix.getWidth();
  const h = pix.getHeight();
  const setFile = `${tile.id}-set.jpg`;
  const setOutPath = path.join(OUT_ROOM_DIR, setFile);

  if (spec.kind === 'keep-swatches-add-set') {
    const [x0, y0, x1, y1] = spec.setBox;
    saveCrop(pix, w * x0, h * y0, w * x1, h * y1, setOutPath, 900, 90);
    tile.imageUrl = `/tiles/rooms/${setFile}`;
    cleanup();
    updatedPages++;
    continue;
  }

  const swatchEntries = [];

  if (spec.kind === 'panel-grid') {
    const box = findMainPanelBox(pix, 0.06, spec.searchY0 ?? 0.19, 0.96, spec.searchY1 ?? 0.93);
    saveCrop(pix, box.x0, box.y0, box.x1, box.y1, setOutPath, 920, 90);

    const pw = box.x1 - box.x0;
    const ph = box.y1 - box.y0;
    const cw = pw / spec.cols;
    const ch = ph / spec.rows;
    const insetFrac = spec.inset ?? 0.008;

    for (const item of spec.pick) {
      const tx0 = box.x0 + item.c * cw + cw * insetFrac;
      const ty0 = box.y0 + item.r * ch + ch * insetFrac;
      const tx1 = box.x0 + (item.c + 1) * cw - cw * insetFrac;
      const ty1 = box.y0 + (item.r + 1) * ch - ch * insetFrac;
      const outName = `${tile.id}-${item.key}.jpg`;
      const jpg = saveCrop(pix, tx0, ty0, tx1, ty1, path.join(OUT_SWATCH_DIR, outName), 680, 91);
      fs.writeFileSync(path.join(OUT_AI_DIR, outName), jpg);
      swatchEntries.push({ label: item.label, url: `/tiles/swatches/${outName}` });
      totalSwatches++;
    }
  } else if (spec.kind === 'manual') {
    const [sx0, sy0, sx1, sy1] = spec.setBox;
    saveCrop(pix, w * sx0, h * sy0, w * sx1, h * sy1, setOutPath, 920, 90);

    for (const item of spec.tiles) {
      const [bx0, by0, bx1, by1] = item.box;
      const outName = `${tile.id}-${item.key}.jpg`;
      const jpg = saveCrop(pix, w * bx0, h * by0, w * bx1, h * by1, path.join(OUT_SWATCH_DIR, outName), 680, 91);
      fs.writeFileSync(path.join(OUT_AI_DIR, outName), jpg);
      swatchEntries.push({ label: item.label, url: `/tiles/swatches/${outName}` });
      totalSwatches++;
    }
  } else if (spec.kind === 'solid-color') {
    // Top rectangle = single tile, bottom 2x2 = set preview
    saveCrop(pix, w * 0.16, h * 0.56, w * 0.84, h * 0.90, setOutPath, 900, 90);
    const outName = `${tile.id}-single.jpg`;
    const jpg = saveCrop(pix, w * 0.27, h * 0.23, w * 0.73, h * 0.44, path.join(OUT_SWATCH_DIR, outName), 640, 92);
    fs.writeFileSync(path.join(OUT_AI_DIR, outName), jpg);
    swatchEntries.push({ label: 'Single Tile', url: `/tiles/swatches/${outName}` });
    totalSwatches++;
  }

  cleanup();

  // Remove old combined/dirty single-swatch file if it exists
  const oldFlatFile = path.join(OUT_SWATCH_DIR, `${tile.id}.jpg`);
  if (fs.existsSync(oldFlatFile)) fs.unlinkSync(oldFlatFile);
  const oldAiFlatFile = path.join(OUT_AI_DIR, `${tile.id}.jpg`);
  if (fs.existsSync(oldAiFlatFile)) fs.unlinkSync(oldAiFlatFile);

  const preferred =
    swatchEntries.find((s) => /hl|highlighter|poster|teapot/i.test(s.label)) ||
    swatchEntries.find((s) => /dark/i.test(s.label)) ||
    swatchEntries[0];

  tile.imageUrl = `/tiles/rooms/${setFile}`;
  tile.swatchUrl = preferred.url;
  tile.swatches = swatchEntries;
  tile.hasCleanSwatch = true;
  updatedPages++;
  console.log(`✓ ${tile.id}: set preview + ${swatchEntries.length} single tile(s)`);
}

// Clean up stale unreferenced sekol-p29.jpg if left over
const staleP29 = path.join(OUT_SWATCH_DIR, 'sekol-p29.jpg');
if (fs.existsSync(staleP29)) fs.unlinkSync(staleP29);

fs.writeFileSync(CAT_PATH, `${header}\nexport const PDF_TILES = ${JSON.stringify(tiles, null, 2)};\n`, 'utf-8');
console.log(`\nDone! Updated ${updatedPages} Sekol pages | Extracted ${totalSwatches} clean single tiles.`);
