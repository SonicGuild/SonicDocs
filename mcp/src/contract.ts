/** The shape of src/generated/contract.json, which scripts/generate.ts writes from the OpenAPI file. */
export interface Contract {
  /** The contract's server URL, relative to the API's base address. */
  basePath: string;
  operations: Operation[];
}

export interface Operation {
  /** The operationId, and the MCP tool name. */
  name: string;
  method: string;
  path: string;
  title: string;
  description: string;
  inputSchema: {
    type: 'object';
    additionalProperties: false;
    properties: Record<string, object>;
    required: string[];
    oneOf?: { required: string[] }[];
  };
  parameters: { name: string; in: 'path' | 'header' | 'query' }[];
  body:
    | null
    | { kind: 'file'; mediaType: string; input: string }
    | { kind: 'file-or-url'; mediaType: string; input: string; urlInput: string; partSize: number }
    | { kind: 'json'; mediaType: string; properties: string[] };
}
