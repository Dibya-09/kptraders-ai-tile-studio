import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { UploadCloud, SplitSquareHorizontal, Camera, Image as ImageIcon, X } from 'lucide-react';

async function readApiJson(res, fallbackMsg) {
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    if (res.status === 404 || res.status === 405) {
      throw new Error(
        'AI Polish backend is not hosted on the live preview yet — Instant Range Try-On works right here with no limits, or run "node server.mjs" locally for AI Polish.'
      );
    }
    throw new Error(fallbackMsg);
  }
  if (!res.ok) throw new Error(data?.error || fallbackMsg);
  return data;
}

const DEFAULT_CORNERS = [
  { x: 0.0, y: 0.5 }, // top-left
  { x: 1.0, y: 0.5 }, // top-right
  { x: 1.0, y: 1.0 }, // bottom-right
  { x: 0.0, y: 1.0 }, // bottom-left
];

function createSampleWallCanvas(width = 960, height = 640) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  // Warm plastered Indian room wall with soft window daylight from top-left
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, '#f3eee4');
  grad.addColorStop(0.55, '#e6dfd3');
  grad.addColorStop(1, '#d1c7b8');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle wall shadow vignette
  const vig = ctx.createRadialGradient(width * 0.25, height * 0.2, 40, width * 0.5, height * 0.5, width * 0.78);
  vig.addColorStop(0, 'rgba(255,255,255,0.22)');
  vig.addColorStop(1, 'rgba(65,55,44,0.18)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, width, height);

  // Subtle ceiling beam shadow
  const ceilGrad = ctx.createLinearGradient(0, 0, 0, 48);
  ceilGrad.addColorStop(0, 'rgba(40,34,28,0.18)');
  ceilGrad.addColorStop(1, 'rgba(40,34,28,0)');
  ctx.fillStyle = ceilGrad;
  ctx.fillRect(0, 0, width, 48);

  // Subtle floor skirting band at bottom
  ctx.fillStyle = '#b9ad9b';
  ctx.fillRect(0, height - 18, width, 18);

  // Subtle switchboard box on the right-middle for realism
  const sx = Math.round(width * 0.76);
  const sy = Math.round(height * 0.58);
  ctx.fillStyle = '#d4cdc2';
  ctx.fillRect(sx - 2, sy + 2, 74, 48);
  ctx.fillStyle = '#faf8f4';
  ctx.strokeStyle = '#c4bbb0';
  ctx.lineWidth = 2;
  ctx.fillRect(sx, sy, 70, 44);
  ctx.strokeRect(sx, sy, 70, 44);
  ctx.fillStyle = '#e8e2d8';
  for (let i = 0; i < 3; i++) {
    ctx.fillRect(sx + 10 + i * 18, sy + 12, 12, 20);
  }

  return canvas;
}

// Converts the wall photo to a smooth grayscale shadow map so real daylight & room shadows
// transfer cleanly onto tiles WITHOUT bleeding colored objects (like a green switchboard).
function createGrayscaleShadowCanvas(wallCanvas, maxDim = 240) {
  const scale = Math.min(1, maxDim / Math.max(wallCanvas.width, wallCanvas.height));
  const w = Math.max(16, Math.round(wallCanvas.width * scale));
  const h = Math.max(16, Math.round(wallCanvas.height * scale));

  const small = document.createElement('canvas');
  small.width = w;
  small.height = h;
  const sCtx = small.getContext('2d');
  sCtx.filter = 'blur(8px)';
  sCtx.drawImage(wallCanvas, 0, 0, w, h);
  sCtx.filter = 'none';

  const imgData = sCtx.getImageData(0, 0, w, h);
  const d = imgData.data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) {
    sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  }
  const avgLum = Math.max(40, sum / (w * h));

  // Normalize around 250 with a soft shadow floor (0.80) so white porcelain tiles stay
  // crisp and showroom-bright instead of picking up muddy grey blotches from raw plaster.
  for (let i = 0; i < d.length; i += 4) {
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const ratio = Math.max(0.80, Math.min(1.06, lum / avgLum));
    const val = Math.max(0, Math.min(255, Math.round(ratio * 250)));
    d[i] = val;
    d[i + 1] = val;
    d[i + 2] = val;
    d[i + 3] = 255;
  }
  sCtx.putImageData(imgData, 0, 0);

  // Estimate dominant light direction (normalized 0..1) from weighted bright pixels
  let wx = 0;
  let wy = 0;
  let wSum = 0;
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const lum = d[(y * w + x) * 4];
      const weight = Math.pow(lum / 255, 3);
      wx += (x / w) * weight;
      wy += (y / h) * weight;
      wSum += weight;
    }
  }
  small._lightDir =
    wSum > 0
      ? { x: Math.max(0.05, Math.min(0.95, wx / wSum)), y: Math.max(0.05, Math.min(0.95, wy / wSum)) }
      : { x: 0.25, y: 0.2 };

  return small;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load image: ${src}`));
    img.src = src;
  });
}

// Preserves 100% of the exact selected tile pattern/colors/stripes from baseCanvas,
// transferring ONLY soft AI lighting shifts and bright glossy specular reflections
// strictly inside the white mask region.
function buildPixelLockedRelightUrl(baseCanvas, aiImg, maskCanvas, strengthPct = 65) {
  const w = baseCanvas.width;
  const h = baseCanvas.height;
  const strength = Math.max(0, Math.min(1, strengthPct / 100));

  const aiCanvas = document.createElement('canvas');
  aiCanvas.width = w;
  aiCanvas.height = h;
  const aiCtx = aiCanvas.getContext('2d');
  // Cover-fit AI image in case Space returned a slightly different aspect ratio
  const srcRatio = aiImg.width / Math.max(1, aiImg.height);
  const dstRatio = w / Math.max(1, h);
  let sx = 0;
  let sy = 0;
  let sw = aiImg.width;
  let sh = aiImg.height;
  if (srcRatio > dstRatio) {
    sw = aiImg.height * dstRatio;
    sx = (aiImg.width - sw) / 2;
  } else {
    sh = aiImg.width / dstRatio;
    sy = (aiImg.height - sh) / 2;
  }
  aiCtx.drawImage(aiImg, sx, sy, sw, sh, 0, 0, w, h);

  // Build smoothed luminance canvas for natural soft room lighting (no texture bleeding!)
  const blurCanvas = document.createElement('canvas');
  blurCanvas.width = w;
  blurCanvas.height = h;
  const bCtx = blurCanvas.getContext('2d');
  bCtx.filter = 'blur(12px)';
  bCtx.drawImage(aiCanvas, 0, 0, w, h);
  bCtx.filter = 'none';

  const baseBlurCanvas = document.createElement('canvas');
  baseBlurCanvas.width = w;
  baseBlurCanvas.height = h;
  const bbCtx = baseBlurCanvas.getContext('2d');
  bbCtx.filter = 'blur(12px)';
  bbCtx.drawImage(baseCanvas, 0, 0, w, h);
  bbCtx.filter = 'none';

  const baseCtx = baseCanvas.getContext('2d');
  const baseImg = baseCtx.getImageData(0, 0, w, h);
  const aiRaw = aiCtx.getImageData(0, 0, w, h).data;
  const aiBlur = bCtx.getImageData(0, 0, w, h).data;
  const baseBlur = bbCtx.getImageData(0, 0, w, h).data;
  const maskRaw = maskCanvas.getContext('2d').getImageData(0, 0, w, h).data;
  const out = baseImg.data;

  // Normalize global brightness shift inside the mask so dark AI drift never kills white stripes
  let sumBase = 0;
  let sumAi = 0;
  let count = 0;
  for (let i = 0; i < maskRaw.length; i += 16) {
    if (maskRaw[i] > 128) {
      sumBase += 0.299 * baseBlur[i] + 0.587 * baseBlur[i + 1] + 0.114 * baseBlur[i + 2];
      sumAi += 0.299 * aiBlur[i] + 0.587 * aiBlur[i + 1] + 0.114 * aiBlur[i + 2];
      count++;
    }
  }
  const normGain = count > 0 && sumAi > 10 ? sumBase / sumAi : 1;

  for (let i = 0; i < out.length; i += 4) {
    if (maskRaw[i] < 128) continue;

    // 1. Soft normalized room shading delta (clamped tightly so colors stay accurate)
    const bLum = Math.max(12, 0.299 * baseBlur[i] + 0.587 * baseBlur[i + 1] + 0.114 * baseBlur[i + 2]);
    const aLum = Math.max(12, (0.299 * aiBlur[i] + 0.587 * aiBlur[i + 1] + 0.114 * aiBlur[i + 2]) * normGain);
    const shadeRatio = Math.max(0.82, Math.min(1.18, aLum / bLum));
    const shadeFactor = 1 + (shadeRatio - 1) * strength * 0.8;

    // 2. Crisp specular glossy highlights ONLY where AI added bright reflections (e.g. window glare)
    const pBaseLum = 0.299 * out[i] + 0.587 * out[i + 1] + 0.114 * out[i + 2];
    const pAiLum = 0.299 * aiRaw[i] + 0.587 * aiRaw[i + 1] + 0.114 * aiRaw[i + 2];
    const specRaw = Math.max(0, pAiLum - pBaseLum - 32) / 223;
    const specAdd = specRaw * strength * 95;

    out[i] = Math.max(0, Math.min(255, Math.round(out[i] * shadeFactor + specAdd)));
    out[i + 1] = Math.max(0, Math.min(255, Math.round(out[i + 1] * shadeFactor + specAdd)));
    out[i + 2] = Math.max(0, Math.min(255, Math.round(out[i + 2] * shadeFactor + specAdd)));
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  outCanvas.getContext('2d').putImageData(baseImg, 0, 0);
  return outCanvas.toDataURL('image/png');
}

function drawTexturedTriangle(ctx, img, x0, y0, x1, y1, x2, y2, u0, v0, u1, v1, u2, v2) {
  // Slightly expand the clip triangle outward from its centroid (~0.8px) to eliminate
  // sub-pixel anti-aliasing hairline seams between adjacent mesh triangles.
  const cx = (x0 + x1 + x2) / 3;
  const cy = (y0 + y1 + y2) / 3;
  const expand = (x, y) => {
    const dx = x - cx;
    const dy = y - cy;
    const len = Math.hypot(dx, dy) || 1;
    return [x + (dx / len) * 0.85, y + (dy / len) * 0.85];
  };
  const [ex0, ey0] = expand(x0, y0);
  const [ex1, ey1] = expand(x1, y1);
  const [ex2, ey2] = expand(x2, y2);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(ex0, ey0);
  ctx.lineTo(ex1, ey1);
  ctx.lineTo(ex2, ey2);
  ctx.closePath();
  ctx.clip();

  const denom = u0 * (v1 - v2) + u1 * (v2 - v0) + u2 * (v0 - v1);
  if (Math.abs(denom) < 1e-6) {
    ctx.restore();
    return;
  }

  const m11 = (x0 * (v1 - v2) + x1 * (v2 - v0) + x2 * (v0 - v1)) / denom;
  const m12 = (y0 * (v1 - v2) + y1 * (v2 - v0) + y2 * (v0 - v1)) / denom;
  const m21 = (x0 * (u2 - u1) + x1 * (u0 - u2) + x2 * (u1 - u0)) / denom;
  const m22 = (y0 * (u2 - u1) + y1 * (u0 - u2) + y2 * (u1 - u0)) / denom;
  const dx = (x0 * (u1 * v2 - u2 * v1) + x1 * (u2 * v0 - u0 * v2) + x2 * (u0 * v1 - u1 * v0)) / denom;
  const dy = (y0 * (u1 * v2 - u2 * v1) + y1 * (u2 * v0 - u0 * v2) + y2 * (u0 * v1 - u1 * v0)) / denom;

  ctx.transform(m11, m12, m21, m22, dx, dy);
  ctx.drawImage(img, 0, 0);
  ctx.restore();
}

// Deterministic per-tile hash in [-1, 1] so subtle kiln shade variation never flickers
function tileHash(r, c) {
  const s = Math.sin(r * 127.1 + c * 311.7) * 43758.5453123;
  return (s - Math.floor(s)) * 2 - 1;
}

// Draws a single ceramic tile with optional micro-variation + recessed 3D edge bevel
function drawRealisticTileCell(ctx, img, x, y, w, h, r, c, groutPx, realistic) {
  ctx.drawImage(img, x, y, w, h);
  if (!realistic) return;

  // Subtle natural kiln/lighting micro-variation per tile (±2.8% tint, no flicker)
  const v = tileHash(r, c);
  if (Math.abs(v) > 0.12) {
    ctx.fillStyle =
      v > 0
        ? `rgba(255, 252, 245, ${(v * 0.032).toFixed(4)})`
        : `rgba(24, 19, 14, ${(Math.abs(v) * 0.034).toFixed(4)})`;
    ctx.fillRect(x, y, w, h);
  }

  // Subtle 3D rectified edge bevel catchlight + recessed grout inner shadow
  if (groutPx >= 1 && w > 12 && h > 12) {
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(x, y, w, 1.3);
    ctx.fillRect(x, y, 1.3, h);
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    ctx.fillRect(x, y + h - 1.4, w, 1.4);
    ctx.fillRect(x + w - 1.4, y, 1.4, h);
  }
}

function buildTilePatternCanvas(tileImg, cols, rows, aspectRatio, groutPx, groutColor, addBorder, width = 960, height = 640, realistic = true) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = groutColor;
  ctx.fillRect(0, 0, width, height);

  const cellW = width / Math.max(1, cols);
  const cellH = cellW / aspectRatio;
  const effectiveRows = Math.max(rows, Math.ceil(height / cellH));

  for (let r = 0; r < effectiveRows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * cellW + groutPx / 2;
      const y = height - (r + 1) * cellH + groutPx / 2;
      const w = Math.max(1, cellW - groutPx);
      const h = Math.max(1, cellH - groutPx);
      drawRealisticTileCell(ctx, tileImg, x, y, w, h, r, c, groutPx, realistic);
    }
  }

  if (addBorder) {
    // Subtle ceramic dado border strip along top edge
    const borderH = Math.max(7, Math.round(height * 0.022));
    const grad = ctx.createLinearGradient(0, 0, 0, borderH);
    grad.addColorStop(0, '#44352a');
    grad.addColorStop(0.5, '#b68e66');
    grad.addColorStop(1, '#3a2d24');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, borderH);
  }

  return canvas;
}

// Auto-maps ALL swatches of a set into top-to-bottom wall bands (supports 1..6 tiles)
function pickDefaultSetBands(tile) {
  const list = tile?.swatches || [];
  if (list.length === 0) {
    const u = tile?.swatchUrl || tile?.imageUrl || '';
    return [{ id: 'b0', label: 'Base', url: u, pct: 100 }];
  }
  if (list.length === 1) {
    return [{ id: 'b0', label: list[0].label || 'Base', url: list[0].url, pct: 100 }];
  }

  // Sort intuitively top -> bottom: Light first, then Highlighters/Posters, then Dark, then Floor
  const rankSwatch = (label = '') => {
    if (/\b(light|lt)\b/i.test(label)) return 0;
    if (/\b(hl|hl1|hl2|hl1-a|hl1-b|hl2-a|hl2-b|highlighter|poster|teapot|coffee|kalash|bells|bird|dolphin|fish|floral)\b/i.test(label)) return 1;
    if (/\b(dark|dk)\b/i.test(label)) return 2;
    if (/\bfloor\b/i.test(label)) return 3;
    return 1.5;
  };

  const ordered = list.slice(0, 6).map((s, idx) => ({ ...s, origIdx: idx }));
  ordered.sort((a, b) => rankSwatch(a.label) - rankSwatch(b.label) || a.origIdx - b.origIdx);

  // Choose balanced default percentages summing to 100%
  const n = ordered.length;
  let pcts;
  if (n === 2) {
    pcts = [55, 45];
  } else if (n === 3) {
    pcts = [42, 20, 38];
  } else if (n === 4) {
    const hasFloor = ordered.some((s) => /\bfloor\b/i.test(s.label));
    pcts = hasFloor ? [32, 18, 28, 22] : [30, 20, 20, 30];
  } else if (n === 5) {
    pcts = [22, 18, 18, 20, 22];
  } else {
    const each = Math.floor(100 / n);
    pcts = ordered.map((_, i) => (i === 0 ? 100 - each * (n - 1) : each));
  }

  return ordered.map((sw, idx) => ({
    id: `band-${idx}`,
    label: sw.label || `Tile ${idx + 1}`,
    url: sw.url,
    pct: pcts[idx],
  }));
}

// Renders N stacked tile bands (Top -> Bottom) sharing one continuous grout grid
// so 2, 3, 4, 5, or 6 tiles in a set all align cleanly like a real showroom wall.
function buildFullSetPatternCanvas(bandItems, cols, aspectRatio, groutPx, groutColor, addBorder, width = 960, height = 640, realistic = true) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = groutColor;
  ctx.fillRect(0, 0, width, height);

  const valid = (bandItems || []).filter((b) => b.img && b.pct > 0);
  if (valid.length === 0) return canvas;

  const cellW = width / Math.max(1, cols);
  const cellH = cellW / aspectRatio;
  const effectiveRows = Math.ceil(height / cellH) + 1;

  // Build cumulative Y cut lines from TOP (0) -> BOTTOM (height)
  const totalPct = valid.reduce((sum, b) => sum + b.pct, 0) || 100;
  let acc = 0;
  const cuts = valid.map((b) => {
    acc += (b.pct / totalPct) * height;
    return { endY: acc, img: b.img };
  });

  for (let r = 0; r < effectiveRows; r++) {
    const rowTop = height - (r + 1) * cellH;
    const rowCenter = rowTop + cellH / 2;
    const hit = cuts.find((c) => rowCenter <= c.endY) || cuts[cuts.length - 1];
    if (!hit?.img) continue;

    for (let c = 0; c < cols; c++) {
      const x = c * cellW + groutPx / 2;
      const y = rowTop + groutPx / 2;
      const w = Math.max(1, cellW - groutPx);
      const h = Math.max(1, cellH - groutPx);
      drawRealisticTileCell(ctx, hit.img, x, y, w, h, r, c, groutPx, realistic);
    }
  }

  if (addBorder) {
    const borderH = Math.max(7, Math.round(height * 0.022));
    const grad = ctx.createLinearGradient(0, 0, 0, borderH);
    grad.addColorStop(0, '#44352a');
    grad.addColorStop(0.5, '#b68e66');
    grad.addColorStop(1, '#3a2d24');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, borderH);
  }

  return canvas;
}

export default function RangeTileStudio({
  tiles,
  selectedTileId,
  onSelectTileId,
  selectedVariantUrl: controlledVariantUrl,
  onSelectVariantUrl,
  fullSetNonce = 0,
}) {
  const cleanTiles = tiles.filter((t) => t.hasCleanSwatch);
  const activeTile =
    tiles.find((t) => t.id === selectedTileId) || cleanTiles[0] || tiles[0];

  const [internalVariantUrl, setInternalVariantUrl] = useState('');
  const selectedVariantUrl =
    controlledVariantUrl !== undefined ? controlledVariantUrl : internalVariantUrl;
  const setSelectedVariantUrl = onSelectVariantUrl || setInternalVariantUrl;
  const [showAllTiles, setShowAllTiles] = useState(false);
  const [wallSourceName, setWallSourceName] = useState('sample-wall');
  const [wallSize, setWallSize] = useState({ width: 960, height: 640 });

  // Full Set Wall Mode (dynamic 1..6 stacked bands — supports 3-, 4-, 5- & 6-tile sets!)
  const [wallStyle, setWallStyle] = useState('single'); // 'single' | 'fullset'
  const [customBandsByTile, setCustomBandsByTile] = useState({});
  const bandImgsByUrlRef = useRef({});
  const tileKey = activeTile?.id || 'default';
  const tileSwatches = activeTile?.swatches || [];
  const normalizedBands = useMemo(() => {
    const raw = customBandsByTile[tileKey] || pickDefaultSetBands(activeTile);
    if (raw.length <= 1) return raw.map((b) => ({ ...b, pct: 100 }));
    const topPct = Math.max(0, 100 - raw.slice(1).reduce((s, b) => s + b.pct, 0));
    return raw.map((b, idx) => (idx === 0 ? { ...b, pct: topPct } : b));
  }, [customBandsByTile, tileKey, activeTile]);
  const bandUrlsSignature = normalizedBands.map((b) => b.url).join('|');

  function updateBands(updater) {
    setCustomBandsByTile((prev) => {
      const cur = prev[tileKey] || pickDefaultSetBands(activeTile);
      return { ...prev, [tileKey]: updater(cur) };
    });
  }

  function resetBandsForTile() {
    setCustomBandsByTile((prev) => {
      const next = { ...prev };
      delete next[tileKey];
      return next;
    });
  }

  function setBandPct(idx, rawVal) {
    updateBands((cur) => {
      const othersSum = cur.slice(1).reduce((s, b, i) => (i + 1 === idx ? s : s + b.pct), 0);
      const clamped = Math.max(5, Math.min(Math.max(5, 95 - othersSum), rawVal));
      return cur.map((b, i) => (i === idx ? { ...b, pct: clamped } : b));
    });
  }

  // Selection mode: 'range' | 'perspective' | 'cutout'
  const [mode, setMode] = useState('range');
  const [heightPct, setHeightPct] = useState(50);
  const [leftPct, setLeftPct] = useState(0);
  const [rightPct, setRightPct] = useState(100);
  const [corners, setCorners] = useState(DEFAULT_CORNERS);

  // Switch automatically into Full Set mode when launched via modal's "Try Full Set on Wall"
  const lastNonceRef = useRef(0);
  useEffect(() => {
    if (fullSetNonce > 0 && fullSetNonce !== lastNonceRef.current) {
      lastNonceRef.current = fullSetNonce;
      setWallStyle('fullset');
      setHeightPct(100);
      setLeftPct(0);
      setRightPct(100);
      setCustomBandsByTile((prev) => {
        const next = { ...prev };
        delete next[tileKey];
        return next;
      });
    }
  }, [fullSetNonce, tileKey]);

  // "Keep Original" fixture cutout rectangles (normalized 0..1)
  const [cutouts, setCutouts] = useState([]);
  const [draftCutout, setDraftCutout] = useState(null);

  // Realistic rectified defaults
  const [tilesAcross, setTilesAcross] = useState(6);
  const [tileRatio, setTileRatio] = useState(1); // 1 = 1:1, 1.5 = 3:2, 2 = 2:1
  const [groutPx, setGroutPx] = useState(2);
  const [groutColor, setGroutColor] = useState('#d5cec2');
  const [lightingBlend, setLightingBlend] = useState(28);
  const [tileBrightness, setTileBrightness] = useState(106);
  const [glossSheen, setGlossSheen] = useState(true);
  const [realisticDetail, setRealisticDetail] = useState(true);
  const [dadoBorder, setDadoBorder] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const [compareMode, setCompareMode] = useState(false);
  const [splitPct, setSplitPct] = useState(50);
  const [dragOverUpload, setDragOverUpload] = useState(false);
  const [showUploadPicker, setShowUploadPicker] = useState(false);
  const [touchEditMode, setTouchEditMode] = useState(false);
  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);

  // Interactive drag state
  const [draggingHandle, setDraggingHandle] = useState(null);

  // Hybrid AI polish state
  const [aiPolishing, setAiPolishing] = useState(false);
  const [aiPolishedUrl, setAiPolishedUrl] = useState('');
  const [aiLockedUrl, setAiLockedUrl] = useState('');
  const [aiViewMode, setAiViewMode] = useState('locked'); // 'locked' | 'raw'
  const [relightStrength, setRelightStrength] = useState(65);
  const [aiPolishError, setAiPolishError] = useState('');
  const polishCacheRef = useRef({ baseCanvas: null, maskCanvas: null, aiImg: null });

  const previewCanvasRef = useRef(null);
  const wallImgRef = useRef(null);
  const shadowMapRef = useRef(null);
  const tileImgRef = useRef(null);
  const overlayRef = useRef(null);
  const tilePatternCacheRef = useRef({ key: '', canvas: null });
  const tileLayerRef = useRef(null);
  const dragRafRef = useRef(null);
  const pendingDragPtRef = useRef(null);
  const [renderVersion, setRenderVersion] = useState(0);

  // Active swatch URL (supports variant pills for Kothari Highlighter/Light/Dark/Floor)
  const effectiveSwatchUrl =
    selectedVariantUrl &&
    activeTile?.swatches?.some((s) => s.url === selectedVariantUrl)
      ? selectedVariantUrl
      : activeTile?.swatchUrl || activeTile?.imageUrl;

  // Load selected tile image
  useEffect(() => {
    let cancelled = false;
    if (!effectiveSwatchUrl) return undefined;
    loadImage(effectiveSwatchUrl)
      .then((img) => {
        if (!cancelled) {
          tileImgRef.current = img;
          setRenderVersion((v) => v + 1);
        }
      })
      .catch(() => {
        if (!cancelled) {
          tileImgRef.current = null;
          setRenderVersion((v) => v + 1);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveSwatchUrl]);

  // Load all active band images when in Full Set Wall Mode (supports up to 6 unique swatches)
  useEffect(() => {
    if (wallStyle !== 'fullset') return undefined;
    let cancelled = false;
    const uniqueUrls = [...new Set(bandUrlsSignature.split('|').filter(Boolean))];
    const missing = uniqueUrls.filter((u) => !(u in bandImgsByUrlRef.current));
    if (missing.length === 0) return undefined;
    Promise.all(
      missing.map((url) =>
        loadImage(url)
          .then((img) => [url, img])
          .catch(() => [url, null])
      )
    ).then((entries) => {
      if (cancelled) return;
      entries.forEach(([url, img]) => {
        bandImgsByUrlRef.current[url] = img;
      });
      setRenderVersion((v) => v + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [wallStyle, bandUrlsSignature]);

  // Helper to get active polygon (4 points normalized 0..1)
  const getActivePolygon = useCallback(() => {
    if (mode === 'perspective') return corners;
    const yTop = Math.max(0, Math.min(0.95, 1 - heightPct / 100));
    const xL = Math.max(0, Math.min(0.95, leftPct / 100));
    const xR = Math.max(xL + 0.05, Math.min(1, rightPct / 100));
    return [
      { x: xL, y: yTop },
      { x: xR, y: yTop },
      { x: xR, y: 1.0 },
      { x: xL, y: 1.0 },
    ];
  }, [mode, corners, heightPct, leftPct, rightPct]);

  // Render composited preview on canvas
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    if (!wallImgRef.current) {
      const sample = createSampleWallCanvas(wallSize.width, wallSize.height);
      wallImgRef.current = sample;
      shadowMapRef.current = createGrayscaleShadowCanvas(sample);
    } else if (!shadowMapRef.current) {
      shadowMapRef.current = createGrayscaleShadowCanvas(wallImgRef.current);
    }
    const wallSrc = wallImgRef.current;
    const shadowSrc = shadowMapRef.current;

    const { width, height } = wallSize;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');

    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(wallSrc, 0, 0, width, height);

    const activeBandItems = normalizedBands.map((b) => ({
      img: bandImgsByUrlRef.current[b.url] || null,
      pct: b.pct,
    }));
    const hasFullSetImg =
      wallStyle === 'fullset' && activeBandItems.some((item) => Boolean(item.img));
    if (showOriginal || (wallStyle === 'fullset' ? !hasFullSetImg : !tileImgRef.current)) return;

    // Optional Before/After interactive wipe: keep left side as raw wall photo
    if (compareMode) {
      const splitX = Math.max(0, Math.min(width, (splitPct / 100) * width));
      ctx.save();
      ctx.beginPath();
      ctx.rect(splitX, 0, width - splitX, height);
      ctx.clip();
    }

    const poly = getActivePolygon();
    const px = poly.map((p) => ({ x: p.x * width, y: p.y * height }));

    // Cache tiled texture canvas so dragging 4 corners / range / split never rebuilds all tiles
    const targetW = Math.max(256, Math.round(width));
    const targetH = Math.max(256, Math.round(height));
    const patternKey =
      wallStyle === 'fullset'
        ? `fullset|${renderVersion}|${normalizedBands.map((b) => `${b.url}:${b.pct}`).join('|')}|${tilesAcross}|${tileRatio}|${groutPx}|${groutColor}|${dadoBorder}|${targetW}x${targetH}|${realisticDetail}`
        : `single|${renderVersion}|${effectiveSwatchUrl}|${tilesAcross}|${tileRatio}|${groutPx}|${groutColor}|${dadoBorder}|${targetW}x${targetH}|${realisticDetail}`;

    let tileCanvas;
    if (tilePatternCacheRef.current.key === patternKey && tilePatternCacheRef.current.canvas) {
      tileCanvas = tilePatternCacheRef.current.canvas;
    } else {
      tileCanvas =
        wallStyle === 'fullset'
          ? buildFullSetPatternCanvas(
              activeBandItems,
              tilesAcross,
              tileRatio,
              groutPx,
              groutColor,
              dadoBorder,
              targetW,
              targetH,
              realisticDetail
            )
          : buildTilePatternCanvas(
              tileImgRef.current,
              tilesAcross,
              4,
              tileRatio,
              groutPx,
              groutColor,
              dadoBorder,
              targetW,
              targetH,
              realisticDetail
            );
      tilePatternCacheRef.current = { key: patternKey, canvas: tileCanvas };
    }

    if (!tileLayerRef.current) {
      tileLayerRef.current = document.createElement('canvas');
    }
    const tileLayer = tileLayerRef.current;
    if (tileLayer.width !== width || tileLayer.height !== height) {
      tileLayer.width = width;
      tileLayer.height = height;
    }
    const tCtx = tileLayer.getContext('2d');
    tCtx.clearRect(0, 0, width, height);

    const isAxisAlignedRect =
      Math.abs(px[0].y - px[1].y) < 1 &&
      Math.abs(px[2].y - px[3].y) < 1 &&
      Math.abs(px[0].x - px[3].x) < 1 &&
      Math.abs(px[1].x - px[2].x) < 1;

    if (mode !== 'perspective' || isAxisAlignedRect) {
      const minX = Math.min(px[0].x, px[3].x);
      const maxX = Math.max(px[1].x, px[2].x);
      const minY = Math.min(px[0].y, px[1].y);
      const maxY = Math.max(px[2].y, px[3].y);
      const regionW = Math.max(10, maxX - minX);
      const regionH = Math.max(10, maxY - minY);
      tCtx.save();
      tCtx.beginPath();
      tCtx.rect(minX, minY, regionW, regionH);
      tCtx.clip();
      tCtx.drawImage(tileCanvas, minX, minY, regionW, regionH);
      tCtx.restore();
    } else {
      const segs = draggingHandle ? 5 : 10;
      const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      for (let j = 0; j < segs; j++) {
        const v0 = j / segs;
        const v1 = (j + 1) / segs;
        const L0 = lerp(px[0], px[3], v0);
        const R0 = lerp(px[1], px[2], v0);
        const L1 = lerp(px[0], px[3], v1);
        const R1 = lerp(px[1], px[2], v1);
        for (let i = 0; i < segs; i++) {
          const u0 = i / segs;
          const u1 = (i + 1) / segs;
          const p00 = lerp(L0, R0, u0);
          const p10 = lerp(L0, R0, u1);
          const p11 = lerp(L1, R1, u1);
          const p01 = lerp(L1, R1, u0);
          const sx0 = u0 * tileCanvas.width;
          const sx1 = u1 * tileCanvas.width;
          const sy0 = v0 * tileCanvas.height;
          const sy1 = v1 * tileCanvas.height;
          drawTexturedTriangle(tCtx, tileCanvas, p00.x, p00.y, p10.x, p10.y, p11.x, p11.y, sx0, sy0, sx1, sy0, sx1, sy1);
          drawTexturedTriangle(tCtx, tileCanvas, p00.x, p00.y, p11.x, p11.y, p01.x, p01.y, sx0, sy0, sx1, sy1, sx0, sy1);
        }
      }
    }

    // Clip main canvas to selected wall polygon and draw tiles
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(px[0].x, px[0].y);
    ctx.lineTo(px[1].x, px[1].y);
    ctx.lineTo(px[2].x, px[2].y);
    ctx.lineTo(px[3].x, px[3].y);
    ctx.closePath();
    ctx.clip();

    // Showroom clarity boost strictly on tiled layer (keeps whites crisp & dark veins rich)
    const brightFactor = (tileBrightness / 100).toFixed(2);
    ctx.filter =
      realisticDetail && !draggingHandle
        ? `brightness(${brightFactor}) contrast(1.08) saturate(1.08)`
        : `brightness(${brightFactor})`;
    ctx.drawImage(tileLayer, 0, 0);
    ctx.filter = 'none';

    // Smooth grayscale shadow blend (preserves room shadows WITHOUT color bleed from switchboards!)
    if (lightingBlend > 0 && shadowSrc) {
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = lightingBlend / 100;
      ctx.drawImage(shadowSrc, 0, 0, width, height);
      ctx.restore();
    }

    // Auto-directional ceramic gloss sheen matched to the uploaded room's brightest side
    if (glossSheen) {
      const ld = shadowSrc?._lightDir || { x: 0.25, y: 0.2 };
      const sx = ld.x * width;
      const sy = ld.y * height;
      const ex = (1 - ld.x) * width;
      const ey = (1 - ld.y) * height;
      const sheen = ctx.createLinearGradient(sx, sy, ex, ey);
      sheen.addColorStop(0, 'rgba(255,255,255,0.16)');
      sheen.addColorStop(0.28, 'rgba(255,255,255,0.04)');
      sheen.addColorStop(0.46, 'rgba(255,255,255,0.14)');
      sheen.addColorStop(0.62, 'rgba(255,255,255,0.0)');
      sheen.addColorStop(1, 'rgba(0,0,0,0.08)');
      ctx.fillStyle = sheen;
      ctx.fillRect(0, 0, width, height);

      // Soft radial window-light hotspot centered toward dominant light source
      const rad = ctx.createRadialGradient(sx, sy, 10, sx, sy, Math.max(width, height) * 0.62);
      rad.addColorStop(0, 'rgba(255,255,255,0.11)');
      rad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = rad;
      ctx.fillRect(0, 0, width, height);
    }

    // Soft ambient contact occlusion at bottom (floor junction) & top rim catchlight
    if (realisticDetail) {
      const minY = Math.min(px[0].y, px[1].y);
      const maxY = Math.max(px[2].y, px[3].y);
      const floorAo = ctx.createLinearGradient(0, maxY - 22, 0, maxY);
      floorAo.addColorStop(0, 'rgba(20,16,12,0)');
      floorAo.addColorStop(1, 'rgba(20,16,12,0.13)');
      ctx.fillStyle = floorAo;
      ctx.fillRect(0, maxY - 22, width, 22);

      const topAo = ctx.createLinearGradient(0, minY, 0, minY + 12);
      topAo.addColorStop(0, 'rgba(24,18,12,0.10)');
      topAo.addColorStop(1, 'rgba(24,18,12,0)');
      ctx.fillStyle = topAo;
      ctx.fillRect(0, minY, width, 12);
    }

    // Subtle crisp ceramic rim highlight & wall edge line
    ctx.strokeStyle = 'rgba(255,255,255,0.34)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(px[0].x, px[0].y + 1.5);
    ctx.lineTo(px[1].x, px[1].y + 1.5);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(28,20,14,0.28)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(px[0].x, px[0].y + 0.5);
    ctx.lineTo(px[1].x, px[1].y + 0.5);
    ctx.stroke();

    ctx.restore();

    // Stamp "Keep Original" fixture cutouts cleanly ON TOP with soft ambient drop shadow
    // (looks genuinely mounted over the tile rather than a flat pasted rectangle)
    for (const c of cutouts) {
      const x = Math.round(c.x * width);
      const y = Math.round(c.y * height);
      const cw = Math.round(c.w * width);
      const ch = Math.round(c.h * height);
      if (cw < 4 || ch < 4) continue;
      ctx.save();
      if (realisticDetail) {
        ctx.shadowColor = 'rgba(18,14,10,0.42)';
        ctx.shadowBlur = 10;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 3;
        ctx.fillStyle = 'rgba(255,255,255,0.01)';
        ctx.fillRect(x + 1, y + 1, cw - 2, ch - 2);
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
      }
      // Subtle rounded mask so corners blend naturally around switches/taps
      const rad = realisticDetail ? Math.min(4, Math.min(cw, ch) * 0.08) : 0;
      ctx.beginPath();
      if (rad > 0 && ctx.roundRect) {
        ctx.roundRect(x, y, cw, ch, rad);
      } else {
        ctx.rect(x, y, cw, ch);
      }
      ctx.clip();
      ctx.drawImage(wallSrc, x, y, cw, ch, x, y, cw, ch);
      ctx.restore();
    }

    if (compareMode) {
      ctx.restore();
    }
  }, [
    renderVersion,
    wallSize,
    mode,
    heightPct,
    leftPct,
    rightPct,
    corners,
    cutouts,
    tilesAcross,
    tileRatio,
    groutPx,
    groutColor,
    lightingBlend,
    tileBrightness,
    glossSheen,
    realisticDetail,
    dadoBorder,
    showOriginal,
    compareMode,
    splitPct,
    getActivePolygon,
    wallStyle,
    normalizedBands,
    effectiveSwatchUrl,
    draggingHandle,
  ]);

  function getNormalizedPoint(e) {
    const rect = overlayRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0.5, y: 0.5 };
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  }

  function handleOverlayPointerDown(e) {
    if (showOriginal) return;
    // Allow smooth page scrolling on touch screens unless user toggles "Adjust Wall" on
    if (e.pointerType === 'touch' && !touchEditMode) return;
    const pt = getNormalizedPoint(e);
    if (compareMode) {
      setSplitPct(Math.max(4, Math.min(96, Math.round(pt.x * 100))));
      setDraggingHandle('split');
      e.currentTarget.setPointerCapture?.(e.pointerId);
      return;
    }
    if (mode === 'cutout') {
      setDraftCutout({ startX: pt.x, startY: pt.y, x: pt.x, y: pt.y, w: 0, h: 0 });
      setDraggingHandle('cutout');
    } else if (mode === 'range') {
      const yTop = 1 - heightPct / 100;
      if (Math.abs(pt.x - leftPct / 100) < 0.04 && pt.y >= yTop - 0.05) {
        setDraggingHandle('left');
      } else if (Math.abs(pt.x - rightPct / 100) < 0.04 && pt.y >= yTop - 0.05) {
        setDraggingHandle('right');
      } else {
        setHeightPct(Math.max(10, Math.min(100, Math.round((1 - pt.y) * 100))));
        setDraggingHandle('height');
      }
    } else {
      let bestIdx = 0;
      let bestDist = Infinity;
      corners.forEach((c, idx) => {
        const d = Math.hypot(c.x - pt.x, c.y - pt.y);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = idx;
        }
      });
      setDraggingHandle(`corner-${bestIdx}`);
      setCorners((prev) => prev.map((c, i) => (i === bestIdx ? pt : c)));
    }
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }

  function handleOverlayPointerMove(e) {
    if (!draggingHandle) return;
    pendingDragPtRef.current = getNormalizedPoint(e);
    if (dragRafRef.current) return;
    dragRafRef.current = window.requestAnimationFrame(() => {
      dragRafRef.current = null;
      const pt = pendingDragPtRef.current;
      if (!pt) return;
      if (draggingHandle === 'split') {
        setSplitPct(Math.max(4, Math.min(96, Math.round(pt.x * 100))));
      } else if (draggingHandle === 'cutout' && draftCutout) {
        const x = Math.min(draftCutout.startX, pt.x);
        const y = Math.min(draftCutout.startY, pt.y);
        setDraftCutout({
          ...draftCutout,
          x,
          y,
          w: Math.abs(pt.x - draftCutout.startX),
          h: Math.abs(pt.y - draftCutout.startY),
        });
      } else if (draggingHandle === 'height') {
        setHeightPct(Math.max(10, Math.min(100, Math.round((1 - pt.y) * 100))));
      } else if (draggingHandle === 'left') {
        setLeftPct(Math.max(0, Math.min(rightPct - 10, Math.round(pt.x * 100))));
      } else if (draggingHandle === 'right') {
        setRightPct(Math.min(100, Math.max(leftPct + 10, Math.round(pt.x * 100))));
      } else if (draggingHandle.startsWith('corner-')) {
        const idx = Number(draggingHandle.split('-')[1]);
        setCorners((prev) => prev.map((c, i) => (i === idx ? pt : c)));
      }
    });
  }

  function handleOverlayPointerUp() {
    if (dragRafRef.current) {
      window.cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
    if (draggingHandle === 'cutout' && draftCutout && draftCutout.w > 0.02 && draftCutout.h > 0.02) {
      setCutouts((prev) => [
        ...prev,
        { x: draftCutout.x, y: draftCutout.y, w: draftCutout.w, h: draftCutout.h },
      ]);
    }
    setDraftCutout(null);
    setDraggingHandle(null);
  }

  async function processWallFile(file) {
    if (!file || !file.type?.startsWith('image/')) return;
    setAiPolishedUrl('');
    setAiLockedUrl('');
    setAiPolishError('');
    setCutouts([]);
    setWallSourceName(file.name.replace(/\.[^.]+$/, '') || 'wall');

    const reader = new FileReader();
    reader.onload = async () => {
      const img = await loadImage(String(reader.result));
      const maxDim = 1024;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.round(img.width * scale);
      const h = Math.round(img.height * scale);

      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      off.getContext('2d').drawImage(img, 0, 0, w, h);
      wallImgRef.current = off;
      shadowMapRef.current = createGrayscaleShadowCanvas(off);
      setWallSize({ width: w, height: h });
      setRenderVersion((v) => v + 1);
    };
    reader.readAsDataURL(file);
  }

  function handleWallUpload(e) {
    processWallFile(e.target.files?.[0]);
    e.target.value = '';
    setShowUploadPicker(false);
  }

  useEffect(() => {
    if (!showUploadPicker) return undefined;
    const onKeyDown = (ev) => {
      if (ev.key === 'Escape') setShowUploadPicker(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showUploadPicker]);

  function buildMaskCanvas() {
    const { width, height } = wallSize;
    const m = document.createElement('canvas');
    m.width = width;
    m.height = height;
    const ctx = m.getContext('2d');
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);
    const poly = getActivePolygon();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(poly[0].x * width, poly[0].y * height);
    ctx.lineTo(poly[1].x * width, poly[1].y * height);
    ctx.lineTo(poly[2].x * width, poly[2].y * height);
    ctx.lineTo(poly[3].x * width, poly[3].y * height);
    ctx.closePath();
    ctx.fill();

    // Exclude fixture cutouts from mask (black = keep original)
    ctx.fillStyle = '#000000';
    for (const c of cutouts) {
      ctx.fillRect(c.x * width, c.y * height, c.w * width, c.h * height);
    }
    return m;
  }

  function downloadDataUrl(url, filename) {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
  }

  function handleDownloadPreview() {
    if (!previewCanvasRef.current) return;
    downloadDataUrl(
      previewCanvasRef.current.toDataURL('image/png'),
      `kptraders-${activeTile?.id || 'tile'}-${heightPct}pct.png`
    );
  }

  function handleExportTrainingPair() {
    if (!wallImgRef.current || !previewCanvasRef.current) return;
    const stamp = `${wallSourceName}-${activeTile?.id || 'tile'}-${heightPct}pct`;
    downloadDataUrl(wallImgRef.current.toDataURL('image/jpeg', 0.92), `walls_${stamp}.jpg`);
    downloadDataUrl(buildMaskCanvas().toDataURL('image/png'), `masks_${stamp}.png`);
    downloadDataUrl(previewCanvasRef.current.toDataURL('image/jpeg', 0.92), `applied_${stamp}.jpg`);
  }

  // Recompute pixel-locked preview smoothly when strength slider changes
  useEffect(() => {
    const { baseCanvas, maskCanvas, aiImg } = polishCacheRef.current;
    if (!baseCanvas || !maskCanvas || !aiImg) return;
    setAiLockedUrl(buildPixelLockedRelightUrl(baseCanvas, aiImg, maskCanvas, relightStrength));
  }, [relightStrength]);

  async function handleAiPolish() {
    if (!wallImgRef.current || !previewCanvasRef.current || !activeTile) return;
    if (showOriginal || compareMode) {
      setAiPolishError('Please turn off "Original" / "Before/After" first so AI Polish receives the full tiled preview.');
      return;
    }
    setAiPolishing(true);
    setAiPolishError('');
    setAiPolishedUrl('');
    setAiLockedUrl('');

    try {
      // Snapshot exact canvas-fitted preview + mask so pixel-locked relight always matches
      const baseSnap = document.createElement('canvas');
      baseSnap.width = previewCanvasRef.current.width;
      baseSnap.height = previewCanvasRef.current.height;
      baseSnap.getContext('2d').drawImage(previewCanvasRef.current, 0, 0);
      const maskSnap = buildMaskCanvas();

      // Match AI output aspect ratio (max 768px, multiples of 16) to avoid black sidebars
      const scale = 768 / Math.max(baseSnap.width, baseSnap.height);
      const targetWidth = Math.max(256, Math.round((baseSnap.width * scale) / 16) * 16);
      const targetHeight = Math.max(256, Math.round((baseSnap.height * scale) / 16) * 16);

      const compositedPreviewUrl = baseSnap.toDataURL('image/jpeg', 0.92);
      const maskUrl = maskSnap.toDataURL('image/png');
      const coverageLabel =
        mode === 'perspective'
          ? 'ONLY the selected quadrilateral wall region'
          : `ONLY the selected ${heightPct}% lower wall area (${leftPct}% to ${rightPct}% horizontally)`;

      const styleNote =
        wallStyle === 'fullset'
          ? `This is a full stacked tile set on one wall (${normalizedBands.length} bands from top to bottom: ${normalizedBands.map((b) => `${b.pct}% ${b.label}`).join(', ')}). Preserve ALL ${normalizedBands.length} bands and their exact designs without mixing or shifting colors.`
          : `Strictly preserve the exact tile pattern, colors, and grout grid already placed in ${coverageLabel}.`;

      const res = await fetch('/api/generate-room', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'relight',
          roomImageBase64: compositedPreviewUrl.split(',')[1],
          roomMimeType: 'image/jpeg',
          maskImageBase64: maskUrl.split(',')[1],
          coverageLabel,
          targetWidth,
          targetHeight,
          tileImageUrl: wallStyle === 'fullset' ? normalizedBands[Math.floor(normalizedBands.length / 2)]?.url || effectiveSwatchUrl : effectiveSwatchUrl,
          tileName: wallStyle === 'fullset' ? `${activeTile.name} (Full Set)` : activeTile.name,
          tileBrand: activeTile.brand,
          tileSize: activeTile.size,
          tileFinish: activeTile.finish,
          surfaceTarget: 'wall',
          extraNotes: `${styleNote} Keep the upper unpainted wall and any switches/sockets completely untouched.`,
        }),
      });
      const data = await readApiJson(res, 'AI polish failed.');

      const aiImg = await loadImage(data.imageDataUrl);
      polishCacheRef.current = { baseCanvas: baseSnap, maskCanvas: maskSnap, aiImg };
      setAiPolishedUrl(data.imageDataUrl);
      setAiLockedUrl(buildPixelLockedRelightUrl(baseSnap, aiImg, maskSnap, relightStrength));
      setAiViewMode('locked');
    } catch (err) {
      setAiPolishError(
        err.message.includes('Failed to fetch')
          ? 'AI backend start karein: node server.mjs'
          : err.message
      );
    } finally {
      setAiPolishing(false);
    }
  }

  const displayedTiles = showAllTiles ? tiles : cleanTiles.length > 0 ? cleanTiles : tiles;
  const poly = getActivePolygon();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem' }}>
      {/* Top Controls Bar */}
      <div
        style={{
          background: '#272320',
          border: '1px solid #3c3631',
          borderRadius: '16px',
          padding: '1.05rem',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: '0.85rem',
          alignItems: 'end',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
          <span style={{ fontSize: '0.78rem', color: '#d7cfc4' }}>1. Wall Photo Upload (or drag &amp; drop)</span>
          <button
            type="button"
            className={`studio-upload-dropzone${dragOverUpload ? ' dragging' : ''}`}
            onClick={() => setShowUploadPicker(true)}
            onDragOver={(e) => { e.preventDefault(); setDragOverUpload(true); }}
            onDragLeave={() => setDragOverUpload(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOverUpload(false);
              processWallFile(e.dataTransfer.files?.[0]);
            }}
            style={{ width: '100%', textAlign: 'left', color: '#fff' }}
          >
            <UploadCloud size={18} color="#e6a07e" style={{ flexShrink: 0 }} />
            <div style={{ minWidth: 0, lineHeight: 1.25 }}>
              <div style={{ fontSize: '0.78rem', fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {wallSourceName === 'sample-wall' ? 'Tap or drop wall photo' : wallSourceName}
              </div>
              <div style={{ fontSize: '0.67rem', color: '#9c948b' }}>
                {wallSourceName === 'sample-wall' ? 'Camera or Gallery · JPG/PNG' : 'Tap to replace (Camera / Gallery)'}
              </div>
            </div>
          </button>
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleWallUpload}
            style={{ display: 'none' }}
          />
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/*"
            onChange={handleWallUpload}
            style={{ display: 'none' }}
          />

          {showUploadPicker && (
            <div
              onClick={() => setShowUploadPicker(false)}
              style={{
                position: 'fixed',
                inset: 0,
                zIndex: 260,
                background: 'rgba(12, 10, 9, 0.72)',
                backdropFilter: 'blur(6px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '1rem',
              }}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                style={{
                  width: '100%',
                  maxWidth: '380px',
                  background: '#221f1c',
                  border: '1px solid #443d37',
                  borderRadius: '18px',
                  padding: '1.25rem',
                  color: '#f5f0e8',
                  boxShadow: '0 24px 60px rgba(0,0,0,0.55)',
                  display: 'grid',
                  gap: '0.85rem',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontSize: '0.68rem', fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase', color: '#e6a07e' }}>
                      Wall Photo Source
                    </div>
                    <div style={{ fontSize: '1.05rem', fontWeight: 700, marginTop: '0.1rem' }}>
                      Choose how to add photo
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Close upload options"
                    onClick={() => setShowUploadPicker(false)}
                    style={{
                      width: '32px',
                      height: '32px',
                      borderRadius: '50%',
                      border: '1px solid #4a433d',
                      background: '#2c2724',
                      color: '#e6dfd5',
                      display: 'grid',
                      placeItems: 'center',
                      cursor: 'pointer',
                    }}
                  >
                    <X size={16} />
                  </button>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.7rem' }}>
                  <button
                    type="button"
                    onClick={() => {
                      setShowUploadPicker(false);
                      cameraInputRef.current?.click();
                    }}
                    style={{
                      padding: '1rem 0.75rem',
                      borderRadius: '14px',
                      border: '1px solid #8a5136',
                      background: '#33241c',
                      color: '#fff',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: '0.45rem',
                      textAlign: 'center',
                    }}
                  >
                    <div style={{ width: '42px', height: '42px', borderRadius: '12px', background: 'var(--accent)', display: 'grid', placeItems: 'center' }}>
                      <Camera size={20} color="#fff" />
                    </div>
                    <span style={{ fontSize: '0.86rem', fontWeight: 700 }}>Camera</span>
                    <span style={{ fontSize: '0.68rem', color: '#d7cfc4' }}>Take wall photo now</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowUploadPicker(false);
                      galleryInputRef.current?.click();
                    }}
                    style={{
                      padding: '1rem 0.75rem',
                      borderRadius: '14px',
                      border: '1px solid #4a433d',
                      background: '#2b2724',
                      color: '#fff',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: '0.45rem',
                      textAlign: 'center',
                    }}
                  >
                    <div style={{ width: '42px', height: '42px', borderRadius: '12px', background: '#3e3833', display: 'grid', placeItems: 'center' }}>
                      <ImageIcon size={20} color="#e6a07e" />
                    </div>
                    <span style={{ fontSize: '0.86rem', fontWeight: 700 }}>Gallery</span>
                    <span style={{ fontSize: '0.68rem', color: '#cfc8be' }}>Pick saved photo</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setShowUploadPicker(false)}
                  style={{
                    padding: '0.52rem',
                    borderRadius: '10px',
                    border: '1px solid #443d37',
                    background: 'transparent',
                    color: '#cfc8be',
                    fontSize: '0.8rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
          <span style={{ fontSize: '0.78rem', color: '#d7cfc4' }}>2. Tool Mode</span>
          <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
            {[
              { id: 'range', label: 'Range (%)' },
              { id: 'perspective', label: '4-Corner' },
              { id: 'cutout', label: 'Keep Switch' },
            ].map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  if (m.id === 'perspective' && mode !== 'perspective') {
                    setCorners([
                      { x: leftPct / 100, y: 1 - heightPct / 100 },
                      { x: rightPct / 100, y: 1 - heightPct / 100 },
                      { x: rightPct / 100, y: 1 },
                      { x: leftPct / 100, y: 1 },
                    ]);
                  }
                  setMode(m.id);
                }}
                style={{
                  flex: 1,
                  minWidth: '72px',
                  padding: '0.46rem 0.5rem',
                  borderRadius: '8px',
                  border: '1px solid #555',
                  background: mode === m.id ? 'var(--accent)' : '#1c1917',
                  color: '#fff',
                  fontSize: '0.76rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
          <span style={{ fontSize: '0.78rem', color: '#d7cfc4' }}>Quick Wall Coverage</span>
          <div style={{ display: 'flex', gap: '0.35rem' }}>
            {[30, 50, 70, 100].map((pct) => (
              <button
                key={pct}
                type="button"
                onClick={() => {
                  setMode('range');
                  setHeightPct(pct);
                  setLeftPct(0);
                  setRightPct(100);
                }}
                style={{
                  flex: 1,
                  padding: '0.44rem 0',
                  borderRadius: '8px',
                  border: '1px solid #555',
                  background: mode === 'range' && heightPct === pct ? '#e6a07e' : '#1c1917',
                  color: mode === 'range' && heightPct === pct ? '#1c1917' : '#fff',
                  fontSize: '0.76rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {pct}%
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main Split: Interactive Wall Canvas + Controls & Tile Picker */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))',
          gap: '1.15rem',
          alignItems: 'start',
          minWidth: 0,
        }}
      >
        {/* Interactive Canvas Column */}
        <div
          style={{
            background: '#272320',
            border: '1px solid #3c3631',
            borderRadius: '16px',
            overflow: 'hidden',
            minWidth: 0,
          }}
        >
          <div
            style={{
              padding: '0.62rem 0.9rem',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              fontSize: '0.74rem',
              color: '#e6a07e',
              fontWeight: 700,
              gap: '0.5rem',
            }}
          >
            <span>
              {compareMode
                ? 'DRAG SLIDER LEFT / RIGHT TO COMPARE BEFORE & AFTER'
                : mode === 'cutout'
                ? 'DRAG A BOX OVER SWITCH / TAP / CORD TO KEEP SHARP'
                : mode === 'range'
                ? `WALL COVERAGE — ${heightPct}% HEIGHT`
                : 'DRAG 4 CORNERS TO FIT ANGLED WALL'}
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap', flexShrink: 0 }}>
              <button
                type="button"
                className="touch-edit-toggle"
                onClick={() => setTouchEditMode((v) => !v)}
                style={{
                  alignItems: 'center',
                  gap: '0.28rem',
                  padding: '0.22rem 0.6rem',
                  borderRadius: '999px',
                  border: touchEditMode ? '1px solid #e6a07e' : '1px solid #666',
                  background: touchEditMode ? 'var(--accent)' : '#1c1917',
                  color: '#fff',
                  fontSize: '0.68rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {touchEditMode ? 'Done (Scroll Page)' : 'Adjust on Photo'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowOriginal(false);
                  setCompareMode((v) => !v);
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.3rem',
                  padding: '0.2rem 0.55rem',
                  borderRadius: '999px',
                  border: compareMode ? '1px solid #e6a07e' : '1px solid #555',
                  background: compareMode ? 'var(--accent)' : '#1c1917',
                  color: '#fff',
                  fontSize: '0.68rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                <SplitSquareHorizontal size={12} />
                Before / After
              </button>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.28rem', color: '#cfc8be', cursor: 'pointer', whiteSpace: 'nowrap', fontSize: '0.7rem' }}>
                <input
                  type="checkbox"
                  checked={showOriginal}
                  onChange={(e) => {
                    setShowOriginal(e.target.checked);
                    if (e.target.checked) setCompareMode(false);
                  }}
                />
                Original
              </label>
            </div>
          </div>

          <div
            ref={overlayRef}
            onPointerDown={handleOverlayPointerDown}
            onPointerMove={handleOverlayPointerMove}
            onPointerUp={handleOverlayPointerUp}
            onPointerCancel={handleOverlayPointerUp}
            style={{
              position: 'relative',
              background: '#141210',
              cursor: mode === 'range' ? 'ns-resize' : 'crosshair',
              touchAction: touchEditMode ? 'none' : 'pan-y',
              userSelect: 'none',
              lineHeight: 0,
            }}
          >
            <canvas
              ref={previewCanvasRef}
              style={{ width: '100%', height: 'auto', display: 'block' }}
            />

            {/* Interactive Before / After Split Handle */}
            {!showOriginal && compareMode && (
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: `${splitPct}%`,
                  width: '2px',
                  marginLeft: '-1px',
                  background: '#ffffff',
                  boxShadow: '0 0 10px rgba(0,0,0,0.6)',
                  pointerEvents: 'none',
                }}
              >
                <div
                  style={{
                    position: 'absolute',
                    top: '50%',
                    left: '50%',
                    transform: 'translate(-50%, -50%)',
                    width: '32px',
                    height: '32px',
                    borderRadius: '50%',
                    background: 'var(--accent)',
                    border: '2px solid #ffffff',
                    color: '#ffffff',
                    fontSize: '0.82rem',
                    fontWeight: 800,
                    display: 'grid',
                    placeItems: 'center',
                    boxShadow: '0 4px 14px rgba(0,0,0,0.45)',
                  }}
                >
                  ↔
                </div>
                <span style={{ position: 'absolute', top: '10px', right: '8px', padding: '0.16rem 0.45rem', borderRadius: '6px', background: 'rgba(20,16,12,0.78)', color: '#fff', fontSize: '0.62rem', fontWeight: 700 }}>
                  BEFORE
                </span>
                <span style={{ position: 'absolute', top: '10px', left: '8px', padding: '0.16rem 0.45rem', borderRadius: '6px', background: 'rgba(166,75,42,0.9)', color: '#fff', fontSize: '0.62rem', fontWeight: 700 }}>
                  AFTER
                </span>
              </div>
            )}

            {/* Clean SVG Overlay (only show top handle line in range mode; full dashed box only while dragging) */}
            {!showOriginal && !compareMode && (
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  pointerEvents: 'none',
                }}
              >
                {(mode === 'perspective' || draggingHandle === 'height' || draggingHandle === 'left' || draggingHandle === 'right') && (
                  <polygon
                    points={poly.map((p) => `${p.x * 100},${p.y * 100}`).join(' ')}
                    fill="none"
                    stroke="#e6a07e"
                    strokeWidth="0.6"
                    strokeDasharray="2 1.5"
                  />
                )}
                {mode === 'range' && (
                  <line
                    x1={leftPct}
                    y1={100 - heightPct}
                    x2={rightPct}
                    y2={100 - heightPct}
                    stroke="#a64b2a"
                    strokeWidth="0.8"
                  />
                )}
                {draftCutout && (
                  <rect
                    x={draftCutout.x * 100}
                    y={draftCutout.y * 100}
                    width={draftCutout.w * 100}
                    height={draftCutout.h * 100}
                    fill="rgba(230,160,126,0.2)"
                    stroke="#e6a07e"
                    strokeWidth="0.7"
                    strokeDasharray="1.8 1.2"
                  />
                )}
              </svg>
            )}

            {/* Corner Dots in Perspective Mode (clamped inside frame so never clipped) */}
            {!showOriginal &&
              mode === 'perspective' &&
              corners.map((c, idx) => (
                <div
                  key={idx}
                  style={{
                    position: 'absolute',
                    left: `clamp(11px, ${c.x * 100}%, calc(100% - 11px))`,
                    top: `clamp(11px, ${c.y * 100}%, calc(100% - 11px))`,
                    width: '20px',
                    height: '20px',
                    marginLeft: '-10px',
                    marginTop: '-10px',
                    borderRadius: '50%',
                    background: '#a64b2a',
                    border: '2.5px solid #fff',
                    boxShadow: '0 2px 8px rgba(0,0,0,0.55)',
                    pointerEvents: 'none',
                  }}
                />
              ))}

            {/* Floating Range Badge */}
            {!showOriginal && !compareMode && mode === 'range' && (
              <div
                style={{
                  position: 'absolute',
                  right: '10px',
                  top: `calc(${Math.max(4, Math.min(88, 100 - heightPct))}% - 12px)`,
                  background: '#a64b2a',
                  color: '#fff',
                  fontSize: '0.7rem',
                  fontWeight: 700,
                  padding: '0.2rem 0.55rem',
                  borderRadius: '999px',
                  lineHeight: 1.2,
                  pointerEvents: 'none',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.4)',
                }}
              >
                {heightPct}% Wall
              </div>
            )}
          </div>

          {/* Cutout Undo/Clear Bar */}
          {cutouts.length > 0 && (
            <div style={{ padding: '0.5rem 0.85rem 0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.74rem', color: '#cfc8be' }}>
              <span>{cutouts.length} kept fixture cutout{cutouts.length > 1 ? 's' : ''} (sharp on top)</span>
              <div style={{ display: 'flex', gap: '0.45rem' }}>
                <button
                  type="button"
                  onClick={() => setCutouts((prev) => prev.slice(0, -1))}
                  style={{ background: 'transparent', border: '1px solid #555', color: '#fff', borderRadius: '6px', padding: '0.18rem 0.5rem', fontSize: '0.72rem', cursor: 'pointer' }}
                >
                  Undo
                </button>
                <button
                  type="button"
                  onClick={() => setCutouts([])}
                  style={{ background: 'transparent', border: '1px solid #754', color: '#ffb4a8', borderRadius: '6px', padding: '0.18rem 0.5rem', fontSize: '0.72rem', cursor: 'pointer' }}
                >
                  Clear All
                </button>
              </div>
            </div>
          )}

          {/* Compact Side-by-Side Action Buttons */}
          <div style={{ padding: '0.75rem', display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
            <button
              type="button"
              className="btn-primary"
              onClick={handleDownloadPreview}
              style={{ flex: '1 1 130px', fontSize: '0.78rem', padding: '0.52rem 0.7rem', textAlign: 'center' }}
            >
              Download Preview
            </button>
            <button
              type="button"
              onClick={handleAiPolish}
              disabled={aiPolishing}
              style={{
                flex: '1 1 130px',
                padding: '0.52rem 0.7rem',
                borderRadius: '10px',
                border: '1px solid #e6a07e',
                background: '#382a23',
                color: '#ffd9c7',
                fontSize: '0.78rem',
                fontWeight: 600,
                cursor: aiPolishing ? 'wait' : 'pointer',
                opacity: aiPolishing ? 0.7 : 1,
              }}
            >
              {aiPolishing ? 'Polishing...' : 'AI Polish (Mask)'}
            </button>
            <button
              type="button"
              onClick={handleExportTrainingPair}
              style={{
                flex: '1 1 120px',
                padding: '0.52rem 0.65rem',
                borderRadius: '10px',
                border: '1px solid #575049',
                background: 'transparent',
                color: '#d7cfc4',
                fontSize: '0.74rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Export Pair
            </button>
          </div>
        </div>

        {/* Sliders + Clean Tile Picker Column */}
        <div
          style={{
            background: '#272320',
            border: '1px solid #3c3631',
            borderRadius: '16px',
            padding: '1rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.8rem',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
            <strong style={{ fontSize: '0.9rem', color: '#e6a07e' }}>
              {activeTile?.name}
            </strong>
            <label style={{ fontSize: '0.72rem', color: '#cfc8be', display: 'flex', alignItems: 'center', gap: '0.3rem', cursor: 'pointer', whiteSpace: 'nowrap' }}>
              <input
                type="checkbox"
                checked={showAllTiles}
                onChange={(e) => setShowAllTiles(e.target.checked)}
              />
              All {tiles.length}
            </label>
          </div>

          {/* Single Tile vs Full Set Wall Mode Toggle */}
          {activeTile?.swatches && activeTile.swatches.length > 1 && (
            <div style={{ display: 'flex', gap: '0.4rem' }}>
              <button
                type="button"
                onClick={() => setWallStyle('single')}
                style={{
                  flex: 1,
                  padding: '0.42rem 0.6rem',
                  borderRadius: '9px',
                  border: wallStyle === 'single' ? '1.5px solid #e6a07e' : '1px solid #555',
                  background: wallStyle === 'single' ? 'var(--accent)' : '#1c1917',
                  color: '#fff',
                  fontSize: '0.74rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Single Tile
              </button>
              <button
                type="button"
                onClick={() => {
                  setWallStyle('fullset');
                  setHeightPct(100);
                }}
                style={{
                  flex: 1,
                  padding: '0.42rem 0.6rem',
                  borderRadius: '9px',
                  border: wallStyle === 'fullset' ? '1.5px solid #e6a07e' : '1px solid #555',
                  background: wallStyle === 'fullset' ? 'var(--accent)' : '#1c1917',
                  color: '#fff',
                  fontSize: '0.74rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Full Set (DK + HL + LT)
              </button>
            </div>
          )}

          {/* Kothari / Sekol Variant Selector (Single Tile mode) OR 3-Band Assignment (Full Set mode) */}
          {activeTile?.swatches && activeTile.swatches.length > 1 && wallStyle === 'single' && (
            <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
              {activeTile.swatches.map((sw) => {
                const isActive = effectiveSwatchUrl === sw.url;
                return (
                  <button
                    key={sw.url}
                    type="button"
                    onClick={() => setSelectedVariantUrl(sw.url)}
                    style={{
                      padding: '0.26rem 0.6rem',
                      borderRadius: '999px',
                      border: isActive ? '1px solid #e6a07e' : '1px solid #555',
                      background: isActive ? '#a64b2a' : '#1c1917',
                      color: '#fff',
                      fontSize: '0.72rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    {sw.label}
                  </button>
                );
              })}
            </div>
          )}

          {activeTile?.swatches && activeTile.swatches.length > 1 && wallStyle === 'fullset' && (
            <div style={{ background: '#1c1917', border: '1px solid #3c3631', borderRadius: '12px', padding: '0.7rem', display: 'grid', gap: '0.55rem', fontSize: '0.73rem', color: '#d7cfc4' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.4rem' }}>
                <span style={{ fontWeight: 700, color: '#fff' }}>
                  Stacked Bands ({normalizedBands.length} of {activeTile.swatches.length} tiles)
                </span>
                <div style={{ display: 'flex', gap: '0.35rem' }}>
                  {normalizedBands.length < 6 && (
                    <button
                      type="button"
                      onClick={() => {
                        const unused = tileSwatches.find((sw) => !normalizedBands.some((b) => b.url === sw.url)) || tileSwatches[0];
                        updateBands((cur) => {
                          const share = Math.max(10, Math.round(100 / (cur.length + 1)));
                          const scaled = cur.map((b) => ({ ...b, pct: Math.max(8, Math.round((b.pct * (100 - share)) / 100)) }));
                          return [...scaled, { id: `band-${Date.now()}`, label: unused?.label || `Band ${cur.length + 1}`, url: unused?.url || '', pct: share }];
                        });
                      }}
                      style={{
                        padding: '0.18rem 0.5rem',
                        borderRadius: '999px',
                        border: '1px solid #8a5136',
                        background: '#33241c',
                        color: '#ffd9c7',
                        fontSize: '0.67rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      + Add Band
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={resetBandsForTile}
                    style={{
                      padding: '0.18rem 0.5rem',
                      borderRadius: '999px',
                      border: '1px solid #4a433d',
                      background: 'transparent',
                      color: '#cfc8be',
                      fontSize: '0.67rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Reset
                  </button>
                </div>
              </div>

              {normalizedBands.map((band, idx) => {
                const posName = idx === 0 ? 'Top' : idx === normalizedBands.length - 1 ? 'Bottom' : `Mid ${idx}`;
                return (
                  <div key={band.id} style={{ display: 'grid', gap: '0.28rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.4rem' }}>
                      <span style={{ fontWeight: 700, color: '#e6a07e', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {posName} ({band.label}) · {band.pct}%
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexShrink: 0 }}>
                        {idx > 0 && (
                          <input
                            type="range"
                            min={5}
                            max={80}
                            value={band.pct}
                            onChange={(e) => setBandPct(idx, Number(e.target.value))}
                            style={{ width: '82px' }}
                          />
                        )}
                        {normalizedBands.length > 2 && (
                          <button
                            type="button"
                            title="Remove band"
                            onClick={() => updateBands((cur) => cur.filter((_, i) => i !== idx))}
                            style={{
                              padding: '0 0.35rem',
                              borderRadius: '6px',
                              border: '1px solid #4a433d',
                              background: 'transparent',
                              color: '#cfc8be',
                              fontSize: '0.72rem',
                              cursor: 'pointer',
                            }}
                          >
                            ×
                          </button>
                        )}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap' }}>
                      {activeTile.swatches.map((sw) => {
                        const active = band.url === sw.url;
                        return (
                          <button
                            key={`${band.id}-${sw.url}`}
                            type="button"
                            title={`Set ${sw.label} for ${posName}`}
                            onClick={() => updateBands((cur) => cur.map((b, i) => (i === idx ? { ...b, url: sw.url, label: sw.label } : b)))}
                            style={{
                              padding: 0,
                              border: active ? '2px solid #e6a07e' : '1px solid #4a433d',
                              borderRadius: '6px',
                              overflow: 'hidden',
                              width: '36px',
                              height: '28px',
                              cursor: 'pointer',
                              background: '#111',
                            }}
                          >
                            <img src={sw.url} alt={sw.label} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Clean Tile Swatch Grid */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(60px, 1fr))',
              gridAutoRows: '62px',
              alignContent: 'start',
              gap: '0.42rem',
              maxHeight: '210px',
              overflowY: 'auto',
              paddingRight: '0.25rem',
            }}
          >
            {displayedTiles.map((tile) => {
              const isSelected = tile.id === activeTile?.id;
              return (
                <button
                  key={tile.id}
                  type="button"
                  title={`${tile.name} (${tile.brand})`}
                  onClick={() => {
                    setSelectedVariantUrl('');
                    onSelectTileId?.(tile.id);
                  }}
                  style={{
                    padding: 0,
                    border: isSelected ? '2px solid #e6a07e' : '1px solid #4a433d',
                    borderRadius: '8px',
                    overflow: 'hidden',
                    cursor: 'pointer',
                    background: '#171513',
                    width: '100%',
                    height: '62px',
                    minHeight: '62px',
                    display: 'block',
                  }}
                >
                  <img
                    src={tile.swatchUrl || tile.imageUrl}
                    alt={tile.name}
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  />
                </button>
              );
            })}
          </div>

          <div style={{ fontSize: '0.71rem', color: '#9c948b' }}>
            {showAllTiles
              ? `Showing all ${tiles.length} catalogue items.`
              : `Showing ${cleanTiles.length} clean logo-free swatches (click a Kothari tile for Light/Dark/Highlighter variants).`}
          </div>

          {!activeTile?.hasCleanSwatch && (
            <div style={{ background: '#472a1c', border: '1px solid #8a5136', color: '#ffd9c7', padding: '0.45rem 0.65rem', borderRadius: '8px', fontSize: '0.72rem' }}>
              This design is a full room concept sheet (no cropped single swatch yet). Try <strong>AI Polish (Mask)</strong> for best realism.
            </div>
          )}

          {/* Range & Tile Sliders */}
          <div style={{ display: 'grid', gap: '0.52rem', fontSize: '0.78rem', color: '#d7cfc4', minWidth: 0 }}>
            {mode === 'range' && (
              <>
                <label style={{ display: 'grid', gap: '0.18rem', minWidth: 0 }}>
                  <span>Tile Height Range: <strong>{heightPct}%</strong> (bottom up)</span>
                  <input type="range" min="10" max="100" value={heightPct} onChange={(e) => setHeightPct(Number(e.target.value))} style={{ width: '100%', minWidth: 0 }} />
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '0.6rem', minWidth: 0 }}>
                  <label style={{ display: 'grid', gap: '0.18rem', minWidth: 0 }}>
                    <span>Left: {leftPct}%</span>
                    <input type="range" min="0" max={Math.max(0, rightPct - 10)} value={leftPct} onChange={(e) => setLeftPct(Number(e.target.value))} style={{ width: '100%', minWidth: 0 }} />
                  </label>
                  <label style={{ display: 'grid', gap: '0.18rem', minWidth: 0 }}>
                    <span>Right: {rightPct}%</span>
                    <input type="range" min={Math.min(100, leftPct + 10)} max="100" value={rightPct} onChange={(e) => setRightPct(Number(e.target.value))} style={{ width: '100%', minWidth: 0 }} />
                  </label>
                </div>
              </>
            )}

            <label style={{ display: 'grid', gap: '0.18rem', minWidth: 0 }}>
              <span>Tiles Across (Scale): <strong>{tilesAcross}</strong></span>
              <input type="range" min="2" max="10" value={tilesAcross} onChange={(e) => setTilesAcross(Number(e.target.value))} style={{ width: '100%', minWidth: 0 }} />
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(105px, 1fr))', gap: '0.5rem', minWidth: 0 }}>
              <label style={{ display: 'grid', gap: '0.18rem', minWidth: 0 }}>
                <span>Grout: {groutPx}px</span>
                <input type="range" min="0" max="6" value={groutPx} onChange={(e) => setGroutPx(Number(e.target.value))} style={{ width: '100%', minWidth: 0 }} />
              </label>
              <label style={{ display: 'grid', gap: '0.18rem', minWidth: 0 }}>
                <span>Shadow: {lightingBlend}%</span>
                <input type="range" min="0" max="100" value={lightingBlend} onChange={(e) => setLightingBlend(Number(e.target.value))} style={{ width: '100%', minWidth: 0 }} />
              </label>
              <label style={{ display: 'grid', gap: '0.18rem', minWidth: 0 }}>
                <span>Bright: {tileBrightness}%</span>
                <input type="range" min="85" max="130" value={tileBrightness} onChange={(e) => setTileBrightness(Number(e.target.value))} style={{ width: '100%', minWidth: 0 }} />
              </label>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.7rem', alignItems: 'center', marginTop: '0.15rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.32rem' }}>
                <span>Shape:</span>
                {[
                  { label: '1:1', val: 1 },
                  { label: '3:2', val: 1.5 },
                  { label: '2:1', val: 2 },
                ].map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => setTileRatio(opt.val)}
                    style={{
                      padding: '0.2rem 0.5rem',
                      borderRadius: '6px',
                      border: '1px solid #555',
                      background: tileRatio === opt.val ? 'var(--accent)' : '#1c1917',
                      color: '#fff',
                      fontSize: '0.72rem',
                      cursor: 'pointer',
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                <span>Grout:</span>
                {['#f2eee7', '#d5cec2', '#9c958c', '#4b4640'].map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setGroutColor(c)}
                    style={{
                      width: '18px',
                      height: '18px',
                      borderRadius: '50%',
                      background: c,
                      border: groutColor === c ? '2px solid #e6a07e' : '1px solid #666',
                      cursor: 'pointer',
                    }}
                  />
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.85rem 1rem', marginTop: '0.1rem' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', cursor: 'pointer' }}>
                <input type="checkbox" checked={realisticDetail} onChange={(e) => setRealisticDetail(e.target.checked)} />
                Realism (Bevel + Shade)
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', cursor: 'pointer' }}>
                <input type="checkbox" checked={glossSheen} onChange={(e) => setGlossSheen(e.target.checked)} />
                Gloss Sheen
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', cursor: 'pointer' }}>
                <input type="checkbox" checked={dadoBorder} onChange={(e) => setDadoBorder(e.target.checked)} />
                Dado Border
              </label>
            </div>
          </div>
        </div>
      </div>

      {/* Optional Hybrid AI Polish Result */}
      {(aiPolishing || aiPolishError || aiPolishedUrl) && (
        <div
          style={{
            background: '#272320',
            border: '1px solid #3c3631',
            borderRadius: '16px',
            padding: '1rem',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.65rem' }}>
            <div style={{ fontSize: '0.82rem', fontWeight: 700, color: '#e6a07e' }}>
              {aiViewMode === 'locked'
                ? 'AI POLISHED RESULT · EXACT TILE (PIXEL-LOCKED)'
                : 'AI POLISHED RESULT · UNLOCKED PREVIEW'}
            </div>
            {aiPolishedUrl && (
              <div style={{ display: 'flex', gap: '0.35rem', alignItems: 'center', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => setAiViewMode('locked')}
                  style={{
                    padding: '0.25rem 0.65rem',
                    borderRadius: '999px',
                    border: '1px solid #e6a07e',
                    background: aiViewMode === 'locked' ? 'var(--accent)' : '#1c1917',
                    color: '#fff',
                    fontSize: '0.72rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Exact Tile (Locked)
                </button>
                <button
                  type="button"
                  onClick={() => setAiViewMode('raw')}
                  style={{
                    padding: '0.25rem 0.65rem',
                    borderRadius: '999px',
                    border: '1px solid #555',
                    background: aiViewMode === 'raw' ? 'var(--accent)' : '#1c1917',
                    color: '#fff',
                    fontSize: '0.72rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Raw AI Output
                </button>
              </div>
            )}
          </div>
          {aiPolishing && <p style={{ color: '#d7cfc4', margin: 0 }}>Generating photorealistic finish strictly in your selected range...</p>}
          {aiPolishError && <p style={{ color: '#ffb4a8', margin: 0, fontSize: '0.86rem' }}>{aiPolishError}</p>}
          {aiPolishedUrl && (
            <div>
              <img
                src={aiViewMode === 'locked' && aiLockedUrl ? aiLockedUrl : aiPolishedUrl}
                alt="AI polished wall preview"
                style={{ width: '100%', maxHeight: '440px', objectFit: 'contain', borderRadius: '12px', background: '#171513' }}
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginTop: '0.6rem' }}>
                {aiViewMode === 'locked' ? (
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.76rem', color: '#d7cfc4' }}>
                    <span>AI Reflection / Shadow Strength: <strong>{relightStrength}%</strong></span>
                    <input
                      type="range"
                      min="0"
                      max="100"
                      value={relightStrength}
                      onChange={(e) => setRelightStrength(Number(e.target.value))}
                      style={{ width: '130px' }}
                    />
                  </label>
                ) : (
                  <span style={{ fontSize: '0.74rem', color: '#9c948b' }}>
                    Unlocked AI output (may shift high-contrast stripe colors).
                  </span>
                )}
                <a
                  href={aiViewMode === 'locked' && aiLockedUrl ? aiLockedUrl : aiPolishedUrl}
                  download={aiViewMode === 'locked' ? 'kptraders-exact-tile-ai.png' : 'kptraders-raw-ai.png'}
                  className="btn-primary"
                  style={{ textDecoration: 'none', padding: '0.45rem 0.9rem', fontSize: '0.8rem' }}
                >
                  Download {aiViewMode === 'locked' ? 'Exact AI Result' : 'Raw AI'}
                </a>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
