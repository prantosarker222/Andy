import type { ModelAccessTier, ModelDiscoveredMeta, ModelProfile } from '../../shared/types';
import { sanitizeApiKey } from '../storage/store';
import {
  extractRateLimitHeaders,
  LlmCompletionRequest,
  LlmMessage,
  LlmResponse,
  LlmStreamCallbacks,
  LlmToolCall,
  LlmToolDefinition,
  readSseStream,
  safeParseJsonArgs,
} from './types';

function buildHeaders(profile: ModelProfile): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const apiKey = sanitizeApiKey(profile.apiKey);
  if (apiKey) {
    headers['Authorization'] = `Bearer ${apiKey}`;
  }
  if (profile.customHeaders) {
    for (const [k, v] of Object.entries(profile.customHeaders)) {
      if (k.trim()) headers[k] = v;
    }
  }
  return headers;
}

function toOpenAiMessages(messages: LlmMessage[]): Array<Record<string, unknown>> {
  return messages.map((msg) => {
    if (msg.role === 'assistant' && msg.toolCalls && msg.toolCalls.length > 0) {
      return {
        role: 'assistant',
        content: msg.content || null,
        tool_calls: msg.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.arguments ?? {}),
          },
        })),
      };
    }
    if (msg.role === 'tool') {
      return {
        role: 'tool',
        tool_call_id: msg.toolCallId ?? '',
        content: msg.content,
      };
    }
    if (msg.role === 'user' && msg.images && msg.images.length > 0) {
      return {
        role: 'user',
        content: [
          { type: 'text', text: msg.content || 'Analyze the attached image(s).' },
          ...msg.images.map((img) => ({
            type: 'image_url',
            image_url: { url: img.dataUrl },
          })),
        ],
      };
    }
    return {
      role: msg.role,
      content: msg.content,
    };
  });
}

function toOpenAiTools(tools?: LlmToolDefinition[]) {
  if (!tools || tools.length === 0) return undefined;
  return tools.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));
}

export async function streamOpenAiCompletion(
  profile: ModelProfile,
  request: LlmCompletionRequest,
  callbacks: LlmStreamCallbacks,
  signal?: AbortSignal,
): Promise<LlmResponse> {
  const baseUrl = profile.baseUrl.replace(/\/+$/, '');
  const url = `${baseUrl}/chat/completions`;

  const body: Record<string, unknown> = {
    model: profile.model,
    messages: toOpenAiMessages(request.messages),
    stream: true,
  };

  const tools = toOpenAiTools(request.tools);
  if (tools) {
    body.tools = tools;
    body.tool_choice = 'auto';
  }
  if (typeof profile.temperature === 'number') {
    body.temperature = profile.temperature;
  }
  if (typeof profile.topP === 'number') {
    body.top_p = profile.topP;
  }
  if (typeof profile.maxTokens === 'number' && profile.maxTokens > 0) {
    body.max_tokens = profile.maxTokens;
  }
  if (profile.extraBody && typeof profile.extraBody === 'object') {
    Object.assign(body, profile.extraBody);
  }

  if (request.thinkingEffort) {
    const lowerUrl = profile.baseUrl.toLowerCase();
    const lowerModel = profile.model.toLowerCase();
    const isNimOrNemotron =
      lowerUrl.includes('nvidia.com') ||
      lowerModel.includes('nemotron') ||
      Boolean(profile.extraBody && 'chat_template_kwargs' in profile.extraBody);

    if (isNimOrNemotron) {
      const existingKwargs =
        body.chat_template_kwargs && typeof body.chat_template_kwargs === 'object'
          ? { ...(body.chat_template_kwargs as Record<string, unknown>) }
          : {};
      delete existingKwargs.low_effort;
      delete existingKwargs.medium_effort;

      if (request.thinkingEffort === 'off') {
        existingKwargs.enable_thinking = false;
      } else {
        existingKwargs.enable_thinking = true;
        body.max_tokens = Math.max(Number(body.max_tokens || 0), 16384);
      }
      body.chat_template_kwargs = existingKwargs;
    } else if (
      lowerUrl.includes('api.openai.com') &&
      /^(o1|o3|o4|gpt-5)/i.test(lowerModel) &&
      request.thinkingEffort !== 'off'
    ) {
      body.reasoning_effort = request.thinkingEffort;
    }
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: buildHeaders(profile),
    body: JSON.stringify(body),
    signal,
  });

  const rl = extractRateLimitHeaders(res.headers);
  if (rl) callbacks.onRateLimit?.(rl);

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    if (res.status === 401) {
      if (!sanitizeApiKey(profile.apiKey)) {
        throw new Error(
          'OpenAI-compatible API error (401): Missing API key. Open Settings → API Models, paste your API key, and click Save Settings.',
        );
      }
      throw new Error(
        `OpenAI-compatible API error (401): ${errText} — Check your API key in Settings → API Models and click Save Settings.`,
      );
    }
    throw new Error(`OpenAI-compatible API error (${res.status}): ${errText}`);
  }

  const contentType = res.headers.get('content-type') || '';
  if (!res.body || (!contentType.includes('text/event-stream') && contentType.includes('application/json'))) {
    const json = (await res.json()) as {
      choices?: Array<{
        message?: {
          content?: string;
          reasoning_content?: string;
          tool_calls?: Array<{
            id?: string;
            function?: { name?: string; arguments?: string };
          }>;
        };
        finish_reason?: string;
      }>;
    };
    const choice = json.choices?.[0];
    const text = choice?.message?.content ?? '';
    const thinking = choice?.message?.reasoning_content ?? '';
    if (thinking) callbacks.onThinkingDelta?.(thinking);
    if (text) callbacks.onTextDelta?.(text);
    const toolCalls: LlmToolCall[] = (choice?.message?.tool_calls ?? []).map((tc, idx) => ({
      id: tc.id || `call_${idx}_${Date.now()}`,
      name: tc.function?.name || '',
      arguments: safeParseJsonArgs(tc.function?.arguments || '{}'),
    }));
    return { text, thinking, toolCalls, finishReason: choice?.finish_reason };
  }

  let text = '';
  let thinking = '';
  let finishReason: string | undefined;
  const toolAcc = new Map<number, { id: string; name: string; args: string }>();

  await readSseStream(
    res.body,
    (_eventName, data) => {
      if (data === '[DONE]') return;
      let parsed: {
        choices?: Array<{
          delta?: {
            content?: string | null;
            reasoning_content?: string | null;
            reasoning?: string | null;
            tool_calls?: Array<{
              index?: number;
              id?: string;
              function?: { name?: string; arguments?: string };
            }>;
          };
          finish_reason?: string | null;
        }>;
      };
      try {
        parsed = JSON.parse(data);
      } catch {
        return;
      }

      const choice = parsed.choices?.[0];
      if (!choice) return;
      if (choice.finish_reason) finishReason = choice.finish_reason;

      const delta = choice.delta;
      if (!delta) return;

      const reasonChunk = delta.reasoning_content ?? delta.reasoning;
      if (reasonChunk) {
        thinking += reasonChunk;
        callbacks.onThinkingDelta?.(reasonChunk);
      }

      if (delta.content) {
        text += delta.content;
        callbacks.onTextDelta?.(delta.content);
      }

      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          const idx = tc.index ?? 0;
          const existing = toolAcc.get(idx) ?? {
            id: tc.id || `call_${idx}_${Date.now()}`,
            name: '',
            args: '',
          };
          if (tc.id) existing.id = tc.id;
          if (tc.function?.name) existing.name += tc.function.name;
          if (tc.function?.arguments) existing.args += tc.function.arguments;
          toolAcc.set(idx, existing);
        }
      }
    },
    signal,
  );

  const toolCalls: LlmToolCall[] = Array.from(toolAcc.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, item]) => ({
      id: item.id,
      name: item.name,
      arguments: safeParseJsonArgs(item.args),
    }))
    .filter((tc) => Boolean(tc.name));

  return { text, thinking, toolCalls, finishReason };
}

interface RawOpenAiModelItem {
  id?: string;
  name?: string;
  description?: string;
  context_length?: number;
  context_window?: number;
  input_token_limit?: number;
  output_token_limit?: number;
  max_output_tokens?: number;
  max_completion_tokens?: number;
  top_provider?: {
    context_length?: number;
    max_completion_tokens?: number;
  };
  pricing?: {
    prompt?: string | number;
    completion?: string | number;
  };
}

function parsePositiveNum(val: unknown): number | undefined {
  const n = typeof val === 'number' ? val : typeof val === 'string' ? Number(val) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
}

function extractOpenAiModelMeta(item: RawOpenAiModelItem, baseUrl: string): ModelDiscoveredMeta | undefined {
  const inputLimit =
    parsePositiveNum(item.input_token_limit) ??
    parsePositiveNum(item.context_length) ??
    parsePositiveNum(item.context_window) ??
    parsePositiveNum(item.top_provider?.context_length);
  const outputLimit =
    parsePositiveNum(item.output_token_limit) ??
    parsePositiveNum(item.max_output_tokens) ??
    parsePositiveNum(item.max_completion_tokens) ??
    parsePositiveNum(item.top_provider?.max_completion_tokens);
  const description = typeof item.description === 'string' && item.description.trim()
    ? item.description.trim().slice(0, 220)
    : undefined;
  const displayName = typeof item.name === 'string' && item.name.trim()
    ? item.name.trim().slice(0, 120)
    : undefined;

  let accessTier: ModelAccessTier | undefined;
  let freeLimitHint: string | undefined;
  if (/localhost|127\.0\.0\.1/i.test(baseUrl)) {
    accessTier = 'local';
    freeLimitHint = 'Local / Unlimited';
  } else if (item.pricing && (item.pricing.prompt !== undefined || item.pricing.completion !== undefined)) {
    const p = Number(item.pricing.prompt ?? 0);
    const c = Number(item.pricing.completion ?? 0);
    if (Number.isFinite(p) && Number.isFinite(c)) {
      if (p === 0 && c === 0) {
        accessTier = 'free';
        freeLimitHint = 'Free tier ($0 pricing)';
      } else if (p > 0 || c > 0) {
        accessTier = 'paid';
      }
    }
  }

  if (!inputLimit && !outputLimit && !description && !displayName && !accessTier) {
    return undefined;
  }
  return {
    displayName,
    description,
    inputLimit,
    outputLimit,
    contextWindow: inputLimit,
    accessTier,
    freeLimitHint,
    metadataSource: inputLimit || outputLimit || description || accessTier === 'free' || accessTier === 'paid' ? 'api' : 'estimated',
  };
}

export async function listOpenAiModels(
  profile: ModelProfile,
): Promise<{
  ok: boolean;
  models: string[];
  metadata?: Record<string, ModelDiscoveredMeta>;
  error?: string;
}> {
  const baseUrl = profile.baseUrl.replace(/\/+$/, '');
  try {
    const res = await fetch(`${baseUrl}/models`, {
      method: 'GET',
      headers: buildHeaders(profile),
    });
    if (!res.ok) {
      const err = await res.text().catch(() => res.statusText);
      return { ok: false, models: [], error: `HTTP ${res.status}: ${err}` };
    }
    const json = (await res.json()) as {
      data?: RawOpenAiModelItem[];
      models?: RawOpenAiModelItem[];
    };
    const rawItems = [...(json.data ?? []), ...(json.models ?? [])];
    const idSet = new Set<string>();
    const metadata: Record<string, ModelDiscoveredMeta> = {};
    for (const item of rawItems) {
      const id = (item.id || item.name || '').trim();
      if (!id) continue;
      idSet.add(id);
      const meta = extractOpenAiModelMeta(item, baseUrl);
      if (meta && !metadata[id]) {
        metadata[id] = meta;
      }
    }
    return {
      ok: true,
      models: Array.from(idSet).sort(),
      metadata: Object.keys(metadata).length > 0 ? metadata : undefined,
    };
  } catch (err) {
    return { ok: false, models: [], error: err instanceof Error ? err.message : String(err) };
  }
}
