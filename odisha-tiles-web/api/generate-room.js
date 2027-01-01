import {
  SURFACE_LABELS,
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
    const tileAsset = await loadTileAsset(tileImageUrl, req);
    if (!tileAsset) {
      return sendJson(res, 400, { error: 'Could not load the selected tile image.' });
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

    const outcome = await runFastQwenImageEdit(inputBlobs, maskedPrompt, basePrompt, Boolean(maskImageBase64), outSize);
    return sendJson(res, 200, outcome);
  } catch (err) {
    return sendJson(res, 502, { error: `AI error: ${err.message}` });
  }
}
