// Packs the built package, installs it as a user would, and drives it with a real MCP client over
// stdio against the stand-in.
import { createServer as createHttpServer } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, truncate, writeFile } from 'node:fs/promises';
import { type AddressInfo, createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { FILE_ID, fixture, JOB_ID, startStandIn } from './stand-in.ts';

const run = promisify(execFile);
const packageRoot = fileURLToPath(new URL('..', import.meta.url));
const KEY = `sd_test_${'a1b2c3d4'.repeat(6)}`;
const WRONG_KEY = `sd_wrong_${'f9e8d7c6'.repeat(6)}`;
// Not valid UTF-8, so any text decoding on the way would change the bytes.
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n%'), Buffer.from([0xe2, 0xe3, 0xcf, 0xd3, 0x00, 0xff]), Buffer.from('\n%%EOF\n')]);

let work: string;
let bin: string;
let pdfPath: string;
let standIn: Awaited<ReturnType<typeof startStandIn>>;
const clients: Client[] = [];

async function connect(apiKey: string, apiUrl = standIn.url) {
  const transport = new StdioClientTransport({
    command: bin,
    env: { PATH: process.env.PATH ?? '', SONICDOCS_API_URL: apiUrl, SONICDOCS_API_KEY: apiKey },
    stderr: 'pipe',
  });
  const log: string[] = [];
  transport.stderr?.on('data', (chunk) => log.push(String(chunk)));
  const client = new Client({ name: 'sonicdocs-mcp-test', version: '0.0.0' });
  await client.connect(transport);
  clients.push(client);

  const outputs: string[] = [];
  async function use(name: string, args: Record<string, unknown>) {
    const result = await client.callTool({ name, arguments: args });
    outputs.push(JSON.stringify(result));
    const text = result.content.map((block) => (block.type === 'text' ? block.text : ''));
    return { isError: result.isError === true, body: text[0] ?? '' };
  }
  return { client, use, outputs, log: () => log.join('') };
}

/**
 * A server that reads the request's head, then leaves the socket to `answer`. Node's HTTP server
 * would answer `Expect: 100-continue` by itself, so this one speaks HTTP over TCP.
 */
async function rawServer(answer: (socket: Socket, head: string, received: () => Buffer) => void) {
  const sockets: Socket[] = [];
  const server = createServer((socket) => {
    sockets.push(socket);
    let data: Buffer = Buffer.alloc(0);
    let answered = false;
    socket.on('error', () => {});
    socket.on('data', (chunk) => {
      data = Buffer.concat([data, chunk as Buffer]);
      const end = data.indexOf('\r\n\r\n');
      if (answered || end < 0) return;
      answered = true;
      answer(socket, data.subarray(0, end).toString(), () => data.subarray(end + 4));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => {
      sockets.forEach((socket) => socket.destroy());
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

const reply = (status: string, body: string, headers = '') =>
  `HTTP/1.1 ${status}\r\n${headers}content-length: ${Buffer.byteLength(body)}\r\nconnection: close\r\n\r\n${body}`;

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'sonicdocs-mcp-'));
  await run('npm', ['pack', '--pack-destination', work], { cwd: packageRoot });
  const [tarball] = (await readdir(work)).filter((name) => name.endsWith('.tgz'));
  const prefix = join(work, 'install');
  await run('npm', ['install', '--global', '--prefix', prefix, '--prefer-offline', join(work, tarball!)], { cwd: work });
  bin = join(prefix, 'bin', 'sonicdocs-mcp');
  pdfPath = join(work, 'scan.pdf');
  await writeFile(pdfPath, PDF);
  standIn = await startStandIn(KEY, PDF);
}, 120_000);

afterAll(async () => {
  await Promise.all(clients.map((client) => client.close()));
  await standIn?.close();
  await rm(work, { recursive: true, force: true });
});

describe('the installed package', () => {
  it("lists one tool for each of the contract's operations, with its parameters", async () => {
    const contract = parse(await readFile(join(packageRoot, 'spec/openapi.yaml'), 'utf8'));
    const operationIds = Object.values<Record<string, { operationId?: string }>>(contract.paths)
      .flatMap((item) => Object.values(item).map((operation) => operation.operationId))
      .filter(Boolean);
    const { client } = await connect(KEY);
    const { tools } = await client.listTools();

    expect(tools.map((tool) => tool.name).sort()).toEqual(operationIds.sort());
    const inputs = Object.fromEntries(tools.map((tool) => [tool.name, Object.keys(tool.inputSchema.properties ?? {})]));
    expect(inputs).toEqual({
      uploadFile: ['file_path', 'url'],
      getFile: ['file_id'],
      createParseJob: ['file_id', 'chunk_pages', 'profile', 'result_destination', 'export', 'bates'],
      createClassifyJob: ['file_id', 'classification_schema'],
      createExtractJob: ['file_id', 'input', 'instructions', 'settings', 'parsing'],
      createRedactJob: ['file_id', 'input', 'mode', 'policy', 'settings', 'parsing', 'result_destination'],
      applyRedactJob: ['proposal_job_id', 'file_id', 'reject_ids', 'approve_ids', 'override_labels', 'add_boxes', 'settings', 'result_destination'],
      createBatesJob: ['files', 'sequence_id', 'stamp', 'output', 'result_destination'],
      listBatesSequences: ['include_archived'],
      createBatesSequence: ['name', 'prefix', 'suffix', 'digits', 'next_number', 'default_stamp'],
      getBatesSequence: ['sequence_id'],
      updateBatesSequence: ['sequence_id', 'name', 'next_number', 'allow_overlap', 'default_stamp', 'archived'],
      listJobs: ['file_id', 'limit', 'cursor'],
      getJob: ['job_id'],
      cancelJob: ['job_id'],
      deleteJob: ['job_id'],
      listResults: ['job_id'],
      getResult: ['job_id', 'result_name', 'preview'],
      listJobPages: ['job_id', 'from', 'limit'],
      getUsage: ['period'],
      getUsageRange: ['start_date', 'end_date'],
      listUsageJobs: ['start_date', 'end_date', 'cursor'],
      listWebhooks: [],
      createWebhook: ['url', 'description', 'event_types', 'enabled'],
      getWebhook: ['webhook_id'],
      updateWebhook: ['webhook_id', 'url', 'description', 'event_types', 'enabled'],
      deleteWebhook: ['webhook_id'],
      rotateWebhookSecret: ['webhook_id'],
      testWebhook: ['webhook_id'],
      listWebhookDeliveries: ['webhook_id', 'limit', 'cursor'],
      replayWebhookDelivery: ['webhook_id', 'delivery_id'],
    });
    const parseSchema = tools.find((tool) => tool.name === 'createParseJob')!.inputSchema;
    expect(parseSchema.required).toEqual(['file_id']);
    expect(parseSchema.properties?.chunk_pages).toMatchObject(contract.components.schemas.ParseRequest.properties.chunk_pages);
    expect(parseSchema.properties?.export).toMatchObject({
      type: 'array',
      items: { enum: ['txt', 'json', 'markdown'] },
    });
    const parseDescription = tools.find((tool) => tool.name === 'createParseJob')!.description!;
    expect(parseDescription).toContain('document.md');
    expect(parseDescription).toContain('blocks');
    const listResultsDescription = tools.find((tool) => tool.name === 'listResults')!.description!;
    expect(listResultsDescription).toContain('document.md');
    expect(listResultsDescription).toContain('blocks');
    const getResultTool = tools.find((tool) => tool.name === 'getResult')!;
    expect(getResultTool.description).toContain('document.md');
    expect(getResultTool.description).toContain('blocks');
    expect(getResultTool.inputSchema.properties?.result_name).toMatchObject({
      enum: [
        'document.txt',
        'document.json',
        'document.md',
        'document.pdf',
        'bates-log.csv',
        'bates-manifest.json',
        'production.zip',
        'production.dat',
        'production.opt',
        'redacted.pdf',
        'redaction_report.json',
        'exemption_log.csv',
        'redacted.txt',
        'redacted.json',
        'proposal.json',
      ],
    });
    const getFileDescription = tools.find((tool) => tool.name === 'getFile')!.description!;
    expect(getFileDescription).toContain('storage_retry');
    expect(getFileDescription).toContain('storage_unavailable');
    expect(JSON.stringify(tools)).not.toContain(KEY);
  });

  it('sends lifecycle tools without a body and marks them as destructive and repeat-safe', async () => {
    const { client, use } = await connect(KEY);
    const { tools } = await client.listTools();
    for (const name of ['cancelJob', 'deleteJob']) {
      expect(tools.find((tool) => tool.name === name)?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: true });
      const result = await use(name, { job_id: JOB_ID });
      expect(result.isError, result.body).toBe(false);
      expect(standIn.seen.at(-1)?.body.length).toBe(0);
    }
  });

  it('warns clients before updates, deletion or invalidating a signing secret', async () => {
    const { client } = await connect(KEY);
    const { tools } = await client.listTools();
    for (const name of ['updateBatesSequence', 'updateWebhook', 'deleteWebhook', 'rotateWebhookSecret']) {
      expect(tools.find((tool) => tool.name === name)?.annotations).toMatchObject({
        readOnlyHint: false, destructiveHint: true, idempotentHint: name === 'deleteWebhook',
      });
    }
  });

  it('encodes list filters as query parameters', async () => {
    const { use } = await connect(KEY);
    const result = await use('listJobs', { file_id: FILE_ID, limit: 2, cursor: 'next' });
    expect(result.isError, result.body).toBe(false);
    expect(standIn.seen.at(-1)?.route).toBe(`GET /v1/jobs?file_id=${FILE_ID}&limit=2&cursor=next`);
  });

  it('streams a large local PDF in parallel and returns just the final File', async () => {
    const path = join(work, 'parts.pdf');
    await writeFile(path, PDF);
    await truncate(path, 32_000_003);
    const id = 'a'.repeat(32);
    const parts: unknown[] = [];
    const server = createHttpServer(async (req, res) => {
      let size = 0;
      for await (const chunk of req) size += chunk.length;
      const range = req.headers['content-range'];
      parts.push([range, req.headers['upload-id'], size]);
      if (!size) res.writeHead(202).end(JSON.stringify({ upload_id: id, next_offset: 0 }));
      else if (parts.length === 2) res.writeHead(202).end(JSON.stringify({ upload_id: id, next_offset: size === 3 ? 32_000_003 : size }));
      else res.writeHead(201).end(JSON.stringify({ file_id: FILE_ID, bytes: 32_000_003 }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const { use } = await connect(KEY, `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
      const result = await use('uploadFile', { file_path: path });
      expect(JSON.parse(result.body)).toEqual({ file_id: FILE_ID, bytes: 32_000_003 });
      expect(parts[0]).toEqual(['bytes */32000003', undefined, 0]);
      expect(parts.slice(1).sort()).toEqual([['bytes 0-31999999/32000003', id, 32_000_000], ['bytes 32000000-32000002/32000003', id, 3]]);
    } finally {
      server.close();
    }
  });

  it('passes URL imports to the API and refuses ambiguous inputs', async () => {
    const { use } = await connect(KEY);
    const url = 'https://example.com/document.pdf?signature=opaque';
    const result = await use('uploadFile', {url});
    expect(result.isError, result.body).toBe(false);
    expect(JSON.parse(standIn.seen.at(-1)!.body.toString())).toEqual({url});
    expect(standIn.seen.at(-1)!.headers['content-type']).toBe('application/json');
    const invalid = await use('uploadFile', {url, file_path: pdfPath});
    expect(invalid.isError).toBe(true);
  });

  it('submits Extract instructions unchanged and rejects ambiguous source inputs', async () => {
    const { use } = await connect(KEY);
    const body = { input: [`jobid://${JOB_ID}`], instructions: { schema: {type: 'object', properties: {total: {type: 'number'}}} }, settings: {citations: {enabled: true}} };
    const result = await use('createExtractJob', body);
    expect(result.isError, result.body).toBe(false);
    expect(standIn.seen.at(-1)?.route).toBe('POST /v1/extract');
    expect(JSON.parse(standIn.seen.at(-1)!.body.toString())).toEqual(body);
    const invalid = await use('createExtractJob', {...body, file_id: FILE_ID});
    expect(invalid.isError).toBe(true);
  });

  it('takes a PDF from upload to both Results', async () => {
    const { use, outputs, log } = await connect(KEY);
    const ok = async (name: string, args: Record<string, unknown>) => {
      const result = await use(name, args);
      expect(result.isError, result.body).toBe(false);
      return result.body;
    };

    const uploaded = await ok('uploadFile', { file_path: pdfPath });
    expect(JSON.parse(uploaded)).toMatchObject({ file_id: FILE_ID, state: 'inspecting' });
    expect(standIn.seen.at(-1)!.body.equals(PDF)).toBe(true);
    expect(standIn.seen.at(-1)!.headers).toMatchObject({
      authorization: `Bearer ${KEY}`,
      'content-type': 'application/pdf',
      'content-length': String(PDF.length),
    });

    expect(JSON.parse(await ok('getFile', { file_id: FILE_ID })).state).toBe('inspecting');
    expect(JSON.parse(await ok('getFile', { file_id: FILE_ID })).state).toBe('available');

    const request = { ...JSON.parse(fixture('parse-request.json')) };
    const early = await use('createParseJob', request);
    expect(early.isError).toBe(true);
    expect(JSON.parse(early.body)).toMatchObject({ http_status: 409, retry_after_seconds: 2, problem: { code: 'file_not_ready' } });
    expect(JSON.parse(await ok('createParseJob', request))).toMatchObject({ job_id: JOB_ID, state: 'accepted' });
    expect(JSON.parse(standIn.seen.at(-1)!.body.toString())).toEqual(JSON.parse(fixture('parse-request.json')));

    expect(JSON.parse(await ok('getJob', { job_id: JOB_ID })).state).toBe('processing');
    expect(JSON.parse(await ok('getJob', { job_id: JOB_ID })).state).toBe('succeeded');

    const results = JSON.parse(await ok('listResults', { job_id: JOB_ID }));
    expect(Object.keys(results.results)).toEqual(['document.txt', 'document.json']);
    expect(JSON.parse(await ok('getResult', { job_id: JOB_ID, result_name: 'document.txt' }))).toMatchObject({media_type: 'text/plain', url: expect.stringContaining('store.example')});
    expect(JSON.parse(await ok('getResult', { job_id: JOB_ID, result_name: 'document.json' }))).toMatchObject({media_type: 'application/json', url: expect.stringContaining('store.example')});
    expect(JSON.parse(await ok('getResult', { job_id: JOB_ID, result_name: 'document.md' }))).toMatchObject({media_type: 'text/markdown', url: expect.stringContaining('store.example')});

    const markdownParse = JSON.parse(fixture('parse-request-markdown.json'));
    expect(JSON.parse(await ok('createParseJob', markdownParse))).toMatchObject({ job_id: JOB_ID, state: 'accepted' });
    expect(JSON.parse(standIn.seen.at(-1)!.body.toString())).toEqual(markdownParse);

    expect(standIn.seen.every((sent) => sent.headers.authorization === `Bearer ${KEY}`)).toBe(true);
    expect(outputs.join('')).not.toContain(KEY);
    expect(log()).toContain('getResult 200');
    expect(log()).not.toContain(KEY);
  });

  it('takes a File to a Classification, and tells an agent what its confidence means', async () => {
    const { client, use } = await connect(KEY);
    const { tools } = await client.listTools();
    const description = tools.find((tool) => tool.name === 'createClassifyJob')!.description!;
    expect(description).toContain('share of that Category');
    expect(description).toContain('not a probability');
    expect(description).toContain('below 0.7');

    const request = JSON.parse(fixture('classify-request.json'));
    const receipt = await use('createClassifyJob', request);
    expect(receipt.isError, receipt.body).toBe(false);
    expect(JSON.parse(standIn.seen.at(-1)!.body.toString())).toEqual(request);
    expect(standIn.seen.at(-1)!.headers['content-type']).toBe('application/json');

    const job = await use('getJob', { job_id: JSON.parse(receipt.body).job_id });
    expect(job.body).toBe(fixture('classify-job-succeeded.json'));

    const before = standIn.seen.length;
    const refused = await use('createClassifyJob', { ...request, page_range: { first_page: 1 } });
    expect(refused.isError).toBe(true);
    expect(standIn.seen).toHaveLength(before);
  });

  it("reports a wrong key's refusal on reads and writes without showing the key", async () => {
    const { use, outputs, log } = await connect(WRONG_KEY);
    const calls: [string, Record<string, unknown>][] = [
      ['uploadFile', { file_path: pdfPath }],
      ['getFile', { file_id: FILE_ID }],
      ['createParseJob', { file_id: FILE_ID }],
      ['createClassifyJob', JSON.parse(fixture('classify-request.json'))],
      ['getJob', { job_id: JOB_ID }],
      ['listResults', { job_id: JOB_ID }],
      ['getResult', { job_id: JOB_ID, result_name: 'document.txt' }],
    ];
    for (const [name, args] of calls) {
      const result = await use(name, args);
      expect(result.isError, name).toBe(true);
      expect(JSON.parse(result.body)).toMatchObject({
        http_status: 401,
        // The stand-in echoed the header; the key in it is gone.
        problem: { code: 'invalid_api_key', received: 'Bearer [redacted]' },
      });
    }
    expect(outputs.join('')).not.toContain(WRONG_KEY);
    expect(log()).toContain('uploadFile 401');
    expect(log()).not.toContain(WRONG_KEY);
  });

  it('sends nothing for arguments outside the contract or a file it cannot read', async () => {
    const { use } = await connect(KEY);
    const before = standIn.seen.length;
    for (const [name, args] of [
      ['getJob', { job_id: '..' }],
      ['getResult', { job_id: JOB_ID, result_name: '../document.txt' }],
      ['createParseJob', { file_id: FILE_ID, unexpected: true }],
      ['createParseJob', { file_id: FILE_ID, chunk_pages: 0 }],
      ['uploadFile', { file_path: join(work, 'missing.pdf') }],
      ['uploadFile', { file_path: 'scan.pdf' }],
      ['uploadFile', { file_path: work }],
    ] as [string, Record<string, unknown>][]) {
      expect((await use(name, args)).isError, `${name} ${JSON.stringify(args)}`).toBe(true);
    }
    expect(standIn.seen).toHaveLength(before);
  });

  // The real API refuses on the headers and closes. Body bytes still on the way then reset the
  // connection and lose the answer, so none may be sent before the server asks for them.
  it('reports a refusal that comes before the body, without sending the body', async () => {
    let head = '';
    let afterHead: () => Buffer = () => Buffer.alloc(0);
    const server = await rawServer((socket, requestHead, received) => {
      head = requestHead;
      afterHead = received;
      // Time for a client that does not wait to show it.
      setTimeout(() => socket.end(reply('401 Unauthorized', fixture('problem-invalid-api-key.json'))), 200);
    });
    const large = join(work, 'large.pdf');
    await writeFile(large, Buffer.alloc(5_000_000, 0x20));
    const { use } = await connect(WRONG_KEY, server.url);
    const result = await use('uploadFile', { file_path: large });

    expect(JSON.parse(result.body)).toMatchObject({ http_status: 401, problem: { code: 'invalid_api_key' } });
    expect(head.toLowerCase()).toContain('expect: 100-continue');
    expect(head.toLowerCase()).toContain('content-length: 5000000');
    expect(afterHead()).toHaveLength(0);
    await server.close();
  });

  it('sends the body to a server that never asks for it', async () => {
    const server = await rawServer((socket, _head, received) => {
      const wait = () => {
        if (received().length < PDF.length) return void setTimeout(wait, 20);
        socket.end(reply('201 Created', received().equals(PDF) ? '{"same":true}' : '{"same":false}'));
      };
      wait();
    });
    const { use } = await connect(KEY, server.url);
    const result = await use('uploadFile', { file_path: pdfPath });

    expect(result).toEqual({ isError: false, body: '{"same":true}' });
    await server.close();
  }, 30_000);

  it('does not follow a redirect', async () => {
    const before = standIn.seen.length;
    const server = await rawServer((socket) =>
      socket.end(reply('307 Temporary Redirect', '', `location: ${standIn.url}/v1/jobs/${JOB_ID}\r\n`)),
    );
    const { use } = await connect(KEY, server.url);
    const result = await use('getJob', { job_id: JOB_ID });

    expect(result.isError).toBe(true);
    expect(result.body).toContain('redirect');
    expect(standIn.seen).toHaveLength(before);
    await server.close();
  });

  it('says so when the API cannot be reached', async () => {
    // Nothing listens on port 1.
    const { use, outputs, log } = await connect(KEY, 'http://127.0.0.1:1');
    const result = await use('getJob', { job_id: JOB_ID });
    expect(result.isError).toBe(true);
    expect(result.body).toContain('failed before a response arrived');
    expect(outputs.join('') + log()).not.toContain(KEY);
  });

  it.each([
    ['the REST base instead of the API origin', { SONICDOCS_API_URL: 'https://api.sonicdocs.ai/v1/', SONICDOCS_API_KEY: 'secret-key' }],
    ['no key', { SONICDOCS_API_URL: 'http://127.0.0.1:18080' }],
    ['a key with a line break', { SONICDOCS_API_URL: 'http://127.0.0.1:18080', SONICDOCS_API_KEY: 'secret-key\nsecret-tail' }],
    ['the key in the address', { SONICDOCS_API_URL: 'http://secret-key@127.0.0.1', SONICDOCS_API_KEY: 'secret-key' }],
    ['the key as the address', { SONICDOCS_API_URL: 'secret-key', SONICDOCS_API_KEY: 'secret-key' }],
  ])('refuses to start with %s, without repeating it', async (_, env) => {
    const failure = await run(bin, { env: { PATH: process.env.PATH, ...env } }).then(
      () => expect.fail('it started'),
      (error: { code: number; stdout: string; stderr: string }) => error,
    );
    expect(failure.code).toBe(1);
    expect(failure.stderr).toContain('SONICDOCS_API_');
    expect(failure.stdout + failure.stderr).not.toContain('secret-');
  });
});
