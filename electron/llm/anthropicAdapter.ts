import type { ModelDiscoveredMeta, ModelProfile } from '../../shared/types';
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

function buildAnthropicHeaders(profile: ModelProfile): Record<string, string> {
  return {
    'content-type': 'application/json',
    'x-api-key': sanitizeApiKey(profile.apiKey),
    'anthropic-version': '2023-06-01',
    ...(profile.customHeaders ?? {}),
  };
}

function toAnthropicMessages(messages: LlmMessage[]) {
  const systemParts: string[] = [];
  const formatted: Array<{ role: 'user' | 'assistant'; content: unknown }> = [];

  for (const msg of messages) {
    if (msg.role === 'system') {
      if (msg.content.trim()) systemParts.push(msg.content);
      continue;
    }
    if (msg.role === 'user') {
      if (msg.images && msg.images.length > 0) {
        const blocks: Array<Record<string, unknown>> = msg.images.map((img) => {
          const commaIdx = img.dataUrl.indexOf(',');
          const b64 = commaIdx !== -1 ? img.dataUrl.slice(commaIdx + 1) : img.dataUrl;
          return {
            type: 'image',
            source: {
              type: 'base64',
              media_type: img.mimeType || 'image/png',
              data: b64,
            },
          };
        });
        blocks.push({ type: 'text', text: msg.content || 'Analyze the attached image(s).' });
        formatted.push({ role: 'user', content: blocks });
      } else {
        formatted.push({ role: 'user', content: msg.content });
      }
      continue;
    }
    if (msg.role === 'assistant') {
      const blocks: Array<Record<string, unknown>> = [];
      if (msg.content) blocks.push({ type: 'text', text: msg.content });
      if (msg.toolCalls) {
        for (const tc of msg.toolCalls) {
          blocks.push({ type: 'tool_use', id: tc.id, name: tc.name, input: tc.arguments ?? {} });
        }
      }
      formatted.push({ role: 'assistant', content: blocks.length > 0 ? blocks : '' });
      continue;
    }
    if (msg.role === 'tool') {
      const block = { type: 'tool_result', tool_use_id: msg.toolCallId ?? '', content: msg.content };
      const prev = formatted[formatted.length - 1];
      if (prev && prev.role === 'user' && Array.isArray(prev.content)) {
        (prev.content as Array<unknown>).push(block);
      } else {
        formatted.push({ role: 'user', content: [block] });
      }
    }
  }

  return { system: systemParts.join('\n\n') || undefined, messages: formatted };
}

function toAnthropicTools(tools?: LlmToolDefinition[]) {
  if (!tools || tools.length === 0) return undefined;
  return tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
}

export async function streamAnthropicCompletion(
  profile: ModelProfile,
  request: LlmCompletionRequest,
  callbacks: LlmStreamCallbacks,
  signal?: AbortSignal,
): Promise<LlmResponse> {
  const baseUrl = profile.baseUrl.replace(/\/+$/, '');
  const { system, messages } = toAnthropicMessages(request.messages);

  const body: Record<string, unknown> = {
    model: profile.model,
    messages,
    max_tokens: profile.maxTokens && profile.maxTokens > 0 ? profile.maxTokens : 8192,
    stream: true,
  };
  if (system) body.system = system;
  const tools = toAnthropicTools(request.tools);
  if (tools) body.tools = tools;

  const supportsThinking = /(claude-3-7|claude-sonnet-4|claude-opus-4|claude-4)/i.test(profile.model);
  if (request.thinkingEffort && request.thinkingEffort !== 'off' && supportsThinking) {
    const budgetMap = { low: 2048, medium: 6000, high: 12000 } as const;
    const budget = budgetMap[request.thinkingEffort];
    body.thinking = { type: 'enabled', budget_tokens: budget };
    body.max_tokens = Math.max(Number(body.max_tokens || 0), budget + 4096);
  } else {
    if (typeof profile.temperature === 'number') body.temperature = profile.temperature;
    if (typeof profile.topP === 'number') body.top_p = profile.topP;
  }

  const res = await fetch(`${baseUrl}/messages`, {
    method: 'POST',
    headers: buildAnthropicHeaders(profile),
    body: JSON.stringify(body),
    signal,
  });

  const rl = extractRateLimitHeaders(res.headers);
  if (rl) callbacks.onRateLimit?.(rl);

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`Anthropic API error (${res.status}): ${errText}`);
  }
  if (!res.body) throw new Error('Anthropic API returned an empty response body.');

  let text = '';
  let thinking = '';
  let finishReason: string | undefined;
  const activeBlocks = new Map<
    number,
    { type: 'text' | 'thinking' | 'tool_use'; id?: string; name?: string; jsonInput?: string }
  >();
  const toolCalls: LlmToolCall[] = [];

  await readSseStream(
    res.body,
    (_eventName, data) => {
      if (data === '[DONE]') return;
      let parsed: {
        type?: string;
        index?: number;
        content_block?: { type?: string; id?: string; name?: string };
        delta?: { type?: string; text?: string; thinking?: string; partial_json?: string; stop_reason?: string };
      };
      try {
        parsed = JSON.parse(data);
      } catch {
        return;
      }

      if (parsed.type === 'content_block_start' && typeof parsed.index === 'number' && parsed.content_block) {
        const blockType = parsed.content_block.type;
        if (blockType === 'tool_use') {
          activeBlocks.set(parsed.index, {
            type: 'tool_use',
            id: parsed.content_block.id || `tool_${parsed.index}_${Date.now()}`,
            name: parsed.content_block.name || '',
            jsonInput: '',
          });
        } else if (blockType === 'thinking') {
          activeBlocks.set(parsed.index, { type: 'thinking' });
        } else {
          activeBlocks.set(parsed.index, { type: 'text' });
        }
      } else if (parsed.type === 'content_block_delta' && typeof parsed.index === 'number' && parsed.delta) {
        const block = activeBlocks.get(parsed.index);
        if (parsed.delta.type === 'text_delta' && parsed.delta.text) {
          text += parsed.delta.text;
          callbacks.onTextDelta?.(parsed.delta.text);
        } else if (parsed.delta.type === 'thinking_delta' && parsed.delta.thinking) {
          thinking += parsed.delta.thinking;
          callbacks.onThinkingDelta?.(parsed.delta.thinking);
        } else if (parsed.delta.type === 'input_json_delta' && block?.type === 'tool_use') {
          block.jsonInput = (block.jsonInput || '') + (parsed.delta.partial_json || '');
        }
      } else if (parsed.type === 'content_block_stop' && typeof parsed.index === 'number') {
        const block = activeBlocks.get(parsed.index);
        if (block?.type === 'tool_use' && block.name) {
          toolCalls.push({
            id: block.id || `tool_${parsed.index}`,
            name: block.name,
            arguments: safeParseJsonArgs(block.jsonInput || '{}'),
          });
        }
        activeBlocks.delete(parsed.index);
      } else if (parsed.type === 'message_delta' && parsed.delta?.stop_reason) {
        finishReason = parsed.delta.stop_reason;
      }
    },
    signal,
  );

  return { text, thinking, toolCalls, finishReason };
}

const ANTHROPIC_FALLBACK_MODELS = [
  'claude-sonnet-4-20250514',
  'claude-3-7-sonnet-20250219',
  'claude-3-5-sonnet-20241022',
  'claude-3-5-haiku-20241022',
];

export async function listAnthropicModels(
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
      headers: buildAnthropicHeaders(profile),
    });
    if (res.status === 404) return { ok: true, models: ANTHROPIC_FALLBACK_MODELS };
    if (!res.ok) {
      const err = await res.text().catch(() => res.statusText);
      return { ok: false, models: [], error: `HTTP ${res.status}: ${err}` };
    }
    const json = (await res.json()) as {
      data?: Array<{ id?: string; display_name?: string; max_tokens?: number }>;
    };
    const ids: string[] = [];
    const metadata: Record<string, ModelDiscoveredMeta> = {};
    for (const m of json.data ?? []) {
      const id = (m.id || '').trim();
      if (!id) continue;
      ids.push(id);
      if (m.display_name || m.max_tokens) {
        metadata[id] = {
          displayName: m.display_name?.trim() || undefined,
          outputLimit: typeof m.max_tokens === 'number' && m.max_tokens > 0 ? m.max_tokens : undefined,
          metadataSource: 'api',
        };
      }
    }
    return {
      ok: true,
      models: ids.length > 0 ? ids : ANTHROPIC_FALLBACK_MODELS,
      metadata: Object.keys(metadata).length > 0 ? metadata : undefined,
    };
  } catch (err) {
    return { ok: false, models: [], error: err instanceof Error ? err.message : String(err) };
  }
}
