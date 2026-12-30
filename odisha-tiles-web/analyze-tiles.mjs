 // Timeout-safe, resumable Gemini Vision analyzer (saves after every batch of 5 tiles)
import * as fs from 'node:fs';
import * as path from 'node:path';

const API_KEY = process.env.GEMINI_API_KEY;
if (!API_KEY) {
  console.error('Missing GEMINI_API_KEY! Run in PowerShell: $env:GEMINI_API_KEY="YOUR_KEY"');
  process.exit(1);
}

const CATALOGUE_FILE = 'src/data/generatedCatalogue.js';
const PROGRESS_FILE = 'ai-progress.json';
const BATCH_SIZE = 5;
const REQUEST_TIMEOUT_MS = 45000;

const rawFile = fs.readFileSync(CATALOGUE_FILE, 'utf-8');
const tiles = JSON.parse(rawFile.slice(rawFile.indexOf('['), rawFile.lastIndexOf(']') + 1));

// Load saved progress so re-running skips already-analyzed tiles
const progress = fs.existsSync(PROGRESS_FILE)
  ? JSON.parse(fs.readFileSync(PROGRESS_FILE, 'utf-8'))
  : {};

const VALID_CATEGORIES = new Set([
  'wall',
  'bathroom',
  'kitchen',
  'temple',
  'elevation',
  'floor',
  'parking',
  'marble',
]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function saveOutputs() {
  fs.writeFileSync(PROGRESS_FILE, JSON.stringify(progress, null, 2), 'utf-8');

  const finalTiles = [];
  for (const tile of tiles) {
    const info = progress[tile.id];
    if (!info) {
      finalTiles.push(tile);
      continue;
    }
    if (info.isCoverOrLogoPage) continue;
    finalTiles.push({
      ...tile,
      brand: info.brand || tile.brand,
      category: VALID_CATEGORIES.has(info.category) ? info.category : tile.category,
      name: info.name || tile.name,
      finish: info.finish || tile.finish,
    });
  }

  const jsContent =
    `// AI-analyzed & segmented tile catalogue (brand, room category, finish — no prices)\n` +
    `export const PDF_TILES = ${JSON.stringify(finalTiles, null, 2)};\n`;
  fs.writeFileSync(CATALOGUE_FILE, jsContent, 'utf-8');
}

async function getFlashModelCandidates() {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models?key=${API_KEY}`,
    { signal: AbortSignal.timeout(20000) }
  );
  if (!res.ok) {
    throw new Error(`Could not list Gemini models (HTTP ${res.status}). Check your API key.`);
  }
  const data = await res.json();

  const models = (data.models || [])
    .filter((m) => {
      const n = (m.name || '').toLowerCase();
      const methods = m.supportedGenerationMethods || [];
      return (
        methods.includes('generateContent') &&
        n.includes('gemini-') &&
        n.includes('flash') &&
        !n.includes('gemini-2.5-flash') &&
        !n.includes('omni') &&
        !n.includes('tts') &&
        !n.includes('audio') &&
        !n.includes('image') &&
        !n.includes('live') &&
        !n.includes('robotics')
      );
    })
    .map((m) => m.name);

  models.sort((a, b) => {
    const score = (name) => {
      let s = 0;
      if (/gemini-[\d.]+-flash$/.test(name)) s += 100;
      if (name.includes('flash-lite')) s += 90;
      if (name.includes('preview')) s -= 20;
      const ver = parseFloat((name.match(/gemini-([\d.]+)/) || [0, 0])[1]) || 0;
      return s + ver;
    };
    return score(b) - score(a);
  });

  return models;
}

function parseJsonArraySafely(rawText) {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const start = cleaned.indexOf('[');
  const end = cleaned.lastIndexOf(']');
  if (start === -1 || end === -1) return null;
  return JSON.parse(cleaned.slice(start, end + 1));
}

async function analyzeBatch(batch, modelList) {
  const parts = [
    {
      text: `You are analyzing images extracted from Indian tile catalogues.
For EACH tile image labeled with its Tile ID below, return ONLY a JSON ARRAY with one object per Tile ID using these exact keys:
[
  {
    "id": "exact Tile ID provided",
    "brand": "Brand visible on tile/layout or keep existing brand if none visible",
    "category": "One of: wall, bathroom, kitchen, temple, elevation, floor, parking, marble. Hints: sink/tub/shower/fish -> bathroom; stove/cups/fruits/spices/counter -> kitchen; Om/Swastik/Ganesh/diya/pooja -> temple; exterior brick/stone facade/outdoor cladding -> elevation; 600x600 square polished slab/tile -> floor; heavy outdoor grid/matte -> parking; natural veined slab -> marble; otherwise wall",
    "name": "Short attractive design name + any visible SKU code (3 to 6 words, NO price)",
    "finish": "One of: High Glossy, Glossy-Matt Punch, Double Charge Gloss, Natural Matte, Mirror Polish, 3D Carved Finish, Satin",
    "isCoverOrLogoPage": true if ONLY a company cover/contact/index page with no tile design, else false
  }
]`,
    },
  ];

  for (const tile of batch) {
    const imgPath = path.join('public', tile.imageUrl.replace(/^\//, ''));
    if (!fs.existsSync(imgPath)) continue;
    const base64Img = fs.readFileSync(imgPath).toString('base64');
    parts.push({ text: `Tile ID: ${tile.id} (Current brand: ${tile.brand})` });
    parts.push({ inlineData: { mimeType: 'image/jpeg', data: base64Img } });
  }

  for (const modelPath of modelList) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/${modelPath}:generateContent?key=${API_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: { responseMimeType: 'application/json' },
          }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        }
      );

      if (res.status === 429 || res.status === 404 || res.status === 503) {
        console.log(`  ${modelPath} returned ${res.status}, trying next model...`);
        continue;
      }

      if (!res.ok) {
        console.log(`  ${modelPath} returned HTTP ${res.status}, trying next model...`);
        continue;
      }

      const data = await res.json();
      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) continue;

      const results = parseJsonArraySafely(rawText);
      if (!Array.isArray(results) || results.length === 0) continue;

      const byId = new Map(results.map((r) => [r.id, r]));
      return { modelUsed: modelPath, byId };
    } catch (err) {
      console.log(`  ${modelPath} timed out/failed (${err.name}), trying next model...`);
    }
  }

  return null;
}

const modelList = await getFlashModelCandidates();
console.log('Flash models ready:', modelList);

const pending = tiles.filter((t) => !progress[t.id]);
console.log(`Total tiles: ${tiles.length} | Already done: ${tiles.length - pending.length} | Remaining: ${pending.length}\n`);

for (let i = 0; i < pending.length; i += BATCH_SIZE) {
  const batch = pending.slice(i, i + BATCH_SIZE);
  const batchNum = Math.floor(i / BATCH_SIZE) + 1;
  const totalBatches = Math.ceil(pending.length / BATCH_SIZE);
  console.log(`Batch ${batchNum}/${totalBatches} (${batch.length} tiles)...`);

  let outcome = await analyzeBatch(batch, modelList);
  if (!outcome) {
    console.log('  All models busy — waiting 15s and retrying this batch...');
    await sleep(15000);
    outcome = await analyzeBatch(batch, modelList);
  }

  if (!outcome) {
    console.log('  Skipping batch for now (saved progress is safe — re-run later to finish these).');
    continue;
  }

  console.log(`  ✓ Analyzed via ${outcome.modelUsed}`);
  for (const tile of batch) {
    const info = outcome.byId.get(tile.id);
    if (!info) continue;
    progress[tile.id] = info;
    if (info.isCoverOrLogoPage) {
      console.log(`    - Skipped cover: ${tile.id}`);
    } else {
      console.log(`    - [${(info.category || tile.category).toUpperCase()}] ${info.brand || tile.brand} | ${info.name}`);
    }
  }

  saveOutputs();
  await sleep(1500);
}

saveOutputs();
const remainingCount = tiles.filter((t) => !progress[t.id]).length;
console.log(`\nFinished! Progress saved to ${CATALOGUE_FILE} (remaining unanalyzed: ${remainingCount}).`);