import type { ModelDiscoveredMeta, ModelProfile } from '../../shared/types';
import { listAnthropicModels, streamAnthropicCompletion } from './anthropicAdapter';
import { listGeminiModels, streamGeminiCompletion } from './geminiAdapter';
import { listOpenAiModels, streamOpenAiCompletion } from './openaiAdapter';
import type { LlmCompletionRequest, LlmResponse, LlmStreamCallbacks } from './types';

export async function streamCompletion(
  profile: ModelProfile,
  request: LlmCompletionRequest,
  callbacks: LlmStreamCallbacks,
  signal?: AbortSignal,
): Promise<LlmResponse> {
  switch (profile.protocol) {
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
  switch (profile.protocol) {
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
  try {
    const res = await streamCompletion(
      profile,
      { messages: [{ role: 'user', content: 'Reply with OK.' }], thinkingEffort: 'off' },
      {},
      AbortSignal.timeout(20000),
    );
    const latencyMs = Date.now() - started;
    const preview = res.text.trim().slice(0, 60) || '(connected)';
    return { ok: true, latencyMs, message: `Connected to ${profile.model} (${latencyMs} ms): ${preview}` };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
