import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelProfile } from '../shared/types';
import { generateImageWithProfile } from '../electron/llm/mediaGenerator';

describe('Multi-Model Image & Video Generation (Imagen 3, OpenAI, NVIDIA)', () => {
  let outDir = '';

  beforeEach(async () => {
    outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'andy-media-'));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(outDir, { recursive: true, force: true });
  });

  it('generates and saves an image using Google Imagen 3 (:predict)', async () => {
    const fakeB64 = Buffer.from('fake-png-bytes').toString('base64');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({ predictions: [{ bytesBase64Encoded: fakeB64, mimeType: 'image/png' }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    const imagenProfile: ModelProfile = {
      id: 'p-img3',
      name: 'Google Imagen 3',
      protocol: 'gemini',
      capability: 'image',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: 'gem-key',
      model: 'imagen-3.0-generate-002',
    };

    const res = await generateImageWithProfile({
      prompt: 'Futuristic glowing laptop on desk',
      profile: imagenProfile,
      outputDir: outDir,
      savePath: 'hero.png',
    });

    expect(res.ok).toBe(true);
    expect(res.filePath).toBe(path.join(outDir, 'hero.png'));
    expect(await fs.readFile(res.filePath!, 'utf8')).toBe('fake-png-bytes');
    expect(String(fetchSpy.mock.calls[0][0])).toContain('imagen-3.0-generate-002:predict');
  });

  it('generates and saves an image using OpenAI-compatible /images/generations', async () => {
    const fakeB64 = Buffer.from('oai-png-bytes').toString('base64');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ data: [{ b64_json: fakeB64 }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const oaiImageProfile: ModelProfile = {
      id: 'p-oai-img',
      name: 'OpenAI Image',
      protocol: 'openai-compatible',
      capability: 'image',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-test',
      model: 'gpt-image-1',
    };

    const res = await generateImageWithProfile({
      prompt: 'Minimalist app icon',
      profile: oaiImageProfile,
      outputDir: outDir,
    });

    expect(res.ok).toBe(true);
    expect(res.filePath).toContain(path.join(outDir, 'generated'));
    expect(await fs.readFile(res.filePath!, 'utf8')).toBe('oai-png-bytes');
    expect(String(fetchSpy.mock.calls[0][0])).toBe('https://api.openai.com/v1/images/generations');
  });
});
