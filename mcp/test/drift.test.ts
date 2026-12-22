import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const CONTRACT = path('../spec/openapi.yaml');
const GENERATED = path('../src/generated/contract.json');
const work = mkdtempSync(join(tmpdir(), 'sonicdocs-drift-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const check = (...args: string[]) =>
  spawnSync(process.execPath, [path('../scripts/generate.ts'), '--check', ...args], { encoding: 'utf8' });

/** Runs the drift check against a copy of the contract with one change made to it. */
function checkChanged(change: (contract: any) => void) {
  const contract = parse(readFileSync(CONTRACT, 'utf8'));
  change(contract);
  const file = join(work, 'openapi.yaml');
  writeFileSync(file, stringify(contract, { aliasDuplicateObjects: false }));
  return check('--contract', file);
}

describe('the drift check', () => {
  it('passes for the committed operations', () => {
    expect(check().status, check().stderr).toBe(0);
    expect(checkChanged(() => {}).status).toBe(0);
  });

  it.each<[string, (contract: any) => void]>([
    ['an added operation', (c) => (c.paths['/files/{file_id}'].delete = { operationId: 'deleteFile' })],
    ['a removed operation', (c) => delete c.paths['/jobs/{job_id}/results']],
    ['a renamed operation', (c) => (c.paths['/parse'].post.operationId = 'parseFile')],
    ['a changed path parameter', (c) => (c.components.schemas.FileId.pattern = '^file_.+$')],
    ['a changed header parameter', (c) => (c.paths['/parse'].post.parameters = [{ name: 'X-Request-Tag', in: 'header', required: true, schema: { type: 'string' } }])],
    ['an added body property', (c) => (c.components.schemas.ParseRequest.properties.language = { type: 'string' })],
    ['a changed body limit', (c) => (c.components.schemas.ParseRequest.properties.chunk_pages.maximum = 500)],
  ])('fails for %s', (_, change) => {
    const result = checkChanged(change);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('drift:');
  });

  it('fails for a hand-edited generated file', () => {
    const edited = join(work, 'contract.json');
    writeFileSync(edited, readFileSync(GENERATED, 'utf8').replace('"getJob"', '"readJob"'));
    expect(check('--out', edited).status).toBe(1);
  });

  it('refuses a parameter the package cannot send, instead of dropping it', () => {
    const result = checkChanged((c) =>
      (c.paths['/files'].post.parameters ??= []).push({ name: 'purpose', in: 'cookie', schema: { type: 'string' } }),
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('parameters in cookie are not supported');
  });
});
