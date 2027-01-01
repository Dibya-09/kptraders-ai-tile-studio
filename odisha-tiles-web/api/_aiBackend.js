// Shared Hugging Face ZeroGPU proxy helpers for Vercel Serverless Functions
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Client, handle_file } from '@gradio/client';

export const HF_SPACES = [
  { id: 'prithivMLmods/Qwen-Image-Edit-2511-LoRAs-Fast', kind: 'prithiv-edit', lora: 'Anything2Real', guidance: 1.0, steps: 4 },
  { id: 'linoyts/Qwen-Image-Edit-2511-Fast', kind: 'gallery-infer', guidance: 1, steps: 4, size: 768, rewrite: false },
];

const hfClientPromises = new Map();

function getHfToken() {
  return (process.env.HF_TOKEN || '').trim();
}

export function getPrimarySpace() {
  return HF_SPACES[0].id;
}

export function hasHfToken() {
  return Boolean(getHfToken());
}

async function getHfClient(spaceId) {
  const token = getHfToken();
  const cacheKey = `${spaceId}:${token ? 'auth' : 'anon'}`;
  if (!hfClientPromises.has(cacheKey)) {
    const p = Client.connect(spaceId, token ? { token } : undefined).catch((err) => {
      hfClientPromises.delete(cacheKey);
      throw err;
    });
    hfClientPromises.set(cacheKey, p);
  }
  return hfClientPromises.get(cacheKey);
}

export function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(payload));
}

export async function parseJsonBody(req, maxBytes = 10 * 1024 * 1024) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body;
  }
  if (typeof req.body === 'string') {
    return JSON.parse(req.body || '{}');
  }
  if (Buffer.isBuffer(req.body)) {
    return JSON.parse(req.body.toString('utf-8') || '{}');
  }
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Upload payload too large.'));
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

function sanitizeTilePath(tileImageUrl) {
  if (!tileImageUrl || typeof tileImageUrl !== 'string') return null;
  if (!tileImageUrl.startsWith('/tiles/') || tileImageUrl.includes('..') || tileImageUrl.includes('\\')) {
    return null;
  }
  const clean = tileImageUrl.split('?')[0].split('#')[0];
  const ext = path.extname(clean).toLowerCase();
  if (!['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) return null;
  return { clean, ext };
}

export async function loadTileAsset(tileImageUrl, req) {
  const safe = sanitizeTilePath(tileImageUrl);
  if (!safe) return null;

  const mimeType =
    safe.ext === '.png' ? 'image/png' : safe.ext === '.webp' ? 'image/webp' : 'image/jpeg';

  // 1. Try local disk (when running locally or bundled)
  const tilesRoot = path.resolve(process.cwd(), 'public', 'tiles');
  const fullPath = path.resolve(process.cwd(), 'public', safe.clean.replace(/^\//, ''));
  if (fullPath.startsWith(tilesRoot + path.sep) && fs.existsSync(fullPath)) {
    const buffer = fs.readFileSync(fullPath);
    return { mimeType, buffer };
  }

  // 2. Fallback: fetch from the same Vercel deployment CDN
  const rawHost = process.env.VERCEL_URL || req?.headers?.['x-forwarded-host'] || req?.headers?.host || '';
  const host = String(rawHost).replace(/^https?:\/\//, '').split('/')[0];
  if (!host || !/^[a-zA-Z0-9.-]+(:\d+)?$/.test(host)) return null;

  const proto = host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https';
  const assetUrl = `${proto}://${host}${safe.clean}`;
  const resp = await fetch(assetUrl, { signal: AbortSignal.timeout(15000) });
  if (!resp.ok) return null;
  const buffer = Buffer.from(await resp.arrayBuffer());
  return { mimeType: resp.headers.get('content-type') || mimeType, buffer };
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
  const token = getHfToken();
  const headers = {};
  if (useHfAuth && token) headers.Authorization = `Bearer ${token}`;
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
    return 'Hugging Face free GPU quota/busy limit hit. Wait a moment or add HF_TOKEN in Vercel Environment Variables for higher quota.';
  }
  if (/runtimeerror/i.test(raw) && raw.trim().length < 25) {
    return 'Hugging Face Space returned RuntimeError (free ZeroGPU is busy or out of quota). Please retry in a minute.';
  }
  return raw;
}

async function blobToBase64(blob) {
  const buf = Buffer.from(await blob.arrayBuffer());
  return buf.toString('base64');
}

export async function runFastQwenImageEdit(blobs, prompt, fallbackPrompt = prompt, preferMaskSpace = false, outSize = null) {
  const attempts = [];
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

      return { imageDataUrl, modelUsed: cfg.id, modeUsed: cfg.label };
    } catch (err) {
      const shortErr = err?.message || String(err);
      triedErrors.push(`${cfg.id}: ${shortErr}`);
      hfClientPromises.clear();
      lastError = formatAiError(err);
    }
  }

  throw new Error(`${lastError} (Tried ${HF_SPACES.length} Spaces: ${triedErrors.join(' | ')})`);
}

export const SURFACE_LABELS = {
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
