// Crops the clean installed room scene (bottom half, below the dark divider bar)
// from all Kothari catalogue pages so catalogue cards show pure showroom photography
// with ZERO grey header or PDF text.
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as mupdf from 'mupdf';

const OUT_ROOM_DIR = path.resolve('public', 'tiles', 'rooms');
fs.mkdirSync(OUT_ROOM_DIR, { recursive: true });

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

function getPixel(pix, x, y) {
  const n = pix.getNumberOfComponents();
  const d = pix.getPixels();
  const i = y * pix.getStride() + x * n;
  return [d[i], d[i + 1], d[i + 2]];
}

function detectRoomStartY(pix) {
  const w = pix.getWidth();
  const h = pix.getHeight();
  // Kothari layouts have a solid medium-grey header (y: 0..~44%), a thin DARK grey horizontal
  // divider strip around y: 43%..46%, and the bright interior room photo below it.
  // Scan from y: 38% to 52% for the darkest uniform horizontal bar, then start 8px below it!
  let darkestY = -1;
  let darkestLum = 255;
  for (let y = Math.round(h * 0.39); y < Math.round(h * 0.50); y += 2) {
    let sum = 0;
    let maxDiff = 0;
    const base = getPixel(pix, Math.round(w * 0.2), y);
    const baseLum = (base[0] + base[1] + base[2]) / 3;
    let samples = 0;
    for (let x = Math.round(w * 0.08); x < Math.round(w * 0.92); x += 40) {
      const p = getPixel(pix, x, y);
      const lum = (p[0] + p[1] + p[2]) / 3;
      sum += lum;
      maxDiff = Math.max(maxDiff, Math.abs(lum - baseLum));
      samples++;
    }
    const avg = sum / samples;
    if (maxDiff < 18 && avg < darkestLum) {
      darkestLum = avg;
      darkestY = y;
    }
  }

  if (darkestY > 0 && darkestLum < 145) {
    // Advance past the entire dark divider bar
    let y = darkestY;
    while (y < Math.round(h * 0.52)) {
      const p = getPixel(pix, Math.round(w * 0.5), y);
      const lum = (p[0] + p[1] + p[2]) / 3;
      if (lum > darkestLum + 18) break;
      y += 2;
    }
    return y + Math.round(h * 0.018);
  }
  return Math.round(h * 0.455);
}

function cropToJpeg(srcPix, y0, maxDim = 920, quality = 90) {
  const sw = srcPix.getWidth();
  const sh = srcPix.getHeight();
  const cw = sw;
  const ch = sh - y0;
  const scale = Math.min(1, maxDim / Math.max(cw, ch));
  const dw = Math.round(cw * scale);
  const dh = Math.round(ch * scale);

  const n = srcPix.getNumberOfComponents();
  const srcStride = srcPix.getStride();
  const srcData = srcPix.getPixels();

  const dstPix = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, dw, dh], false);
  const dstStride = dstPix.getStride();
  const dstData = dstPix.getPixels();

  for (let y = 0; y < dh; y++) {
    const sy = y0 + Math.min(ch - 1, Math.floor((y / dh) * ch));
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(sw - 1, Math.floor((x / dw) * sw));
      const si = sy * srcStride + sx * n;
      const di = y * dstStride + x * 3;
      dstData[di] = srcData[si];
      dstData[di + 1] = srcData[si + 1];
      dstData[di + 2] = srcData[si + 2];
    }
  }

  const jpg = Buffer.from(dstPix.asJPEG(quality));
  dstPix.destroy();
  return jpg;
}

const catPath = path.resolve('src', 'data', 'generatedCatalogue.js');
const rawCat = fs.readFileSync(catPath, 'utf-8');
const tiles = JSON.parse(rawCat.slice(rawCat.indexOf('['), rawCat.lastIndexOf(']') + 1));

let kothariUpdated = 0;
let sekolUpdated = 0;

for (const tile of tiles) {
  if (tile.id.startsWith('kothari-p')) {
    const num = tile.id.replace('kothari-', '');
    const srcPath = path.resolve('public', 'tiles', 'kothari', `main-${num}.jpg`);
    if (!fs.existsSync(srcPath)) continue;
    const { pix, cleanup } = loadRgbPixmap(srcPath);
    const roomY = detectRoomStartY(pix);
    const jpg = cropToJpeg(pix, roomY, 920, 90);
    cleanup();
    const outName = `${tile.id}-room.jpg`;
    fs.writeFileSync(path.join(OUT_ROOM_DIR, outName), jpg);
    tile.imageUrl = `/tiles/rooms/${outName}`;
    kothariUpdated++;
  } else if (tile.id.startsWith('sekol-p') && tile.hasCleanSwatch && tile.swatchUrl) {
    // Use clean cropped tile panel on catalogue cards (strips white PDF header/footer icons)
    tile.imageUrl = tile.swatchUrl;
    sekolUpdated++;
  }
}

const header = rawCat.split('\n')[0];
fs.writeFileSync(catPath, `${header}\nexport const PDF_TILES = ${JSON.stringify(tiles, null, 2)};\n`, 'utf-8');
console.log(`Done! Clean room cards updated: ${kothariUpdated} Kothari | Clean panel cards updated: ${sekolUpdated} Sekol`);
