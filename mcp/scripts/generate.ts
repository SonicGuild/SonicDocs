// Derives the MCP tools from the API's OpenAPI contract, so the two cannot drift.
//
//   node scripts/generate.ts            write src/generated/contract.json
//   node scripts/generate.ts --check    fail if that file no longer matches the contract
//
// `--contract <path>` and `--out <path>` override the two files. Anything in the contract that
// the runtime cannot send is an error here, never silently left out of a tool.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parse } from 'yaml';
import type { Contract, Operation } from '../src/contract.ts';

type Node = Record<string, any>;

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

/** The one input that is not a contract name: a binary body is named by a local file. */
const FILE_INPUT = 'file_path';

function generate(document: Node): Contract {
  function lookup(ref: string): Node {
    let node: any = document;
    for (const part of ref.replace(/^#\//, '').split('/')) node = node?.[part];
    if (!ref.startsWith('#/') || !node) throw new Error(`unresolved reference ${ref}`);
    return node;
  }

  /** The value with every local `$ref` replaced by what it names. */
  function inline(value: any, seen: string[] = []): any {
    if (Array.isArray(value)) return value.map((item) => inline(item, seen));
    if (value === null || typeof value !== 'object') return value;
    const { $ref, ...rest } = value;
    const own = Object.fromEntries(Object.entries(rest).map(([key, item]) => [key, inline(item, seen)]));
    if ($ref === undefined) return own;
    if (seen.includes($ref)) throw new Error(`recursive reference ${$ref}`);
    return { ...inline(lookup($ref), [...seen, $ref]), ...own };
  }

  function operation(path: string, method: string, item: Node): Operation {
    const source: Node = item[method];
    const name: string = source.operationId;
    const where = `${method.toUpperCase()} ${path}`;
    if (!name) throw new Error(`${where} has no operationId`);

    const properties: Record<string, Node> = {};
    const required: string[] = [];
    function input(key: string, schema: Node, isRequired: boolean): void {
      if (key in properties) throw new Error(`${where}: two inputs are named ${key}`);
      properties[key] = schema;
      if (isRequired) required.push(key);
    }

    // PDF part headers are managed by the transport, never supplied by a tool caller.
    const partSize = source.requestBody?.content?.['application/octet-stream']?.schema?.maxLength;
    const allParameters: Node[] = inline([...(item.parameters ?? []), ...(source.parameters ?? [])]);
    const managed = partSize ? ['Content-Range', 'Upload-Id'] : [];
    for (const key of managed) {
      if (!allParameters.some((p) => p.in === 'header' && p.name === key && !p.required)) {
        throw new Error(`${where}: missing optional part header ${key}`);
      }
    }
    const exposed = allParameters.filter((p) => !(p.in === 'header' && managed.includes(p.name)));
    const parameters = exposed.map((parameter) => {
      if (parameter.in !== 'path' && parameter.in !== 'header' && parameter.in !== 'query') {
        throw new Error(`${where}: parameters in ${parameter.in} are not supported`);
      }
      const description = parameter.description ?? parameter.schema.description;
      input(parameter.name, { ...parameter.schema, ...(description ? { description } : {}) }, parameter.required === true);
      return { name: parameter.name, in: parameter.in };
    });

    let body: Operation['body'] = null;
    let oneOf: { required: string[] }[] | undefined;
    if (source.requestBody) {
      const requestBody = inline(source.requestBody);
      const types = Object.keys(requestBody.content);
      const mediaType = types[0];
      if (types.length === 3 && Number.isSafeInteger(partSize) && partSize > 0 && requestBody.required === true && requestBody.content['application/pdf'] && requestBody.content['application/json']) {
        const remote = requestBody.content['application/json'].schema;
        if (remote.type !== 'object' || remote.additionalProperties !== false || Object.keys(remote.properties).join() !== 'url') {
          throw new Error(`${where}: unsupported binary/URL upload shape`);
        }
        input(FILE_INPUT, { type: 'string', minLength: 1, description: 'Absolute path of a local PDF, up to 500 MB.' }, false);
        input('url', remote.properties.url, false);
        oneOf = [{ required: [FILE_INPUT] }, { required: ['url'] }];
        body = { kind: 'file-or-url', mediaType: 'application/pdf', input: FILE_INPUT, urlInput: 'url', partSize };
      } else {
        if (types.length !== 1 || !mediaType || requestBody.required !== true) {
          throw new Error(`${where}: only one required request body media type is supported`);
        }
        const schema = requestBody.content[mediaType].schema;
        if (schema.format === 'binary') {
          input(
            FILE_INPUT,
            {
              type: 'string',
              minLength: 1,
              description:
                `Absolute path of a file on the machine running this MCP server. Its bytes are sent unchanged ` +
                `as the ${mediaType} request body.`,
            },
            true,
          );
          body = { kind: 'file', mediaType, input: FILE_INPUT };
        } else if (mediaType === 'application/json' && schema.type === 'object' && schema.additionalProperties === false) {
          if (schema.oneOf) oneOf = schema.oneOf;
          for (const [key, property] of Object.entries<Node>(schema.properties)) {
            input(key, property, (schema.required ?? []).includes(key));
          }
          body = { kind: 'json', mediaType, properties: Object.keys(schema.properties) };
        } else {
          throw new Error(`${where}: unsupported ${mediaType} request body`);
        }
      }
    }

    return {
      name,
      method: method.toUpperCase(),
      path,
      title: source.summary,
      description: source.description,
      inputSchema: { type: 'object', additionalProperties: false, properties, required, ...(oneOf ? {oneOf} : {}) },
      parameters,
      body,
    };
  }

  const operations = Object.entries<Node>(document.paths).flatMap(([path, item]) =>
    Object.keys(item)
      .filter((key) => METHODS.includes(key))
      .map((method) => operation(path, method, item)),
  );
  return { basePath: document.servers[0].url, operations };
}

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({
  options: {
    check: { type: 'boolean', default: false },
    contract: { type: 'string', default: resolve(packageRoot, 'spec/openapi.yaml') },
    out: { type: 'string', default: resolve(packageRoot, 'src/generated/contract.json') },
  },
});

const generated = `${JSON.stringify(generate(parse(readFileSync(values.contract, 'utf8'))), null, 2)}\n`;
if (!values.check) {
  mkdirSync(dirname(values.out), { recursive: true });
  writeFileSync(values.out, generated);
} else if (readFileSync(values.out, 'utf8') !== generated) {
  console.error(`drift: ${values.out} differs from ${values.contract}. Run \`npm run build\` and commit the result.`);
  process.exit(1);
}
