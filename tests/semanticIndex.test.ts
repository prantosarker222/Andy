import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelProfile } from '../shared/types';
import { semanticSearchProject } from '../electron/assistant/semanticIndex';

describe('Semantic Project Search (Embeddings + Lexical Fallback)', () => {
  let projDir = '';
  let dataDir = '';

  beforeEach(async () => {
    projDir = await fs.mkdtemp(path.join(os.tmpdir(), 'andy-sem-proj-'));
    dataDir = path.join(projDir, '.andy');
    await fs.mkdir(path.join(projDir, 'src'), { recursive: true });
    await fs.writeFile(
      path.join(projDir, 'src', 'auth.ts'),
      'export function verifyJwtToken(token: string) { return token.startsWith("nvapi-"); }',
      'utf8',
    );
    await fs.writeFile(
      path.join(projDir, 'src', 'billing.ts'),
      'export function calculateInvoiceTotal(subtotal: number, tax: number) { return subtotal + tax; }',
      'utf8',
    );
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(projDir, { recursive: true, force: true });
  });

  it('uses NVIDIA NIM embeddings and caches vectors in .andy/index/vectors.json', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [
              { index: 0, embedding: [0.9, 0.1, 0.0] },
              { index: 1, embedding: [0.1, 0.9, 0.0] },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [{ index: 0, embedding: [0.95, 0.05, 0.0] }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );

    const nimProfile: ModelProfile = {
      id: 'p-nim',
      name: 'NVIDIA NIM',
      protocol: 'openai-compatible',
      baseUrl: 'https://integrate.api.nvidia.com/v1',
      apiKey: 'test-key-123',
      model: 'nvidia/nemotron-3-ultra-550b-a55b',
    };

    const res = await semanticSearchProject({
      query: 'authentication token check',
      workingDir: projDir,
      activeDataDir: dataDir,
      profiles: [nimProfile],
      topK: 2,
    });

    expect(res.mode).toBe('embeddings');
    expect(res.hits[0].file).toContain('auth.ts');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const cached = await fs.readFile(path.join(dataDir, 'index', 'vectors.json'), 'utf8');
    expect(cached).toContain('verifyJwtToken');
  });

  it('falls back cleanly to lexical search when no API key is configured', async () => {
    const res = await semanticSearchProject({
      query: 'calculate invoice tax',
      workingDir: projDir,
      activeDataDir: dataDir,
      profiles: [],
      topK: 2,
    });

    expect(res.mode).toBe('lexical');
    expect(res.hits[0].file).toContain('billing.ts');
  });
});
