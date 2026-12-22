import { fromJsonSchema, McpServer } from '@modelcontextprotocol/server';
import { call } from './call.ts';
import { type Config, redactor } from './config.ts';
import type { Contract } from './contract.ts';
import generated from './generated/contract.json' with { type: 'json' };

const contract = generated as unknown as Contract;

export function createServer(config: Config, version: string, log: (line: string) => void): McpServer {
  const redact = redactor(config.apiKey);
  const server = new McpServer({ name: 'sonicdocs', version });
  for (const operation of contract.operations) {
    const readOnly = operation.method === 'GET';
    const lifecycle = ['cancelJob', 'deleteJob', 'deleteWebhook'].includes(operation.name);
    const destructive = lifecycle || operation.method === 'PATCH' || operation.name === 'rotateWebhookSecret';
    server.registerTool(
      operation.name,
      {
        title: operation.title,
        description: operation.description,
        inputSchema: fromJsonSchema<Record<string, unknown>>(operation.inputSchema),
        annotations: { readOnlyHint: readOnly, destructiveHint: destructive, idempotentHint: readOnly || lifecycle },
      },
      async (args, context) => {
        try {
          const outcome = await call(config, contract.basePath, operation, args, context.mcpReq.signal);
          log(`${operation.name} ${outcome.status ?? 'no response'}`);
          return {
            isError: outcome.isError,
            content: outcome.text.map((text) => ({ type: 'text' as const, text: redact(text) })),
          };
        } catch (error) {
          const message = redact((error as Error).message);
          log(`${operation.name} not sent: ${message}`);
          return { isError: true, content: [{ type: 'text' as const, text: message }] };
        }
      },
    );
  }
  return server;
}
