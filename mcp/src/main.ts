#!/usr/bin/env node
// The stdio entry point. Standard output carries the protocol only; the log goes to standard error.
import { readFileSync } from 'node:fs';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { type Config, readConfig, redactor } from './config.ts';
import { createServer } from './server.ts';

let config: Config;
try {
  config = readConfig(process.env);
} catch (error) {
  console.error(`sonicdocs-mcp: ${(error as Error).message}`);
  process.exit(1);
}

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
const redact = redactor(config.apiKey);
const log = (line: string) => console.error(`sonicdocs-mcp: ${redact(line)}`);

serveStdio(() => createServer(config, version, log), { onerror: (error) => log(error.message) });
log('ready');
