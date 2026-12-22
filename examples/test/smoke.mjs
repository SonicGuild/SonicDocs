// Run the actual scripts against a loopback API and signed storage URLs.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

const cwd = join(import.meta.dirname, '..');
const invoice = await readFile(join(cwd, 'invoice.pdf'));
const key = 'offline-test-key';
const source = 'https://example.invalid/sample.pdf';
const files = { 'document.txt': 'INV-1042', 'document.json': '{"pages":[]}' };

async function run(t, command, script, operation, input) {
  const output = await mkdtemp(join(tmpdir(), 'sonicdocs-'));
  t.after(() => rm(output, { recursive: true, force: true }));

  const job = { job_id: 'job_example1', state: 'succeeded' };
  if (operation === 'classify') {
    job.classify = { classification: { result: { category: 'other' }, response_confidence: null } };
  }
  if (operation === 'extract') {
    job.extract = { result: { invoice_number: { value: 'INV-1042', citations: [] } }, usage: { num_pages: 1 } };
  }

  const calls = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const route = `${req.method} ${req.url}`;
    calls.push({ route, auth: req.headers.authorization, body: Buffer.concat(chunks) });
    const reply = (status, data) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
    switch (route) {
      case 'POST /v1/files': return reply(201, { file_id: 'file_example1', state: 'inspecting' });
      case 'GET /v1/files/file_example1': return reply(200, { file_id: 'file_example1', state: 'available' });
      case `POST /v1/${operation}`: return reply(202, { job_id: job.job_id, state: 'accepted' });
      case 'GET /v1/jobs/job_example1': return reply(200, job);
      case 'GET /v1/jobs/job_example1/results': return reply(200, { results: { 'document.txt': {}, 'document.json': {} } });
    }
    for (const [name, data] of Object.entries(files)) {
      if (route === `GET /v1/jobs/job_example1/results/${name}`) {
        return reply(200, { url: `${origin}/storage/${name}?signature=example` });
      }
      if (route === `GET /storage/${name}?signature=example`) return res.end(data);
    }
    reply(404, { code: 'unexpected_request' });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const { stdout, stderr } = await promisify(execFile)(command, [script, input], {
    cwd, timeout: 15_000,
    env: {
      PATH: process.env.PATH, PYTHONDONTWRITEBYTECODE: '1', NO_PROXY: '127.0.0.1',
      SONIC_API_KEY: key, SONIC_API_BASE: origin + '/v1', SONIC_OUTPUT_DIR: output,
    },
  });

  assert.ok(!(stdout + stderr).includes(key), 'API key logged by example');
  for (const { route, auth } of calls) {
    assert.equal(auth, route.startsWith('GET /storage/') ? undefined : `Bearer ${key}`, route);
  }
  assert.deepEqual(calls.slice(0, 4).map(c => c.route), [
    'POST /v1/files', 'GET /v1/files/file_example1', `POST /v1/${operation}`, 'GET /v1/jobs/job_example1',
  ]);
  if (input === source) assert.deepEqual(JSON.parse(calls[0].body), { url: source });
  else assert.deepEqual(calls[0].body, invoice);
  assert.equal(JSON.parse(calls[2].body).file_id, 'file_example1');
  if (operation === 'classify') assert.equal(stdout.trim(), 'other: send to review');
  if (operation === 'extract') assert.deepEqual(JSON.parse(stdout), job.extract);
  if (operation === 'parse') {
    for (const [name, data] of Object.entries(files)) assert.equal(await readFile(join(output, name), 'utf8'), data);
  }
}

for (const [command, dir, ext] of [['bash', 'curl', 'sh'], [process.execPath, 'javascript', 'mjs'], ['python3', 'python', 'py']]) {
  for (const operation of ['parse', 'classify', 'extract']) {
    const script = `${dir}/${operation === 'parse' ? 'quickstart' : operation}.${ext}`;
    test(script, t => run(t, command, script, operation, 'invoice.pdf'));
    if (operation === 'parse') test(`${script} URL import`, t => run(t, command, script, operation, source));
  }
}
