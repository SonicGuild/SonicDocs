// A local HTTP stand-in for the API, answering the journey with the contract's own fixtures.
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

const examples = new URL('../spec/examples/', import.meta.url);
export const fixture = (name: string) => readFileSync(new URL(name, examples), 'utf8');

export const FILE_ID: string = JSON.parse(fixture('file-available.json')).file_id;
export const JOB_ID: string = JSON.parse(fixture('job-succeeded.json')).job_id;

const CLASSIFY_JOB_ID: string = JSON.parse(fixture('classify-receipt.json')).job_id;

export interface Seen {
  route: string;
  headers: IncomingMessage['headers'];
  body: Buffer;
}

export async function startStandIn(apiKey: string, pdf: Buffer) {
  const seen: Seen[] = [];
  const polls = new Map<string, number>();
  /** The first answer to a route differs from the later ones. */
  const first = (route: string) => {
    polls.set(route, (polls.get(route) ?? 0) + 1);
    return polls.get(route) === 1;
  };

  function send(
    response: ServerResponse,
    status: number,
    body: string,
    type = status < 400 ? 'application/json' : 'application/problem+json',
    headers: Record<string, string> = {},
  ) {
    response.writeHead(status, { 'content-type': type, ...headers }).end(body);
  }
  const reject = (response: ServerResponse, status: number, code: string) =>
    send(response, status, JSON.stringify({ title: 'Refused by the stand-in', status, code }));

  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks);
    const route = `${request.method} ${request.url}`;
    seen.push({ route, headers: request.headers, body });

    if (request.headers.authorization !== `Bearer ${apiKey}`) {
      // A careless server that repeats what it was sent, to prove the package still hides it.
      const problem = { ...JSON.parse(fixture('problem-invalid-api-key.json')), received: request.headers.authorization };
      return send(response, 401, JSON.stringify(problem), undefined, { 'www-authenticate': 'Bearer' });
    }
    switch (route) {
      case `GET /v1/jobs?file_id=${FILE_ID}&limit=2&cursor=next`:
        return send(response, 200, JSON.stringify({ jobs: [], next_cursor: null }));
      case 'POST /v1/files':
        if (request.headers['content-type'] === 'application/json') {
          if (typeof JSON.parse(body.toString()).url !== 'string') return reject(response, 400, 'invalid_request');
          return send(response, 201, fixture('file-inspecting.json'));
        }
        if (request.headers['content-type'] !== 'application/pdf') return reject(response, 415, 'unsupported_media_type');
        if (Number(request.headers['content-length']) !== pdf.length) return reject(response, 411, 'length_required');
        if (!body.equals(pdf)) return reject(response, 400, 'invalid_request');
        return send(response, 201, fixture('file-inspecting.json'));
      case `GET /v1/files/${FILE_ID}`:
        return send(response, 200, fixture(first(route) ? 'file-inspecting.json' : 'file-available.json'));
      case 'POST /v1/parse': {
        if (request.headers['content-type'] !== 'application/json') return reject(response, 415, 'unsupported_media_type');
        if (first(route)) {
          return send(response, 409, fixture('problem-file-not-ready.json'), undefined, { 'retry-after': '2' });
        }
        return send(response, 202, fixture('parse-receipt.json'));
      }
      case 'POST /v1/extract':
        return send(response, 202, JSON.stringify({ job_id: JOB_ID, file_id: FILE_ID, state: 'accepted', extract: { page_count: 1, settings: {} }, links: { status: `http://localhost/v1/jobs/${JOB_ID}` } }));
      case 'POST /v1/classify':
        if (request.headers['content-type'] !== 'application/json') return reject(response, 415, 'unsupported_media_type');
        return send(response, 202, fixture('classify-receipt.json'));
      case `GET /v1/jobs/${CLASSIFY_JOB_ID}`:
        return send(response, 200, fixture('classify-job-succeeded.json'));
      case `POST /v1/jobs/${JOB_ID}/cancel`:
        return send(response, 200, fixture('job-cancelled.json'));
      case `DELETE /v1/jobs/${JOB_ID}`:
        response.writeHead(204).end(); return;
      case `GET /v1/jobs/${JOB_ID}`:
        return send(response, 200, fixture(first(route) ? 'job-processing.json' : 'job-succeeded.json'));
      case `GET /v1/jobs/${JOB_ID}/results`:
        return send(response, 200, fixture('results.json'));
      case `GET /v1/jobs/${JOB_ID}/results/document.txt`:
        return send(response, 200, JSON.stringify({media_type: 'text/plain', url: 'https://store.example/document.txt?X-Amz-Expires=900'}));
      case `GET /v1/jobs/${JOB_ID}/results/document.json`:
        return send(response, 200, JSON.stringify({media_type: 'application/json', url: 'https://store.example/document.json?X-Amz-Expires=900'}));
      case `GET /v1/jobs/${JOB_ID}/results/document.md`:
        return send(response, 200, JSON.stringify({media_type: 'text/markdown', url: 'https://store.example/document.md?X-Amz-Expires=900'}));
      default:
        return reject(response, 404, 'job_not_found');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    seen,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
