 // KPTraders AI Room Backend (Owner: Ranjit Baral)
// Uses FREE linoyts/Qwen-Image-Edit-2511-Fast (4-step Lightning, multi-image Gallery)
import * as http from 'node:http';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Client, handle_file } from '@gradio/client';

const PORT = 8787;
const HF_TOKEN = (process.env.HF_TOKEN || '').trim();
const PUBLIC_TILES_DIR = path.resolve('public', 'tiles');

// Ordered multi-Space failover list (both verified fast free-tier multi-image APIs;
// removed Qwen/Qwen-Image-Edit-2511 (360s) & 2509 (600s) which exceed free ZeroGPU duration caps)
const HF_SPACES = [
  { id: 'prithivMLmods/Qwen-Image-Edit-2511-LoRAs-Fast', kind: 'prithiv-edit', lora: 'Anything2Real', guidance: 1.0, steps: 4 },
  { id: 'linoyts/Qwen-Image-Edit-2511-Fast', kind: 'gallery-infer', guidance: 1, steps: 4, size: 768, rewrite: false },
];
const HF_SPACE = HF_SPACES[0].id;
const hfClientPromises = new Map();

async function getHfClient(spaceId) {
  if (!hfClientPromises.has(spaceId)) {
    console.log(`Connecting to Hugging Face Space: ${spaceId}...`);
    const p = Client.connect(
      spaceId,
      HF_TOKEN ? { token: HF_TOKEN } : undefined
    ).catch((err) => {
      hfClientPromises.delete(spaceId);
      throw err;
    });
    hfClientPromises.set(spaceId, p);
  }
  return hfClientPromises.get(spaceId);
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req, maxBytes = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Upload payload too large (max 25MB).'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8') || '{}'));
      } catch {
        reject(new Error('Invalid JSON request body.'));
      }
    });
    req.on('error', reject);
  });
}

function loadTileAsset(tileImageUrl) {
  if (!tileImageUrl || typeof tileImageUrl !== 'string') return null;
  const relPath = tileImageUrl.replace(/^\//, '');
  const fullPath = path.resolve('public', relPath);
  if (!fullPath.startsWith(PUBLIC_TILES_DIR + path.sep) || !fs.existsSync(fullPath)) return null;
  const ext = path.extname(fullPath).toLowerCase();
  const mimeType = ext === '.png' ? 'image/png' : 'image/jpeg';
  const buffer = fs.readFileSync(fullPath);
  return { mimeType, buffer, base64: buffer.toString('base64') };
}

function extractGradioImageUrl(rawOutput) {
  if (!rawOutput) return null;
  if (typeof rawOutput === 'string') return rawOutput;
  if (Array.isArray(rawOutput) && rawOutput.length > 0) {
    return extractGradioImageUrl(rawOutput[0]);
  }
  if (rawOutput.image) return extractGradioImageUrl(rawOutput.image);
  if (rawOutput.url) return rawOutput.url;
  return null;
}

async function fetchImageAsDataUrl(url, useHfAuth = false) {
  const headers = {};
  if (useHfAuth && HF_TOKEN) headers.Authorization = `Bearer ${HF_TOKEN}`;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(45000) });
  if (!res.ok) throw new Error(`Could not download generated image (HTTP ${res.status})`);
  const mime = res.headers.get('content-type') || 'image/png';
  const buf = Buffer.from(await res.arrayBuffer());
  return `data:${mime};base64,${buf.toString('base64')}`;
}

function formatAiError(err) {
  const parts = [err?.message, err?.title, err?.cause?.message].filter(Boolean);
  const raw = parts.join(' — ') || String(err);
  if (/quota|exceeded|zerogpu|gpu task aborted|rate limit/i.test(raw)) {
    return 'Hugging Face free GPU quota/busy limit hit. Wait a minute or set $env:HF_TOKEN="hf_..." before starting node server.mjs.';
  }
  if (/runtimeerror/i.test(raw) && raw.trim().length < 25) {
    return 'Hugging Face Space returned RuntimeError (free ZeroGPU is busy, out of anonymous quota, or rejected the input size/count). Try again in a minute, or set $env:HF_TOKEN="hf_..." before running node server.mjs.';
  }
  return raw;
}

async function blobToBase64(blob) {
  const buf = Buffer.from(await blob.arrayBuffer());
  return buf.toString('base64');
}

async function runFastQwenImageEdit(blobs, prompt, fallbackPrompt = prompt, preferMaskSpace = false, outSize = null) {
  const attempts = [];

  // When a mask (3rd image) is provided, prioritize linoyts first because it actually
  // accepts all 3 images (prithivMLmods accepts max 2 and would silently drop the mask).
  const orderedSpaces = preferMaskSpace
    ? [...HF_SPACES].sort((a, b) => (a.kind === 'gallery-infer' ? -1 : b.kind === 'gallery-infer' ? 1 : 0))
    : HF_SPACES;

  for (const sp of orderedSpaces) {
    if (sp.kind === 'prithiv-edit') {
      attempts.push({
        ...sp,
        blobs: blobs.slice(0, 2),
        prompt: fallbackPrompt,
        label: `${sp.id} (${sp.lora}, 2-img, ${sp.steps} steps)`,
      });
    } else {
      const w = outSize?.width || sp.size;
      const h = outSize?.height || sp.size;
      if (blobs.length > 2) {
        attempts.push({ ...sp, blobs, prompt, width: w, height: h, label: `${sp.id} (${blobs.length}-img ${w}x${h})` });
      }
      attempts.push({
        ...sp,
        blobs: blobs.slice(0, 2),
        prompt: fallbackPrompt,
        width: w,
        height: h,
        label: `${sp.id} (2-img ${w}x${h})`,
      });
    }
  }

  let lastError = 'All Hugging Face Spaces failed to generate.';
  const triedErrors = [];

  for (const cfg of attempts) {
    try {
      const client = await getHfClient(cfg.id);
      console.log(`  Calling ${cfg.label}...`);

      let imageDataUrl = null;
      if (cfg.kind === 'prithiv-edit') {
        const b64List = await Promise.all(cfg.blobs.map(blobToBase64));
        const result = await client.predict('/edit_image', {
          images_b64_json: JSON.stringify(b64List),
          prompt: cfg.prompt,
          lora_adapter: cfg.lora,
          seed: 0,
          randomize_seed: true,
          guidance_scale: cfg.guidance,
          steps: cfg.steps,
        });
        const payload = result?.data?.[0];
        if (payload?.status === 'blocked') {
          throw new Error(payload.message || 'Prompt blocked by safety filter.');
        }
        if (payload?.status === 'error') {
          throw new Error(payload.message || 'Space returned error status.');
        }
        const rawImg = payload?.image || (typeof payload === 'string' ? payload : '');
        if (!rawImg) throw new Error('Space finished without returning an image.');
        imageDataUrl = rawImg.startsWith('data:') ? rawImg : `data:image/png;base64,${rawImg}`;
      } else {
        const images = cfg.blobs.map((blob) => ({ image: handle_file(blob), caption: null }));
        const result = await client.predict('/infer', {
          images,
          prompt: cfg.prompt,
          seed: 0,
          randomize_seed: true,
          true_guidance_scale: cfg.guidance,
          num_inference_steps: cfg.steps,
          height: cfg.height || cfg.size,
          width: cfg.width || cfg.size,
          rewrite_prompt: cfg.rewrite,
        });

        const outUrl = extractGradioImageUrl(result?.data?.[0]);
        if (!outUrl) throw new Error('Space finished without returning an image.');
        imageDataUrl = outUrl.startsWith('data:')
          ? outUrl
          : await fetchImageAsDataUrl(outUrl, true);
      }

      console.log(`  ✓ Generated via ${cfg.label}`);
      return { imageDataUrl, modelUsed: cfg.id, modeUsed: cfg.label };
    } catch (err) {
      const shortErr = err?.message || String(err);
      console.warn(`  Attempt ${cfg.label} failed:`, shortErr, err?.title || '', err?.stage || '');
      triedErrors.push(`${cfg.id}: ${shortErr}`);
      hfClientPromises.delete(cfg.id);
      lastError = formatAiError(err);
    }
  }

  throw new Error(`${lastError} (Tried ${HF_SPACES.length} Spaces: ${triedErrors.join(' | ')})`);
}

const SURFACE_LABELS = {
  frontWall: 'the front wall surface',
  backWall: 'the back wall surface',
  leftWall: 'the left side wall surface',
  rightWall: 'the right side wall surface',
  floor: 'the floor surface',
  ceiling: 'the ceiling surface',
  wall: 'the main visible wall surface',
  both: 'both the walls and the floor',
  kitchen: 'the kitchen backsplash wall behind the counter',
  elevation: 'the exterior front wall facade of the building',
};

async function handleGenerateSurface(req, res) {
  try {
    const body = await readJsonBody(req);
    const {
      mode = 'apply',
      roomImageBase64,
      roomMimeType = 'image/jpeg',
      maskImageBase64 = '',
      coverageLabel = '',
      targetWidth = 0,
      targetHeight = 0,
      tileImageUrl,
      tileName = 'Selected Tile',
      tileBrand = 'KPTraders Collection',
      tileSize = 'Standard',
      tileFinish = 'Glossy',
      surfaceTarget = 'wall',
      extraNotes = '',
    } = body;

    if (!roomImageBase64) {
      return sendJson(res, 400, { error: 'Please upload a photo of the wall or room first.' });
    }
    const tileAsset = loadTileAsset(tileImageUrl);
    if (!tileAsset) {
      return sendJson(res, 400, { error: 'Could not find the selected tile image on server.' });
    }

    const roomBuf = Buffer.from(roomImageBase64, 'base64');
    const roomBlob = new Blob([roomBuf], { type: roomMimeType });
    const tileBlob = new Blob([tileAsset.buffer], { type: tileAsset.mimeType });
    const targetDesc = coverageLabel || SURFACE_LABELS[surfaceTarget] || SURFACE_LABELS.wall;
    const inputBlobs = [roomBlob, tileBlob];

    if (maskImageBase64) {
      const maskBuf = Buffer.from(maskImageBase64, 'base64');
      inputBlobs.push(new Blob([maskBuf], { type: 'image/png' }));
    }

    const basePrompt =
      mode === 'relight'
        ? `This is a relighting and realism polish task, NOT a redesign. Image 1 already has the EXACT required tiles placed on ${targetDesc}. Do NOT change, replace, repaint, rearrange, or invent any tile pattern, motif, color, or grout line in Image 1. Keep every tile strictly faithful to Image 2 (${tileBrand} - ${tileName}, ${tileSize}, ${tileFinish}), and keep all unpainted walls, trim, switches, sockets, and fixtures sharp and unchanged. ONLY blend natural room lighting, soft shadows, subtle "${tileFinish}" reflections, and crisp seam edges where tiles meet the wall and fixtures. Photorealistic interior photograph. ${extraNotes}`
        : `Keep the exact camera angle, architecture, switches, electrical sockets, trim, shadows, and lighting of Image 1 unchanged. Cover ${targetDesc} of Image 1 completely with realistic neatly aligned ceramic/stone tiles matching the exact color, texture, and pattern of Image 2 (${tileBrand} - ${tileName}, ${tileSize}, ${tileFinish}), with thin straight grout lines and natural "${tileFinish}" light reflection. Ignore any text, logos, grey headers, or sample sinks in Image 2. Photorealistic result. ${extraNotes}`;
    const maskedPrompt = maskImageBase64
      ? `${basePrompt} Image 3 is a black-and-white mask where WHITE marks the exact area to polish/cover with tiles and BLACK marks areas that must remain completely untouched.`
      : basePrompt;

    const snapDim = (n) => Math.max(256, Math.min(1024, Math.round(n / 16) * 16));
    const outSize =
      Number(targetWidth) > 0 && Number(targetHeight) > 0
        ? { width: snapDim(Number(targetWidth)), height: snapDim(Number(targetHeight)) }
        : null;

    console.log(`Generating surface (${mode}, ${surfaceTarget}${maskImageBase64 ? ' + mask' : ''}${outSize ? `, ${outSize.width}x${outSize.height}` : ''})...`);
    const outcome = await runFastQwenImageEdit(inputBlobs, maskedPrompt, basePrompt, Boolean(maskImageBase64), outSize);
    return sendJson(res, 200, outcome);
  } catch (err) {
    console.error('Surface generation error:', err.message);
    return sendJson(res, 502, { error: `AI error: ${err.message}` });
  }
}

async function handleBuildWholeRoom(req, res) {
  try {
    const body = await readJsonBody(req);
    const { surfaces = [], roomType = 'modern bathroom', extraNotes = '' } = body;

    if (!Array.isArray(surfaces) || surfaces.length === 0) {
      return sendJson(res, 400, { error: 'Add at least one tiled surface first.' });
    }

    const refBlobs = [];
    const descriptions = [];

    for (const s of surfaces) {
      descriptions.push(
        `- ${s.label}: ${s.plain ? 'clean painted neutral finish (no tiles)' : `${s.tileName} (${s.tileBrand}, ${s.tileFinish})`}`
      );
      if (refBlobs.length < 3 && !s.plain) {
        if (s.generatedDataUrl && s.generatedDataUrl.startsWith('data:')) {
          const [meta, b64] = s.generatedDataUrl.split(',');
          const mime = (meta.match(/data:([^;]+)/) || [null, 'image/png'])[1];
          refBlobs.push(new Blob([Buffer.from(b64, 'base64')], { type: mime }));
        } else if (s.tileImageUrl) {
          const asset = loadTileAsset(s.tileImageUrl);
          if (asset) refBlobs.push(new Blob([asset.buffer], { type: asset.mimeType }));
        }
      }
    }

    if (refBlobs.length === 0) {
      return sendJson(res, 400, { error: 'Select at least one tile to generate a whole-room shot.' });
    }

    const prompt = `Create ONE wide-angle photorealistic interior renovation photo of a ${roomType} in an Indian home matching the exact tile colors, patterns, and textures in the attached reference images.
Room finishes:
${descriptions.join('\n')}
Keep realistic proportions, crisp thin grout lines, natural soft daylight, subtle glossy reflections, and zero text/labels/watermarks. ${extraNotes}`;

    console.log(`Building whole-room AI photo using ${refBlobs.length} reference image(s)...`);
    const outcome = await runFastQwenImageEdit(refBlobs, prompt);
    return sendJson(res, 200, outcome);
  } catch (err) {
    console.error('Whole-room generation error:', err.message);
    return sendJson(res, 502, { error: `Whole-room AI error: ${err.message}` });
  }
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/api/health') {
    return sendJson(res, 200, {
      ok: true,
      space: HF_SPACE,
      hasHfToken: Boolean(HF_TOKEN),
    });
  }
  if (req.method === 'POST' && req.url === '/api/generate-room') {
    return handleGenerateSurface(req, res);
  }
  if (req.method === 'POST' && req.url === '/api/build-whole-room') {
    return handleBuildWholeRoom(req, res);
  }
  return sendJson(res, 404, { error: 'Not found' });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`KPTraders AI Backend running at http://localhost:${PORT}`);
  console.log(`Failover Spaces: ${HF_SPACES.map((s) => s.id).join(' -> ')}`);
  console.log(`HF_TOKEN: ${HF_TOKEN ? 'Loaded' : 'Anonymous mode'}`);
});