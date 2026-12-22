// Shared by the Node.js examples. Keep API requests separate from storage downloads.
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

export const API_BASE = process.env.SONIC_API_BASE?.replace(/\/$/, '');
const key = process.env.SONIC_API_KEY;

export async function api(url, init = {}) {
  if (!API_BASE || !key) throw new Error('Set SONIC_API_BASE and SONIC_API_KEY. See examples/README.md.');
  if (!url.startsWith(API_BASE + '/')) throw new Error('Unexpected API URL.');
  const response = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, ...init.headers },
    redirect: 'error',
    signal: AbortSignal.timeout(600_000),
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    throw new Error(`HTTP ${response.status}: ${problem.code ?? response.statusText}`);
  }
  return response;
}

export async function upload() {
  const source = process.argv[2];
  if (process.argv.length !== 3 || !source || source === '--help') {
    console.error(`Usage: node ${process.argv[1]} <file.pdf | https://...>`);
    process.exit(source === '--help' ? 0 : 2);
  }
  const remote = /^https?:\/\//i.test(source);
  if (!remote && !/\.pdf$/i.test(source)) throw new Error('Pass a PDF file or HTTP(S) URL.');
  const response = await api(`${API_BASE}/files`, {
    method: 'POST',
    headers: { 'Content-Type': remote ? 'application/json' : 'application/pdf' },
    body: remote ? JSON.stringify({ url: source }) : await readFile(source),
  });
  const file = await response.json();
  console.error(`Uploaded ${file.file_id}`);
  await waitFor(`/files/${file.file_id}`, 'available');
  return file.file_id;
}

export async function runJob(path, request) {
  // Only submit once. If polling stops, use the printed ID to look up the Job.
  const response = await api(API_BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  const receipt = await response.json();
  console.error(`Accepted ${receipt.job_id}`);
  return waitFor(`/jobs/${receipt.job_id}`, 'succeeded');
}

async function waitFor(path, target) {
  for (let attempt = 0; attempt < 300; attempt++) {
    const item = await (await api(API_BASE + path)).json();
    if (item.state === target) return item;
    if (item.state === 'rejected') throw new Error(`File rejected: ${item.rejection}`);
    if (item.state === 'failed') throw new Error(`${item.failure.code}: ${item.failure.message}`);
    if (item.state === 'cancelled') throw new Error('Job cancelled');
    await sleep(2000);
  }
  throw new Error(`Stopped polling. Check GET ${path} before resubmitting.`);
}
