import { Client } from '@gradio/client';
const token = process.env.HF_TOKEN || undefined;
console.log('HF_TOKEN loaded?', Boolean(token));
const c = await Client.connect('linoyts/Qwen-Image-Edit-2511-Fast', token ? { token } : undefined);
const api = await c.view_api();
console.log(JSON.stringify(api.named_endpoints['/infer'].parameters, null, 2));
