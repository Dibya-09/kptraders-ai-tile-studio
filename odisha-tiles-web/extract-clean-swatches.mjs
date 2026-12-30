// Extracts pure, logo-free, text-free tile swatches across ALL 3 catalogues (2x2-dc, kothari, sekol)
// Saves to public/tiles/swatches/ AND ../ai-dataset/tiles/ and updates src/data/generatedCatalogue.js
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as mupdf from 'mupdf';

const OUT_WEB_DIR = path.resolve('public', 'tiles', 'swatches');
const OUT_AI_DIR = path.resolve('..', 'ai-dataset', 'tiles');
fs.mkdirSync(OUT_WEB_DIR, { recursive: true });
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

function cropPixmapToJpeg(srcPix, x0, y0, x1, y1, maxDim = 640, quality = 90) {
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
  return { jpg, width: dw, height: dh };
}

function getPixel(pix, x, y) {
  const n = pix.getNumberOfComponents();
  const d = pix.getPixels();
  const i = y * pix.getStride() + x * n;
  return [d[i], d[i + 1], d[i + 2]];
}

function colorDist(a, b) {
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
}

// Find the rectangular crop inside a flat solid background (like Kothari grey header or Sekol white page)
// by checking exact tile-box regions.
function detectKothariSwatchBox(pix) {
  const w = pix.getWidth();
  const h = pix.getHeight();
  // Sample flat grey header color right of title area
  const bg = getPixel(pix, Math.round(w * 0.85), Math.round(h * 0.08));
  const isGreyBg = Math.abs(bg[0] - bg[1]) < 15 && Math.abs(bg[1] - bg[2]) < 15 && bg[0] > 110 && bg[0] < 200;
  if (!isGreyBg) return null;

  // On Kothari 30x45 layouts, top-left swatch (HL1/HL1A) sits around x: 9.6%..33.4%, y: 13.4%..25.6%,
  // and top-middle (L) sits x: 35.8%..59.4%, y: 13.4%..25.6%,
  // bottom-middle (D) sits x: 35.8%..59.4%, y: 27.6%..39.8%,
  // floor (F) sits x: 61.9%..77.8%, y: 27.6%..39.8%.
  // Verify each candidate rectangle has high internal contrast OR differs strongly from grey bg,
  // and refine borders tightly inward to remove drop shadow & grey pixels.
  const candidates = [
    { key: 'hl', x0: 0.095, y0: 0.132, x1: 0.335, y1: 0.258 },
    { key: 'd', x0: 0.356, y0: 0.274, x1: 0.595, y1: 0.400 },
    { key: 'l', x0: 0.356, y0: 0.132, x1: 0.595, y1: 0.258 },
    { key: 'f', x0: 0.618, y0: 0.274, x1: 0.780, y1: 0.400 },
  ];

  const found = [];
  for (const c of candidates) {
    let bx0 = Math.round(w * c.x0);
    let by0 = Math.round(h * c.y0);
    let bx1 = Math.round(w * c.x1);
    let by1 = Math.round(h * c.y1);

    // Measure fraction of interior pixels differing from grey background (or check texture)
    const sx0 = bx0 + 18;
    const sx1 = bx1 - 18;
    const sy0 = by0 + 18;
    const sy1 = by1 - 18;
    let diffCount = 0;
    let total = 0;
    const step = 12;
    for (let y = sy0; y < sy1; y += step) {
      for (let x = sx0; x < sx1; x += step) {
        if (colorDist(getPixel(pix, x, y), bg) > 12) diffCount++;
        total++;
      }
    }
    if (total === 0 || diffCount / total < 0.75) continue;

    // Tightly shrink edges inward if edge strip is still close to grey bg (or shadow)
    const stripDiff = (isRow, pos, a, b) => {
      let ok = 0;
      let n = 0;
      for (let t = a; t < b; t += 8) {
        const px = isRow ? getPixel(pix, t, pos) : getPixel(pix, pos, t);
        if (colorDist(px, bg) > 20) ok++;
        n++;
      }
      return n > 0 && ok / n > 0.6;
    };

    const midX0 = bx0 + Math.round((bx1 - bx0) * 0.15);
    const midX1 = bx1 - Math.round((bx1 - bx0) * 0.15);
    const midY0 = by0 + Math.round((by1 - by0) * 0.15);
    const midY1 = by1 - Math.round((by1 - by0) * 0.15);
    while (by0 < midY0 && !stripDiff(true, by0, midX0, midX1)) by0 += 2;
    while (by1 > midY1 && !stripDiff(true, by1 - 1, midX0, midX1)) by1 -= 2;
    while (bx0 < midX0 && !stripDiff(false, bx0, midY0, midY1)) bx0 += 2;
    while (bx1 > midX1 && !stripDiff(false, bx1 - 1, midY0, midY1)) bx1 -= 2;

    // Extra 10px inset to guarantee zero grey drop-shadow border
    bx0 += 10;
    by0 += 10;
    bx1 -= 12;
    by1 -= 14;
    if (bx1 - bx0 > 200 && by1 - by0 > 200) {
      found.push({ key: c.key, x0: bx0, y0: by0, x1: bx1, y1: by1 });
    }
  }
  return found.length > 0 ? found : null;
}

function rowNonWhite(pix, y, x0, x1) {
  let nw = 0;
  let t = 0;
  for (let x = x0; x < x1; x += 10) {
    const p = getPixel(pix, x, y);
    if (p[0] < 245 || p[1] < 245 || p[2] < 245) nw++;
    t++;
  }
  return nw / Math.max(1, t);
}

function colNonWhite(pix, x, y0, y1) {
  let nw = 0;
  let t = 0;
  for (let y = y0; y < y1; y += 10) {
    const p = getPixel(pix, x, y);
    if (p[0] < 245 || p[1] < 245 || p[2] < 245) nw++;
    t++;
  }
  return nw / Math.max(1, t);
}

function findWhiteBand(pix, yMinFrac, yMaxFrac) {
  const w = pix.getWidth();
  const h = pix.getHeight();
  const y0 = Math.round(h * yMinFrac);
  const y1 = Math.round(h * yMaxFrac);
  for (let y = y0; y <= y1; y += 6) {
    if (rowNonWhite(pix, y, Math.round(w * 0.1), Math.round(w * 0.9)) < 0.03) return y;
  }
  return -1;
}

function detectSekolSwatchBoxes(pix) {
  const w = pix.getWidth();
  const h = pix.getHeight();
  const bg = getPixel(pix, Math.round(w * 0.04), Math.round(h * 0.05));
  if (bg[0] < 235 || bg[1] < 235 || bg[2] < 235) return null;

  // Case 1: 2x3 Elevation / Multi-SKU grid (white gutter down the center & horizontal white bands)
  const midCol = colNonWhite(pix, Math.round(w * 0.5), Math.round(h * 0.18), Math.round(h * 0.85));
  const band1 = findWhiteBand(pix, 0.355, 0.405);
  const band2 = findWhiteBand(pix, 0.598, 0.648);
  if (midCol < 0.06 && band1 > 0 && band2 > 0) {
    const grid = [
      { key: 't1', x0: 0.090, y0: 0.166, x1: 0.474, y1: 0.353 },
      { key: 't2', x0: 0.524, y0: 0.166, x1: 0.908, y1: 0.353 },
      { key: 't3', x0: 0.090, y0: 0.408, x1: 0.474, y1: 0.594 },
      { key: 't4', x0: 0.524, y0: 0.408, x1: 0.908, y1: 0.594 },
      { key: 't5', x0: 0.090, y0: 0.651, x1: 0.474, y1: 0.836 },
      { key: 't6', x0: 0.524, y0: 0.651, x1: 0.908, y1: 0.836 },
    ];
    const valid = grid
      .map((c) => ({
        key: c.key,
        x0: Math.round(w * c.x0),
        y0: Math.round(h * c.y0),
        x1: Math.round(w * c.x1),
        y1: Math.round(h * c.y1),
      }))
      .filter((b) => {
        let nonWhite = 0;
        let total = 0;
        for (let y = b.y0 + 16; y < b.y1 - 16; y += 20) {
          for (let x = b.x0 + 16; x < b.x1 - 16; x += 20) {
            const p = getPixel(pix, x, y);
            if (p[0] < 245 || p[1] < 245 || p[2] < 245) nonWhite++;
            total++;
          }
        }
        return total > 0 && nonWhite / total > 0.35;
      });
    if (valid.length >= 2) return valid;
  }

  // Case 2: Single large central panel (safe interior box guarantees ZERO header/SKU text & ZERO drop shadow)
  if (w / h > 0.65) {
    const bx0 = Math.round(w * 0.120);
    const bx1 = Math.round(w * 0.880);
    const by0 = Math.round(h * 0.295);
    const by1 = Math.round(h * 0.800);
    return [{ key: 'panel', x0: bx0, y0: by0, x1: bx1, y1: by1 }];
  }

  return null;
}

const catPath = path.resolve('src', 'data', 'generatedCatalogue.js');
const rawCat = fs.readFileSync(catPath, 'utf-8');
const tiles = JSON.parse(rawCat.slice(rawCat.indexOf('['), rawCat.lastIndexOf(']') + 1));

let counts = { '2x2-dc': 0, kothari: 0, sekol: 0, skipped: 0 };
const variantCount = { total: 0 };

for (const tile of tiles) {
  if (tile.id.startsWith('2x2-dc-p')) {
    const cleanFile = `${tile.id}.jpg`;
    const srcPath = path.resolve('public', 'tiles', '2x2-dc', `clean-${tile.id.replace('2x2-dc-', '')}.jpg`);
    if (!fs.existsSync(srcPath)) continue;
    const { pix, cleanup } = loadRgbPixmap(srcPath);
    const w = pix.getWidth();
    const h = pix.getHeight();
    const ratio = w / h;
    const box =
      ratio > 0.65
        ? [w * 0.055, h * 0.168, w * 0.945, h * 0.852]
        : [w * 0.082, h * 0.148, w * 0.518, h * 0.372];
    const { jpg } = cropPixmapToJpeg(pix, ...box, 820, 92);
    cleanup();
    fs.writeFileSync(path.join(OUT_WEB_DIR, cleanFile), jpg);
    fs.writeFileSync(path.join(OUT_AI_DIR, cleanFile), jpg);
    tile.swatchUrl = `/tiles/swatches/${cleanFile}`;
    tile.imageUrl = `/tiles/swatches/${cleanFile}`;
    tile.hasCleanSwatch = true;
    tile.swatches = [{ label: 'Tile', url: `/tiles/swatches/${cleanFile}` }];
    counts['2x2-dc']++;
  } else if (tile.id.startsWith('kothari-p')) {
    const num = tile.id.replace('kothari-', '');
    const srcPath = path.resolve('public', 'tiles', 'kothari', `main-${num}.jpg`);
    if (!fs.existsSync(srcPath)) continue;
    const { pix, cleanup } = loadRgbPixmap(srcPath);
    const boxes = detectKothariSwatchBox(pix);
    if (boxes && boxes.length > 0) {
      const swatchEntries = [];
      for (const b of boxes) {
        const outName = `${tile.id}-${b.key}.jpg`;
        const { jpg } = cropPixmapToJpeg(pix, b.x0, b.y0, b.x1, b.y1, 640, 90);
        fs.writeFileSync(path.join(OUT_WEB_DIR, outName), jpg);
        // Save main highlighter/dark swatch to ai-dataset/tiles/
        if (b.key === 'd' || b.key === 'hl') {
          fs.writeFileSync(path.join(OUT_AI_DIR, outName), jpg);
        }
        swatchEntries.push({
          label: b.key === 'hl' ? 'Highlighter' : b.key === 'l' ? 'Light' : b.key === 'd' ? 'Dark' : 'Floor',
          url: `/tiles/swatches/${outName}`,
        });
        variantCount.total++;
      }
      // Default swatch for Range Try-On = Dark (D) or Highlighter (HL1) so it looks crisp on a wall
      const preferred = swatchEntries.find((s) => s.label === 'Dark') || swatchEntries.find((s) => s.label === 'Highlighter') || swatchEntries[0];
      tile.swatchUrl = preferred.url;
      tile.swatches = swatchEntries;
      tile.hasCleanSwatch = true;
      counts.kothari++;
    } else {
      counts.skipped++;
      console.log('  [SKIP kothari layout]', tile.id);
    }
    cleanup();
  } else if (tile.id.startsWith('sekol-p')) {
    const num = tile.id.replace('sekol-', '');
    const srcPath = path.resolve('public', 'tiles', 'sekol', `main-${num}.jpg`);
    if (!fs.existsSync(srcPath)) continue;
    const { pix, cleanup } = loadRgbPixmap(srcPath);
    const boxes = detectSekolSwatchBoxes(pix);
    if (boxes && boxes.length > 0) {
      const swatchEntries = [];
      for (const b of boxes) {
        const outName = boxes.length === 1 ? `${tile.id}.jpg` : `${tile.id}-${b.key}.jpg`;
        const { jpg } = cropPixmapToJpeg(pix, b.x0, b.y0, b.x1, b.y1, 720, 90);
        fs.writeFileSync(path.join(OUT_WEB_DIR, outName), jpg);
        fs.writeFileSync(path.join(OUT_AI_DIR, outName), jpg);
        swatchEntries.push({
          label: boxes.length === 1 ? 'Pattern' : `Design ${swatchEntries.length + 1}`,
          url: `/tiles/swatches/${outName}`,
        });
      }
      tile.swatchUrl = swatchEntries[0].url;
      tile.swatches = swatchEntries;
      tile.hasCleanSwatch = true;
      counts.sekol++;
    } else {
      counts.skipped++;
      console.log('  [SKIP sekol layout]', tile.id);
    }
    cleanup();
  }
}

const header = rawCat.split('\n')[0];
fs.writeFileSync(catPath, `${header}\nexport const PDF_TILES = ${JSON.stringify(tiles, null, 2)};\n`, 'utf-8');
console.log('\nClean swatch extraction summary:', counts, '| Kothari individual variants:', variantCount.total);
