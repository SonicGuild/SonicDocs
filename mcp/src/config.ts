export interface Config {
  /** The API's base address, without a trailing slash. */
  apiUrl: string;
  apiKey: string;
}

/** Reads the configuration. No message here repeats a value: either one may hold the key. */
export function readConfig(env: NodeJS.ProcessEnv): Config {
  const apiKey = env.SONICDOCS_API_KEY?.trim() ?? '';
  if (!/^[\x21-\x7e]{8,}$/.test(apiKey)) {
    throw new Error('Set SONICDOCS_API_KEY to your API key (printable ASCII, no spaces).');
  }
  let url: URL;
  try {
    url = new URL(env.SONICDOCS_API_URL?.trim() ?? '');
  } catch {
    throw new Error("Set SONICDOCS_API_URL to the API's base address, for example https://api.sonicdocs.ai.");
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('SONICDOCS_API_URL must be an http or https address with no credentials, query or fragment.');
  }
  if (/\/v1\/*$/.test(url.pathname)) {
    throw new Error('Remove /v1 from SONICDOCS_API_URL. The server adds it to each request.');
  }
  return { apiUrl: url.href.replace(/\/+$/, ''), apiKey };
}

/** Removes the key from text on its way to a tool result or the log. */
export function redactor(apiKey: string): (text: string) => string {
  const forms = [apiKey, JSON.stringify(apiKey).slice(1, -1)];
  return (text) => forms.reduce((redacted, form) => redacted.replaceAll(form, '[redacted]'), text);
}
