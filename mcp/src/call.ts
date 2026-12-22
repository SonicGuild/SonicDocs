import type { Blob } from 'node:buffer';
import { openAsBlob } from 'node:fs';
import { stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import type { Config } from './config.ts';
import type { Operation } from './contract.ts';
import { type Answer, send } from './send.ts';

export interface Outcome {
  status: number | null;
  isError: boolean;
  /** Text blocks of the tool result. The first is the response body. */
  text: string[];
}

const TIMEOUT_MS = 10 * 60 * 1000;

async function openFile(path: string) {
  if (!isAbsolute(path)) throw new Error('The file path must be absolute.');
  try {
    // Refuses devices and pipes, which would never end.
    if (!(await stat(path)).isFile()) throw new Error('not a regular file');
    return await openAsBlob(path);
  } catch (error) {
    const reason = (error as NodeJS.ErrnoException).code ?? (error as Error).message;
    throw new Error(`Cannot read the file ${path}: ${reason}`);
  }
}

async function sendParts(url: string, headers: Record<string, string>, file: Blob,
  partSize: number, signal: AbortSignal): Promise<Answer> {
  const common = { ...headers, 'content-type': 'application/octet-stream' };
  const init = await send(url, {
    method: 'POST', signal, body: undefined,
    headers: { ...common, 'content-length': '0', 'content-range': `bytes */${file.size}` },
  });
  if (init.status >= 300) return init;
  const ack = JSON.parse(init.text);
  const id = ack.upload_id;
  const invalid = () => new Error('Invalid upload acknowledgement.');
  if (init.status !== 202 || ack.next_offset !== 0 || typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id)) throw invalid();

  const controller = new AbortController();
  const combined = AbortSignal.any([signal, controller.signal]);
  let cursor = 0;
  let receipt: Answer | undefined;
  let refusal: Answer | undefined;
  async function worker() {
    while (!combined.aborted && cursor < file.size) {
      const start = cursor;
      const end = Math.min(start + partSize, file.size);
      cursor = end;
      const response = await send(url, {
        method: 'POST', signal: combined,
        headers: { ...common, 'upload-id': id, 'content-range': `bytes ${start}-${end - 1}/${file.size}` },
        body: Buffer.from(await file.slice(start, end).arrayBuffer()),
      });
      if (response.status >= 300) {
        refusal ??= response;
        controller.abort();
        return;
      }
      const result = JSON.parse(response.text);
      if (response.status === 201) {
        if (receipt || !result.file_id || result.bytes !== file.size) throw invalid();
        receipt = response;
      } else if (response.status !== 202 || result.upload_id !== id || result.next_offset !== end) {
        throw invalid();
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: 4 }, worker));
  } catch (error) {
    controller.abort();
    if (!refusal) throw error;
  }
  if (refusal) return refusal;
  if (!receipt) throw invalid();
  return receipt;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Sends one operation of the contract to the API. `args` already satisfy its input schema. */
export async function call(
  config: Config,
  basePath: string,
  operation: Operation,
  args: Record<string, unknown>,
  signal: AbortSignal,
): Promise<Outcome> {
  let path = operation.path;
  const query = new URLSearchParams();
  const headers: Record<string, string> = { authorization: `Bearer ${config.apiKey}` };
  for (const parameter of operation.parameters) {
    const value = args[parameter.name];
    if (value === undefined) continue;
    if (parameter.in === 'query') {
      query.set(parameter.name, String(value));
    } else if (parameter.in === 'header') {
      headers[parameter.name] = String(value);
    } else {
      // A URL normalises these away, which would send the request to another route.
      if (value === '.' || value === '..') throw new Error(`${parameter.name} is not valid.`);
      path = path.replace(`{${parameter.name}}`, encodeURIComponent(String(value)));
    }
  }

  if (query.size) path += `?${query}`;

  let parts: { file: Blob; size: number } | undefined;
  let body: Buffer<ArrayBuffer> | string | undefined;
  if (operation.body) {
    headers['content-type'] = operation.body.mediaType;
    if (operation.body.kind === 'file-or-url') {
      if ((args[operation.body.input] !== undefined) === (args[operation.body.urlInput] !== undefined)) {
        throw new Error('Supply exactly one of file_path or url.');
      }
      if (args[operation.body.urlInput] !== undefined) {
        headers['content-type'] = 'application/json';
        body = JSON.stringify({url: args[operation.body.urlInput]});
      } else {
        const file = await openFile(String(args[operation.body.input]));
        if (file.size > operation.body.partSize) parts = { file, size: operation.body.partSize };
        else body = Buffer.from(await file.arrayBuffer());
      }
    } else {
      body =
        operation.body.kind === 'file'
          ? Buffer.from(await (await openFile(String(args[operation.body.input]))).arrayBuffer())
          : JSON.stringify(Object.fromEntries(operation.body.properties.map((name) => [name, args[name]])));
    }
  }

  const timed = AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]);
  let response: Answer;
  try {
    // The key goes to the configured address only: `send` follows no redirect.
    const url = `${config.apiUrl}${basePath}${path}`;
    response = parts ? await sendParts(url, headers, parts.file, parts.size, timed) : await send(url, {
      method: operation.method,
      headers,
      body,
      signal: timed,
    });
  } catch (error) {
    // The code or name only: a transport's message can repeat request headers.
    const cause = timed.aborted ? (timed.reason as Error).name : ((error as NodeJS.ErrnoException).code ?? (error as Error).name);
    return { status: null, isError: true, text: [`The API request failed before a response arrived (${cause}).`] };
  }
  const { status, text } = response;

  // The contract has no redirects.
  if (status >= 300 && status < 400) {
    return { status, isError: true, text: [`The API answered with a redirect (${status}), which is not followed.`] };
  }
  if (status < 200 || status >= 300) {
    const retryAfter = response.headers['retry-after'];
    const refusal = {
      http_status: status,
      ...(retryAfter ? { retry_after_seconds: Number(retryAfter) } : {}),
      problem: parseJson(text),
    };
    return { status, isError: true, text: [JSON.stringify(refusal)] };
  }
  return { status, isError: false, text: [text] };
}
