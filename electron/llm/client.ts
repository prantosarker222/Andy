import type { ApiProtocol, ModelDiscoveredMeta, ModelProfile } from '../../shared/types';
import { listAnthropicModels, streamAnthropicCompletion } from './anthropicAdapter';
import { listGeminiModels, streamGeminiCompletion } from './geminiAdapter';
import { listOpenAiModels, streamOpenAiCompletion } from './openaiAdapter';
import type { LlmCompletionRequest, LlmResponse, LlmStreamCallbacks } from './types';

export function resolveEffectiveProtocol(profile: ModelProfile): ApiProtocol {
  const url = (profile.baseUrl || '').toLowerCase();
  if (url.includes('generativelanguage.googleapis.com')) {
    return url.includes('/openai') ? 'openai-compatible' : 'gemini';
  }
  return profile.protocol;
}

export async function streamCompletion(
  profile: ModelProfile,
  request: LlmCompletionRequest,
  callbacks: LlmStreamCallbacks,
  signal?: AbortSignal,
): Promise<LlmResponse> {
  switch (resolveEffectiveProtocol(profile)) {
    case 'gemini':
      return streamGeminiCompletion(profile, request, callbacks, signal);
    case 'anthropic':
      return streamAnthropicCompletion(profile, request, callbacks, signal);
    case 'openai-compatible':
    default:
      return streamOpenAiCompletion(profile, request, callbacks, signal);
  }
}

export async function listModels(
  profile: ModelProfile,
): Promise<{
  ok: boolean;
  models: string[];
  metadata?: Record<string, ModelDiscoveredMeta>;
  error?: string;
}> {
  switch (resolveEffectiveProtocol(profile)) {
    case 'gemini':
      return listGeminiModels(profile);
    case 'anthropic':
      return listAnthropicModels(profile);
    case 'openai-compatible':
    default:
      return listOpenAiModels(profile);
  }
}

export async function testConnection(
  profile: ModelProfile,
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const started = Date.now();
  const effectiveProtocol = resolveEffectiveProtocol(profile);
  const cleanProbeProfile: ModelProfile = {
    ...profile,
    protocol: effectiveProtocol,
    maxTokens: effectiveProtocol === 'gemini' ? 64 : 16,
    temperature: 0,
    extraBody: undefined,
  };
  try {
    const res = await streamCompletion(
      cleanProbeProfile,
      { messages: [{ role: 'user', content: 'Reply with OK.' }] },
      {},
      AbortSignal.timeout(25000),
    );
    const latencyMs = Date.now() - started;
    const preview = res.text.trim().slice(0, 60) || '(connected)';
    return { ok: true, latencyMs, message: `Connected to ${profile.model} (${latencyMs} ms): ${preview}` };
  } catch (firstErr) {
    const firstMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
    if (/\b(400|422)\b|temperature|max_tokens|maxOutputTokens|unsupported/i.test(firstMsg)) {
      try {
        const res = await streamCompletion(
          {
            ...profile,
            protocol: effectiveProtocol,
            maxTokens: Math.max(64, Math.min(profile.maxTokens ?? 128, 256)),
          },
          { messages: [{ role: 'user', content: 'Reply with OK.' }] },
          {},
          AbortSignal.timeout(25000),
        );
        const latencyMs = Date.now() - started;
        const preview = res.text.trim().slice(0, 60) || '(connected)';
        return { ok: true, latencyMs, message: `Connected to ${profile.model} (${latencyMs} ms): ${preview}` };
      } catch (retryErr) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          message: retryErr instanceof Error ? retryErr.message : String(retryErr),
        };
      }
    }
    return {
      ok: false,
      latencyMs: Date.now() - started,
      message: firstMsg,
    };
  }
}
