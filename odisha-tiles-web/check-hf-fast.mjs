import { Client } from '@gradio/client';
const token = process.env.HF_TOKEN || undefined;
const FAST_SPACES = [
  'linoyts/Qwen-Image-Edit-2511-Fast',
  'multimodalart/Qwen-Image-Edit-Fast',
  'Qwen/Qwen-Image-Edit-2509',
  'zerogpu-aoti/Qwen-Image-Edit-Multi-Image',
];
for (const id of FAST_SPACES) {
  console.log(`\n=== ${id} ===`);
  try {
    const c = await Client.connect(id, token ? { token } : undefined);
    const api = await c.view_api();
    for (const [epName, ep] of Object.entries(api.named_endpoints)) {
      console.log(epName, '=>', ep.parameters.map(p => `${p.parameter_name}:${p.component}`).join(', '));
    }
  } catch (e) {
    console.log('Error:', e.message);
  }
}
