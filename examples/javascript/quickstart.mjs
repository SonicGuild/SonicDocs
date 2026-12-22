// Run from examples/ with: node javascript/quickstart.mjs invoice.pdf
import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { API_BASE, api, runJob, upload } from './client.mjs';

const output = process.env.SONIC_OUTPUT_DIR || 'sonic-output';

const fileId = await upload();
const job = await runJob('/parse', {
  file_id: fileId,
  profile: 'sonic-flash',
  export: ['txt', 'json'],
});

// The manifest lists the available Results. Each one has its own signed download URL.
const path = `${API_BASE}/jobs/${job.job_id}/results`;
const { results } = await (await api(path)).json();
await mkdir(output, { recursive: true });
for (const name of ['document.txt', 'document.json']) {
  if (!results[name]) throw new Error(`Missing Result: ${name}`);
  const { url } = await (await api(`${path}/${name}`)).json();
  // Use a separate request so the API key stays off storage requests.
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`Download failed: HTTP ${response.status}`);
  await pipeline(response.body, createWriteStream(join(output, name)));
  console.log(`Saved ${join(output, name)}`);
}
