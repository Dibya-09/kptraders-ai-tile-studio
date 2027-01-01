import {
  loadTileAsset,
  parseJsonBody,
  runFastQwenImageEdit,
  sendJson,
} from './_aiBackend.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Method not allowed' });
  }

  try {
    const body = await parseJsonBody(req);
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
          const asset = await loadTileAsset(s.tileImageUrl, req);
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

    const outcome = await runFastQwenImageEdit(refBlobs, prompt);
    return sendJson(res, 200, outcome);
  } catch (err) {
    return sendJson(res, 502, { error: `Whole-room AI error: ${err.message}` });
  }
}
