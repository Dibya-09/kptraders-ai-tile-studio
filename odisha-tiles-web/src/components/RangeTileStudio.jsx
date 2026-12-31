import { useEffect, useRef, useState, useCallback } from 'react';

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
  sCtx.filter = 'blur(5px)';
  sCtx.drawImage(wallCanvas, 0, 0, w, h);
  sCtx.filter = 'none';

  const imgData = sCtx.getImageData(0, 0, w, h);
  const d = imgData.data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) {
    sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  }
  const avgLum = Math.max(40, sum / (w * h));

  // Normalize around 230 so tiles keep their true base color while showing room shadows
  for (let i = 0; i < d.length; i += 4) {
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const ratio = Math.max(0.62, Math.min(1.12, lum / avgLum));
    const val = Math.max(0, Math.min(255, Math.round(ratio * 238)));
    d[i] = val;
    d[i + 1] = val;
    d[i + 2] = val;
    d[i + 3] = 255;
  }
  sCtx.putImageData(imgData, 0, 0);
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
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.lineTo(x2, y2);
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

function buildTilePatternCanvas(tileImg, cols, rows, aspectRatio, groutPx, groutColor, addBorder, width = 960, height = 640) {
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
      ctx.drawImage(tileImg, x, y, w, h);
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

export default function RangeTileStudio({
  tiles,
  selectedTileId,
  onSelectTileId,
  selectedVariantUrl: controlledVariantUrl,
  onSelectVariantUrl,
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

  // Selection mode: 'range' | 'perspective' | 'cutout'
  const [mode, setMode] = useState('range');
  const [heightPct, setHeightPct] = useState(50);
  const [leftPct, setLeftPct] = useState(0);
  const [rightPct, setRightPct] = useState(100);
  const [corners, setCorners] = useState(DEFAULT_CORNERS);

  // "Keep Original" fixture cutout rectangles (normalized 0..1)
  const [cutouts, setCutouts] = useState([]);
  const [draftCutout, setDraftCutout] = useState(null);

  // Realistic rectified defaults
  const [tilesAcross, setTilesAcross] = useState(5);
  const [tileRatio, setTileRatio] = useState(1); // 1 = 1:1, 1.5 = 3:2, 2 = 2:1
  const [groutPx, setGroutPx] = useState(2);
  const [groutColor, setGroutColor] = useState('#d5cec2');
  const [lightingBlend, setLightingBlend] = useState(60);
  const [glossSheen, setGlossSheen] = useState(true);
  const [dadoBorder, setDadoBorder] = useState(true);
  const [showOriginal, setShowOriginal] = useState(false);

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

    if (showOriginal || !tileImgRef.current) return;

    const poly = getActivePolygon();
    const px = poly.map((p) => ({ x: p.x * width, y: p.y * height }));

    // Build tiled texture canvas
    const tileCanvas = buildTilePatternCanvas(
      tileImgRef.current,
      tilesAcross,
      4,
      tileRatio,
      groutPx,
      groutColor,
      dadoBorder,
      Math.max(256, Math.round(width)),
      Math.max(256, Math.round(height))
    );

    const tileLayer = document.createElement('canvas');
    tileLayer.width = width;
    tileLayer.height = height;
    const tCtx = tileLayer.getContext('2d');

    if (mode !== 'perspective') {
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
      const segs = 10;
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

    ctx.drawImage(tileLayer, 0, 0);

    // Smooth grayscale shadow blend (preserves room shadows WITHOUT color bleed from switchboards!)
    if (lightingBlend > 0 && shadowSrc) {
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = lightingBlend / 100;
      ctx.drawImage(shadowSrc, 0, 0, width, height);
      ctx.restore();
    }

    // Subtle ceramic gloss sheen
    if (glossSheen) {
      const sheen = ctx.createLinearGradient(0, 0, width, height);
      sheen.addColorStop(0, 'rgba(255,255,255,0.12)');
      sheen.addColorStop(0.38, 'rgba(255,255,255,0.02)');
      sheen.addColorStop(0.5, 'rgba(255,255,255,0.14)');
      sheen.addColorStop(0.65, 'rgba(255,255,255,0)');
      sheen.addColorStop(1, 'rgba(0,0,0,0.06)');
      ctx.fillStyle = sheen;
      ctx.fillRect(0, 0, width, height);
    }

    // Subtle top edge shadow where tiles meet painted wall
    ctx.strokeStyle = 'rgba(28,20,14,0.34)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(px[0].x, px[0].y + 1);
    ctx.lineTo(px[1].x, px[1].y + 1);
    ctx.stroke();

    ctx.restore();

    // Stamp "Keep Original" fixture cutouts cleanly ON TOP of the tiles
    for (const c of cutouts) {
      const x = Math.round(c.x * width);
      const y = Math.round(c.y * height);
      const cw = Math.round(c.w * width);
      const ch = Math.round(c.h * height);
      if (cw < 4 || ch < 4) continue;
      ctx.save();
      ctx.drawImage(wallSrc, x, y, cw, ch, x, y, cw, ch);
      ctx.strokeStyle = 'rgba(30,22,16,0.22)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x, y, cw, ch);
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
    glossSheen,
    dadoBorder,
    showOriginal,
    getActivePolygon,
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
    const pt = getNormalizedPoint(e);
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
    const pt = getNormalizedPoint(e);
    if (draggingHandle === 'cutout' && draftCutout) {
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
  }

  function handleOverlayPointerUp() {
    if (draggingHandle === 'cutout' && draftCutout && draftCutout.w > 0.02 && draftCutout.h > 0.02) {
      setCutouts((prev) => [
        ...prev,
        { x: draftCutout.x, y: draftCutout.y, w: draftCutout.w, h: draftCutout.h },
      ]);
    }
    setDraftCutout(null);
    setDraggingHandle(null);
  }

  async function handleWallUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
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
    if (showOriginal) {
      setAiPolishError('Please uncheck "Original" first so AI Polish uses your fitted tile preview.');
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
          tileImageUrl: effectiveSwatchUrl,
          tileName: activeTile.name,
          tileBrand: activeTile.brand,
          tileSize: activeTile.size,
          tileFinish: activeTile.finish,
          surfaceTarget: 'wall',
          extraNotes: `Strictly preserve the exact tile pattern, colors, and grout grid already placed in ${coverageLabel}. Keep the upper wall and any switches/sockets completely untouched.`,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'AI polish failed.');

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
        <label style={{ fontSize: '0.78rem', color: '#d7cfc4', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
          1. Wall Photo Upload (or test sample wall)
          <input
            type="file"
            accept="image/*"
            onChange={handleWallUpload}
            style={{ color: '#fff', fontSize: '0.8rem' }}
          />
        </label>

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
          gridTemplateColumns: 'repeat(auto-fit, minmax(310px, 1fr))',
          gap: '1.15rem',
          alignItems: 'start',
        }}
      >
        {/* Interactive Canvas Column */}
        <div
          style={{
            background: '#272320',
            border: '1px solid #3c3631',
            borderRadius: '16px',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              padding: '0.62rem 0.9rem',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: '0.74rem',
              color: '#e6a07e',
              fontWeight: 700,
              gap: '0.5rem',
            }}
          >
            <span>
              {mode === 'cutout'
                ? 'DRAG A BOX OVER SWITCH / TAP / CORD TO KEEP SHARP'
                : mode === 'range'
                ? `CLICK / DRAG WALL — ${heightPct}% HEIGHT`
                : 'DRAG 4 CORNERS TO FIT ANGLED WALL'}
            </span>
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', color: '#cfc8be', cursor: 'pointer', whiteSpace: 'nowrap' }}>
              <input
                type="checkbox"
                checked={showOriginal}
                onChange={(e) => setShowOriginal(e.target.checked)}
              />
              Original
            </label>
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
              touchAction: 'none',
              userSelect: 'none',
              lineHeight: 0,
            }}
          >
            <canvas
              ref={previewCanvasRef}
              style={{ width: '100%', height: 'auto', display: 'block' }}
            />

            {/* Clean SVG Overlay (only show top handle line in range mode; full dashed box only while dragging) */}
            {!showOriginal && (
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

            {/* Corner Dots in Perspective Mode */}
            {!showOriginal &&
              mode === 'perspective' &&
              corners.map((c, idx) => (
                <div
                  key={idx}
                  style={{
                    position: 'absolute',
                    left: `${c.x * 100}%`,
                    top: `${c.y * 100}%`,
                    width: '16px',
                    height: '16px',
                    marginLeft: '-8px',
                    marginTop: '-8px',
                    borderRadius: '50%',
                    background: '#a64b2a',
                    border: '2px solid #fff',
                    boxShadow: '0 2px 6px rgba(0,0,0,0.5)',
                    pointerEvents: 'none',
                  }}
                />
              ))}

            {/* Floating Range Badge */}
            {!showOriginal && mode === 'range' && (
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

          {/* Kothari / Multi-Swatch Variant Selector (Highlighter / Light / Dark / Floor) */}
          {activeTile?.swatches && activeTile.swatches.length > 1 && (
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

          {/* Clean Tile Swatch Grid */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(60px, 1fr))',
              gap: '0.42rem',
              maxHeight: '195px',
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
                    aspectRatio: '1 / 1',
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
          <div style={{ display: 'grid', gap: '0.52rem', fontSize: '0.78rem', color: '#d7cfc4' }}>
            {mode === 'range' && (
              <>
                <label style={{ display: 'grid', gap: '0.18rem' }}>
                  <span>Tile Height Range: <strong>{heightPct}%</strong> (bottom up)</span>
                  <input type="range" min="10" max="100" value={heightPct} onChange={(e) => setHeightPct(Number(e.target.value))} />
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem' }}>
                  <label style={{ display: 'grid', gap: '0.18rem' }}>
                    <span>Left: {leftPct}%</span>
                    <input type="range" min="0" max={Math.max(0, rightPct - 10)} value={leftPct} onChange={(e) => setLeftPct(Number(e.target.value))} />
                  </label>
                  <label style={{ display: 'grid', gap: '0.18rem' }}>
                    <span>Right: {rightPct}%</span>
                    <input type="range" min={Math.min(100, leftPct + 10)} max="100" value={rightPct} onChange={(e) => setRightPct(Number(e.target.value))} />
                  </label>
                </div>
              </>
            )}

            <label style={{ display: 'grid', gap: '0.18rem' }}>
              <span>Tiles Across (Scale): <strong>{tilesAcross}</strong></span>
              <input type="range" min="2" max="10" value={tilesAcross} onChange={(e) => setTilesAcross(Number(e.target.value))} />
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem' }}>
              <label style={{ display: 'grid', gap: '0.18rem' }}>
                <span>Grout: {groutPx}px</span>
                <input type="range" min="0" max="6" value={groutPx} onChange={(e) => setGroutPx(Number(e.target.value))} />
              </label>
              <label style={{ display: 'grid', gap: '0.18rem' }}>
                <span>Shadow Blend: {lightingBlend}%</span>
                <input type="range" min="0" max="100" value={lightingBlend} onChange={(e) => setLightingBlend(Number(e.target.value))} />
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

            <div style={{ display: 'flex', gap: '1rem', marginTop: '0.1rem' }}>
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
                : 'AI POLISHED RESULT · RAW QWEN OUTPUT'}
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
                    Raw 4-step Qwen output (may shift stripe colors).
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
