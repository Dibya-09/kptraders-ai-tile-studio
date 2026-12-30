import { Client } from '@gradio/client';

const SPACES = [
  'Qwen/Qwen-Image-Edit-2511',
  'linoyts/Qwen-Image-Edit-2511-Fast',
  'Qwen/Qwen-Image-Edit-2509',
];

const token = process.env.HF_TOKEN || undefined;

for (const spaceId of SPACES) {
  console.log(`\n=== Checking ${spaceId} ===`);
  try {
    const client = await Client.connect(spaceId, token ? { token } : undefined);
    const api = await client.view_api();
    console.log(JSON.stringify(api, null, 2).slice(0, 3000));
    break;
  } catch (err) {
    console.log(`Could not connect: ${err.message}`);
  }
}
