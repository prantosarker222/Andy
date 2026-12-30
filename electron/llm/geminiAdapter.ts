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
} from './types';

function sanitizeGeminiSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(sanitizeGeminiSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const cleaned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema as Record<string, unknown>)) {
    if (k === 'additionalProperties' || k === '$schema' || k === 'default') continue;
    cleaned[k] = sanitizeGeminiSchema(v);
  }
  return cleaned;
}

function toGeminiPayload(messages: LlmMessage[], tools?: LlmToolDefinition[]) {
  const systemTexts: string[] = [];
  const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [];
  const callIdToName = new Map<string, string>();

  for (const msg of messages) {
    if (msg.role === 'system') {
      if (msg.content.trim()) systemTexts.push(msg.content);
      continue;
    }
    if (msg.role === 'user') {
      const parts: Array<Record<string, unknown>> = [{ text: msg.content || 'Analyze the attached image(s).' }];
      if (msg.images && msg.images.length > 0) {
        for (const img of msg.images) {
          const commaIdx = img.dataUrl.indexOf(',');
          const b64 = commaIdx !== -1 ? img.dataUrl.slice(commaIdx + 1) : img.dataUrl;
          parts.push({ inlineData: { mimeType: img.mimeType || 'image/png', data: b64 } });
        }
      }
      contents.push({ role: 'user', parts });
      continue;
    }
    if (msg.role === 'assistant') {
      const parts: Array<Record<string, unknown>> = [];
      if (msg.content) parts.push({ text: msg.content });
      if (msg.toolCalls) {
        for (const tc of msg.toolCalls) {
          callIdToName.set(tc.id, tc.name);
          parts.push({ functionCall: { name: tc.name, args: tc.arguments ?? {} } });
        }
      }
      if (parts.length > 0) contents.push({ role: 'model', parts });
      continue;
    }
    if (msg.role === 'tool') {
      const fnName = msg.toolName || (msg.toolCallId ? callIdToName.get(msg.toolCallId) : undefined) || 'tool';
      let responseObj: Record<string, unknown>;
      try {
        const parsed = JSON.parse(msg.content);
        responseObj =
          parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : { result: parsed };
      } catch {
        responseObj = { output: msg.content };
      }
      const part = { functionResponse: { name: fnName, response: responseObj } };
      const prev = contents[contents.length - 1];
      if (prev && prev.role === 'user' && prev.parts.every((p) => 'functionResponse' in p)) {
        prev.parts.push(part);
      } else {
        contents.push({ role: 'user', parts: [part] });
      }
    }
  }

  const payload: Record<string, unknown> = { contents };
  if (systemTexts.length > 0) {
    payload.systemInstruction = { parts: [{ text: systemTexts.join('\n\n') }] };
  }
  if (tools && tools.length > 0) {
    payload.tools = [
      {
        functionDeclarations: tools.map((t) => ({
          name: t.name,
          description: t.description,
          parameters: sanitizeGeminiSchema(t.parameters),
        })),
      },
    ];
  }
  return payload;
}

export async function streamGeminiCompletion(
  profile: ModelProfile,
  request: LlmCompletionRequest,
  callbacks: LlmStreamCallbacks,
  signal?: AbortSignal,
): Promise<LlmResponse> {
  const baseUrl = profile.baseUrl.replace(/\/+$/, '');
  const modelName = profile.model.replace(/^models\//, '');
  const url = `${baseUrl}/models/${encodeURIComponent(modelName)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(sanitizeApiKey(profile.apiKey))}`;

  const payload = toGeminiPayload(request.messages, request.tools);
  const generationConfig: Record<string, unknown> = {};
  if (typeof profile.temperature === 'number') generationConfig.temperature = profile.temperature;
  if (typeof profile.topP === 'number') generationConfig.topP = profile.topP;
  if (typeof profile.maxTokens === 'number' && profile.maxTokens > 0) {
    generationConfig.maxOutputTokens = profile.maxTokens;
  }
  if (request.thinkingEffort && /(2\.5|thinking|gemini-3)/i.test(profile.model)) {
    const isPro = profile.model.toLowerCase().includes('2.5-pro');
    const budgetMap = { off: isPro ? 128 : 0, low: 2048, medium: 8192, high: 24576 } as const;
    generationConfig.thinkingConfig = { thinkingBudget: budgetMap[request.thinkingEffort] };
  }
  if (Object.keys(generationConfig).length > 0) payload.generationConfig = generationConfig;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(profile.customHeaders ?? {}) },
    body: JSON.stringify(payload),
    signal,
  });

  const rl = extractRateLimitHeaders(res.headers);
  if (rl) callbacks.onRateLimit?.(rl);

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`Gemini API error (${res.status}): ${errText}`);
  }
  if (!res.body) throw new Error('Gemini API returned an empty response body.');

  let text = '';
  let thinking = '';
  let finishReason: string | undefined;
  const toolCalls: LlmToolCall[] = [];
  let callCounter = 0;

  await readSseStream(
    res.body,
    (_eventName, data) => {
      if (data === '[DONE]') return;
      let parsed: {
        candidates?: Array<{
          finishReason?: string;
          content?: {
            parts?: Array<{
              text?: string;
              thought?: boolean;
              functionCall?: { name?: string; args?: Record<string, unknown> };
            }>;
          };
        }>;
      };
      try {
        parsed = JSON.parse(data);
      } catch {
        return;
      }

      const candidate = parsed.candidates?.[0];
      if (!candidate) return;
      if (candidate.finishReason) finishReason = candidate.finishReason;

      for (const part of candidate.content?.parts ?? []) {
        if (part.thought && part.text) {
          thinking += part.text;
          callbacks.onThinkingDelta?.(part.text);
        } else if (part.text) {
          text += part.text;
          callbacks.onTextDelta?.(part.text);
        }
        if (part.functionCall?.name) {
          callCounter += 1;
          toolCalls.push({
            id: `gemini_call_${callCounter}_${Date.now()}`,
            name: part.functionCall.name,
            arguments: part.functionCall.args ?? {},
          });
        }
      }
    },
    signal,
  );

  return { text, thinking, toolCalls, finishReason };
}

export async function listGeminiModels(
  profile: ModelProfile,
): Promise<{
  ok: boolean;
  models: string[];
  metadata?: Record<string, ModelDiscoveredMeta>;
  error?: string;
}> {
  const baseUrl = profile.baseUrl.replace(/\/+$/, '');
  try {
    const res = await fetch(`${baseUrl}/models?key=${encodeURIComponent(sanitizeApiKey(profile.apiKey))}`, {
      method: 'GET',
      headers: profile.customHeaders ?? {},
    });
    if (!res.ok) {
      const err = await res.text().catch(() => res.statusText);
      return { ok: false, models: [], error: `HTTP ${res.status}: ${err}` };
    }
    const json = (await res.json()) as {
      models?: Array<{
        name?: string;
        displayName?: string;
        description?: string;
        inputTokenLimit?: number;
        outputTokenLimit?: number;
        supportedGenerationMethods?: string[];
      }>;
    };
    const idSet = new Set<string>();
    const metadata: Record<string, ModelDiscoveredMeta> = {};
    for (const m of json.models ?? []) {
      const methods = m.supportedGenerationMethods;
      const supportsChat = !methods || methods.includes('generateContent');
      const supportsEmbed = Boolean(methods?.includes('embedContent') || methods?.includes('batchEmbedContents'));
      if (!supportsChat && !supportsEmbed) continue;
      const id = (m.name || '').replace(/^models\//, '').trim();
      if (!id) continue;
      idSet.add(id);
      const inputLimit = typeof m.inputTokenLimit === 'number' && m.inputTokenLimit > 0 ? m.inputTokenLimit : undefined;
      const outputLimit = typeof m.outputTokenLimit === 'number' && m.outputTokenLimit > 0 ? m.outputTokenLimit : undefined;
      metadata[id] = {
        displayName: m.displayName?.trim() || undefined,
        description: m.description?.trim().slice(0, 220) || undefined,
        inputLimit,
        outputLimit,
        contextWindow: inputLimit,
        metadataSource: 'api',
      };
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
