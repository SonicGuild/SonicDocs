// One HTTP request. Not `fetch`: it sends a body without waiting, and when the API refuses on the
// headers alone and closes, the rest of the bytes reset the connection and the refusal is lost.
import { type IncomingHttpHeaders, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

/** How long to wait for `100 Continue` before sending the body to a server that ignores `Expect`. */
const CONTINUE_TIMEOUT_MS = 5000;

export interface Answer {
  status: number;
  headers: IncomingHttpHeaders;
  text: string;
}

/**
 * Sends a body only once the server asks for it, so an early refusal is read instead. Redirects are
 * returned, not followed.
 */
export function send(
  url: string,
  options: {
    method: string;
    headers: Record<string, string>;
    body: Buffer | string | undefined;
    signal: AbortSignal;
  },
): Promise<Answer> {
  const { method, headers, body, signal } = options;
  const secure = url.startsWith('https:');

  return new Promise((resolve, reject) => {
    const request = (secure ? httpsRequest : httpRequest)(url, {
      method,
      headers:
        body === undefined
          ? headers
          : { ...headers, 'content-length': String(Buffer.byteLength(body)), expect: '100-continue' },
      // A connection of its own: one that was refused early cannot carry another request.
      agent: false,
      signal,
    });
    let timer: NodeJS.Timeout | undefined;
    let finished = false;
    const finish = (content?: Buffer | string) => {
      clearTimeout(timer);
      if (finished) return;
      finished = true;
      request.end(content);
    };

    request.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    request.on('response', (response) => {
      // An answer before the body was asked for: it is not sent.
      clearTimeout(timer);
      finished = true;
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('error', reject);
      response.on('end', () => {
        resolve({
          status: response.statusCode!,
          headers: response.headers,
          text: new TextDecoder().decode(Buffer.concat(chunks)),
        });
        request.destroy();
      });
    });

    if (body === undefined) return finish();
    request.on('continue', () => finish(body));
    // Counted from the connection, so that a slow one does not use up the wait.
    request.on('socket', (socket) =>
      socket.once(secure ? 'secureConnect' : 'connect', () => {
        if (!finished) timer = setTimeout(() => finish(body), CONTINUE_TIMEOUT_MS);
      }),
    );
    request.flushHeaders();
  });
}
