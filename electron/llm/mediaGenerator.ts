import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ModelProfile } from '../../shared/types';
import { sanitizeApiKey } from '../storage/store';

export interface GeneratedMediaResult {
  ok: boolean;
  filePath?: string;
  mimeType?: string;
  modelUsed: string;
  message: string;
}

function makeSlug(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36) || crypto.randomUUID().slice(0, 8)
  );
}

/**
 * Generates an image using the configured Image Generation profile:
 * - Google Imagen 3 (`imagen-3.0-generate-002` via `:predict`)
 * - NVIDIA NIM GenAI (`ai.api.nvidia.com/v1/genai/<model>`)
 * - OpenAI-compatible (`/images/generations`, e.g. `gpt-image-1`, `dall-e-3`)
 */
export async function generateImageWithProfile(params: {
  prompt: string;
  profile: ModelProfile;
  outputDir: string;
  savePath?: string;
  aspectRatio?: string;
  signal?: AbortSignal;
}): Promise<GeneratedMediaResult> {
  const { prompt, profile, outputDir, savePath, aspectRatio, signal } = params;
  const apiKey = sanitizeApiKey(profile.apiKey);
  const isLocal = profile.baseUrl.includes('localhost') || profile.baseUrl.includes('127.0.0.1');
  if (!apiKey && !isLocal) {
    return {
      ok: false,
      modelUsed: profile.model,
      message: `Missing API key for image model "${profile.name}". Add it in Settings → API Models.`,
    };
  }

  const baseUrl = profile.baseUrl.replace(/\/+$/, '');
  const modelName = profile.model.replace(/^models\//, '');
  const targetPath = savePath
    ? path.isAbsolute(savePath)
      ? savePath
      : path.resolve(outputDir, savePath)
    : path.join(outputDir, 'generated', `img-${makeSlug(prompt)}-${Date.now()}.png`);

  await fs.mkdir(path.dirname(targetPath), { recursive: true });

  // 1. Google Imagen 3 (:predict)
  if (profile.protocol === 'gemini' || modelName.toLowerCase().includes('imagen')) {
    const url = `${baseUrl}/models/${encodeURIComponent(modelName)}:predict?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(profile.customHeaders ?? {}) },
      body: JSON.stringify({
        instances: [{ prompt }],
        parameters: {
          sampleCount: 1,
          ...(aspectRatio ? { aspectRatio } : {}),
        },
      }),
      signal: signal ?? AbortSignal.timeout(60000),
    });
    if (!res.ok) {
      const err = await res.text().catch(() => res.statusText);
      return { ok: false, modelUsed: modelName, message: `Imagen API error (${res.status}): ${err.slice(0, 220)}` };
    }
    const json = (await res.json()) as {
      predictions?: Array<{ bytesBase64Encoded?: string; mimeType?: string }>;
    };
    const pred = json.predictions?.[0];
    if (!pred?.bytesBase64Encoded) {
      return { ok: false, modelUsed: modelName, message: 'Imagen API returned no image bytes.' };
    }
    await fs.writeFile(targetPath, Buffer.from(pred.bytesBase64Encoded, 'base64'));
    return {
      ok: true,
      filePath: targetPath,
      mimeType: pred.mimeType || 'image/png',
      modelUsed: modelName,
      message: `Generated image via ${profile.name} (${modelName}) and saved to ${targetPath}`,
    };
  }

  // 2. NVIDIA NIM GenAI endpoint (https://ai.api.nvidia.com/v1/genai/<model>)
  if (baseUrl.includes('ai.api.nvidia.com') && baseUrl.includes('/genai')) {
    const candidates = Array.from(
      new Set([modelName, 'black-forest-labs/flux.1-dev', 'stabilityai/stable-diffusion-3-medium', 'stabilityai/sdxl-turbo']),
    );
    let lastErr = '';
    for (const candidate of candidates) {
      const url = `${baseUrl}/${candidate}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${apiKey}`,
          ...(profile.customHeaders ?? {}),
        },
        body: JSON.stringify({
          prompt,
          ...(profile.extraBody ?? {}),
        }),
        signal: signal ?? AbortSignal.timeout(60000),
      });
      if (!res.ok) {
        const err = await res.text().catch(() => res.statusText);
        lastErr = `NVIDIA Image API error (${res.status} on ${candidate}): ${err.slice(0, 180)}`;
        continue;
      }
      const json = (await res.json()) as {
        artifacts?: Array<{ base64?: string }>;
        image?: string;
      };
      const b64 = json.artifacts?.[0]?.base64 || json.image;
      if (!b64) {
        lastErr = `NVIDIA Image API (${candidate}) returned no image data.`;
        continue;
      }
      await fs.writeFile(targetPath, Buffer.from(b64, 'base64'));
      return {
        ok: true,
        filePath: targetPath,
        mimeType: 'image/png',
        modelUsed: candidate,
        message: `Generated image via ${profile.name} (${candidate}) and saved to ${targetPath}`,
      };
    }
    return { ok: false, modelUsed: modelName, message: lastErr || 'NVIDIA Image API failed.' };
  }

  // 3. OpenAI-compatible (/images/generations)
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(profile.customHeaders ?? {}),
  };
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

  const res = await fetch(`${baseUrl}/images/generations`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: modelName,
      prompt,
      n: 1,
      response_format: 'b64_json',
      ...(profile.extraBody ?? {}),
    }),
    signal: signal ?? AbortSignal.timeout(60000),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => res.statusText);
    return { ok: false, modelUsed: modelName, message: `Image API error (${res.status}): ${err.slice(0, 220)}` };
  }
  const json = (await res.json()) as {
    data?: Array<{ b64_json?: string; url?: string }>;
  };
  const item = json.data?.[0];
  if (item?.b64_json) {
    await fs.writeFile(targetPath, Buffer.from(item.b64_json, 'base64'));
  } else if (item?.url) {
    const imgRes = await fetch(item.url, { signal });
    if (!imgRes.ok) {
      return { ok: false, modelUsed: modelName, message: `Failed to download generated image (${imgRes.status}).` };
    }
    await fs.writeFile(targetPath, Buffer.from(await imgRes.arrayBuffer()));
  } else {
    return { ok: false, modelUsed: modelName, message: 'Image API returned neither b64_json nor url.' };
  }

  return {
    ok: true,
    filePath: targetPath,
    mimeType: 'image/png',
    modelUsed: modelName,
    message: `Generated image via ${profile.name} (${modelName}) and saved to ${targetPath}`,
  };
}

/**
 * Generates a video using the configured Video Generation profile:
 * - Google Veo (`veo-2.0-generate-001` via `:predictLongRunning` + polling)
 * - OpenAI-compatible / custom video endpoint (`/videos/generations`)
 */
export async function generateVideoWithProfile(params: {
  prompt: string;
  profile: ModelProfile;
  outputDir: string;
  savePath?: string;
  signal?: AbortSignal;
}): Promise<GeneratedMediaResult> {
  const { prompt, profile, outputDir, savePath, signal } = params;
  const apiKey = sanitizeApiKey(profile.apiKey);
  const isLocal = profile.baseUrl.includes('localhost') || profile.baseUrl.includes('127.0.0.1');
  if (!apiKey && !isLocal) {
    return {
      ok: false,
      modelUsed: profile.model,
      message: `Missing API key for video model "${profile.name}". Add it in Settings → API Models.`,
    };
  }

  const baseUrl = profile.baseUrl.replace(/\/+$/, '');
  const modelName = profile.model.replace(/^models\//, '');
  const targetPath = savePath
    ? path.isAbsolute(savePath)
      ? savePath
      : path.resolve(outputDir, savePath)
    : path.join(outputDir, 'generated', `vid-${makeSlug(prompt)}-${Date.now()}.mp4`);

  await fs.mkdir(path.dirname(targetPath), { recursive: true });

  if (profile.protocol === 'gemini' || modelName.toLowerCase().includes('veo')) {
    const startRes = await fetch(
      `${baseUrl}/models/${encodeURIComponent(modelName)}:predictLongRunning?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(profile.customHeaders ?? {}) },
        body: JSON.stringify({
          instances: [{ prompt }],
          parameters: { aspectRatio: '16:9' },
        }),
        signal: signal ?? AbortSignal.timeout(30000),
      },
    );
    if (!startRes.ok) {
      const err = await startRes.text().catch(() => startRes.statusText);
      return { ok: false, modelUsed: modelName, message: `Veo API error (${startRes.status}): ${err.slice(0, 220)}` };
    }
    const op = (await startRes.json()) as { name?: string };
    if (!op.name) {
      return { ok: false, modelUsed: modelName, message: 'Veo API did not return an operation name.' };
    }

    // Poll up to 120s (every 5s)
    for (let i = 0; i < 24; i++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      await new Promise((r) => setTimeout(r, 5000));
      const pollRes = await fetch(`${baseUrl}/${op.name}?key=${encodeURIComponent(apiKey)}`, { signal });
      if (!pollRes.ok) continue;
      const pollJson = (await pollRes.json()) as {
        done?: boolean;
        error?: { message?: string };
        response?: {
          generateVideoResponse?: {
            generatedSamples?: Array<{ video?: { uri?: string } }>;
          };
        };
      };
      if (pollJson.error) {
        return { ok: false, modelUsed: modelName, message: `Veo error: ${pollJson.error.message || 'unknown'}` };
      }
      if (pollJson.done) {
        const uri = pollJson.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri;
        if (!uri) {
          return { ok: false, modelUsed: modelName, message: 'Veo completed without a video URI.' };
        }
        const dlUrl = uri.includes('?') ? `${uri}&key=${encodeURIComponent(apiKey)}` : `${uri}?key=${encodeURIComponent(apiKey)}`;
        const vidRes = await fetch(dlUrl, { signal });
        if (!vidRes.ok) {
          return { ok: false, modelUsed: modelName, message: `Failed to download Veo video (${vidRes.status}).` };
        }
        await fs.writeFile(targetPath, Buffer.from(await vidRes.arrayBuffer()));
        return {
          ok: true,
          filePath: targetPath,
          mimeType: 'video/mp4',
          modelUsed: modelName,
          message: `Generated video via ${profile.name} (${modelName}) and saved to ${targetPath}`,
        };
      }
    }
    return { ok: false, modelUsed: modelName, message: 'Veo video generation timed out after 120s.' };
  }

  // OpenAI-compatible / custom video endpoint
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(profile.customHeaders ?? {}),
  };
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

  const res = await fetch(`${baseUrl}/videos/generations`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ model: modelName, prompt, ...(profile.extraBody ?? {}) }),
    signal: signal ?? AbortSignal.timeout(90000),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => res.statusText);
    return { ok: false, modelUsed: modelName, message: `Video API error (${res.status}): ${err.slice(0, 220)}` };
  }
  const json = (await res.json()) as { data?: Array<{ url?: string; b64_json?: string }> };
  const item = json.data?.[0];
  if (item?.b64_json) {
    await fs.writeFile(targetPath, Buffer.from(item.b64_json, 'base64'));
  } else if (item?.url) {
    const dl = await fetch(item.url, { signal });
    if (!dl.ok) return { ok: false, modelUsed: modelName, message: `Video download failed (${dl.status}).` };
    await fs.writeFile(targetPath, Buffer.from(await dl.arrayBuffer()));
  } else {
    return { ok: false, modelUsed: modelName, message: 'Video API returned no video URL or data.' };
  }

  return {
    ok: true,
    filePath: targetPath,
    mimeType: 'video/mp4',
    modelUsed: modelName,
    message: `Generated video via ${profile.name} (${modelName}) and saved to ${targetPath}`,
  };
}
