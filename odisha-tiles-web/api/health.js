import { getPrimarySpace, hasHfToken, sendJson } from './_aiBackend.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return sendJson(res, 405, { error: 'Method not allowed' });
  }
  return sendJson(res, 200, {
    ok: true,
    runtime: 'vercel-serverless',
    space: getPrimarySpace(),
    hasHfToken: hasHfToken(),
  });
}
