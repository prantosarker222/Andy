import type { ModelDiscoveredMeta, ModelProfile, ThinkingEffort } from '../../shared/types';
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

const UNSUPPORTED_SCHEMA_KEYS = new Set([
  'additionalProperties',
  '$schema',
  '$id',
  '$defs',
  'definitions',
  'default',
  'title',
  'examples',
  'const',
  'patternProperties',
  'propertyNames',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'minLength',
  'maxLength',
  'pattern',
]);

export function sanitizeGeminiSchema(schema: unknown, isRoot = false): unknown {
  if (Array.isArray(schema)) return schema.map((item) => sanitizeGeminiSchema(item, false));
  if (!schema || typeof schema !== 'object') return schema;

  const raw = schema as Record<string, unknown>;
  const cleaned: Record<string, unknown> = {};

  for (const [k, v] of Object.entries(raw)) {
    if (UNSUPPORTED_SCHEMA_KEYS.has(k)) continue;
    if (k === 'type' && Array.isArray(v)) {
      const nonNull = v.filter((item) => item !== 'null');
      if (nonNull.length < v.length) {
        cleaned.nullable = true;
      }
      if (nonNull.length > 0) {
        cleaned.type = nonNull[0];
      }
      continue;
    }
    if (k === 'properties' && v && typeof v === 'object' && !Array.isArray(v)) {
      const props: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, unknown>)) {
        props[pk] = sanitizeGeminiSchema(pv, false);
      }
      cleaned.properties = props;
      continue;
    }
    cleaned[k] = sanitizeGeminiSchema(v, false);
  }

  const isObj =
    cleaned.type === 'object' ||
    cleaned.type === 'OBJECT' ||
    (!cleaned.type && cleaned.properties !== undefined);

  if (isObj) {
    const props =
      cleaned.properties && typeof cleaned.properties === 'object' && !Array.isArray(cleaned.properties)
        ? (cleaned.properties as Record<string, unknown>)
        : {};
    const propKeys = Object.keys(props);
    if (propKeys.length === 0) {
      if (!isRoot) {
        return {
          type: 'string',
          description:
            typeof raw.description === 'string' && raw.description.trim()
              ? raw.description.trim()
              : 'JSON string',
        };
      }
      delete cleaned.properties;
      delete cleaned.required;
    } else if (Array.isArray(cleaned.required)) {
      const validReq = cleaned.required.filter(
        (key): key is string => typeof key === 'string' && propKeys.includes(key),
      );
      if (validReq.length > 0) {
        cleaned.required = validReq;
      } else {
        delete cleaned.required;
      }
    }
  } else if (Array.isArray(cleaned.required)) {
    delete cleaned.required;
  }

  return cleaned;
}

type GeminiPart = Record<string, unknown>;
type GeminiContent = { role: 'user' | 'model'; parts: GeminiPart[] };

function appendTurn(contents: GeminiContent[], role: 'user' | 'model', parts: GeminiPart[]) {
  if (parts.length === 0) return;
  const prev = contents[contents.length - 1];
  if (prev && prev.role === role) {
    prev.parts.push(...parts);
  } else {
    contents.push({ role, parts: [...parts] });
  }
}

export function buildGeminiThinkingConfig(
  modelName: string,
  thinkingEffort: ThinkingEffort | undefined,
  maxOutputTokens?: number,
): { thinkingConfig?: Record<string, unknown>; bumpedMaxOutputTokens?: number } {
  const clean = modelName.replace(/^models\//, '').toLowerCase();
  if (/(gemma|image|tts|embed|\baqa\b|gemini-1\.5)/i.test(clean)) {
    return {};
  }
  if (/gemini-2\.0/i.test(clean) && !/thinking/i.test(clean)) {
    return {};
  }
  if (!thinkingEffort && typeof maxOutputTokens === 'number' && maxOutputTokens <= 32) {
    return {};
  }
  if (!thinkingEffort) {
    return {};
  }

  const isGemini3Plus = /gemini-[3-9]/i.test(clean);
  if (isGemini3Plus) {
    const levelMap: Record<ThinkingEffort, string> = {
      off: 'LOW',
      low: 'LOW',
      medium: 'MEDIUM',
      high: 'HIGH',
    };
    return {
      thinkingConfig: {
        thinkingLevel: levelMap[thinkingEffort],
        includeThoughts: thinkingEffort !== 'off',
      },
    };
  }

  if (/(gemini-2\.5|thinking)/i.test(clean)) {
    const isPro = clean.includes('2.5-pro');
    const budgetMap: Record<ThinkingEffort, number> = {
      off: isPro ? 128 : 0,
      low: 2048,
      medium: 8192,
      high: 24576,
    };
    const budget = budgetMap[thinkingEffort];
    const cfg: Record<string, unknown> = {
      thinkingBudget: budget,
      includeThoughts: thinkingEffort !== 'off',
    };
    const bumpedMaxOutputTokens =
      typeof maxOutputTokens === 'number' && maxOutputTokens > 0 && maxOutputTokens <= budget
        ? budget + Math.max(maxOutputTokens, 512)
        : undefined;
    return { thinkingConfig: cfg, bumpedMaxOutputTokens };
  }

  return {};
}

export function toGeminiPayload(
  messages: LlmMessage[],
  tools?: LlmToolDefinition[],
  modelName = '',
) {
  const cleanModel = modelName.replace(/^models\//, '').trim();
  const isGemma = /^gemma/i.test(cleanModel);
  const requiresThoughtSignature = /gemini-[3-9]/i.test(cleanModel);

  const systemTexts: string[] = [];
  const rawContents: GeminiContent[] = [];
  const callIdToName = new Map<string, string>();

  for (const msg of messages) {
    if (msg.role === 'system') {
      if (msg.content.trim()) systemTexts.push(msg.content);
      continue;
    }
    if (msg.role === 'user') {
      const parts: GeminiPart[] = [{ text: msg.content || 'Analyze the attached image(s).' }];
      if (msg.images && msg.images.length > 0) {
        for (const img of msg.images) {
          const commaIdx = img.dataUrl.indexOf(',');
          const b64 = commaIdx !== -1 ? img.dataUrl.slice(commaIdx + 1) : img.dataUrl;
          parts.push({ inlineData: { mimeType: img.mimeType || 'image/png', data: b64 } });
        }
      }
      appendTurn(rawContents, 'user', parts);
      continue;
    }
    if (msg.role === 'assistant') {
      const parts: GeminiPart[] = [];
      if (msg.content) parts.push({ text: msg.content });
      if (msg.toolCalls && msg.toolCalls.length > 0) {
        for (const tc of msg.toolCalls) {
          callIdToName.set(tc.id, tc.name);
          if (isGemma) {
            parts.push({ text: `[Tool call: ${tc.name}(${JSON.stringify(tc.arguments ?? {})})]` });
          } else {
            const sig =
              tc.thoughtSignature ||
              (requiresThoughtSignature ? 'skip_thought_signature_validator' : undefined);
            parts.push({
              functionCall: { name: tc.name, args: tc.arguments ?? {} },
              ...(sig ? { thoughtSignature: sig } : {}),
            });
          }
        }
      }
      appendTurn(rawContents, 'model', parts);
      continue;
    }
    if (msg.role === 'tool') {
      const fnName = msg.toolName || (msg.toolCallId ? callIdToName.get(msg.toolCallId) : undefined) || 'tool';
      if (isGemma) {
        appendTurn(rawContents, 'user', [{ text: `[Tool result (${fnName}): ${msg.content}]` }]);
      } else {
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
        appendTurn(rawContents, 'user', [{ functionResponse: { name: fnName, response: responseObj } }]);
      }
    }
  }

  // Strip orphaned functionCall / functionResponse pairs so Gemini doesn't reject with HTTP 400
  let contents: GeminiContent[] = rawContents;
  if (!isGemma) {
    const cleaned: GeminiContent[] = [];
    for (let i = 0; i < rawContents.length; i++) {
      const cur = rawContents[i];
      const next = rawContents[i + 1];
      const prev = cleaned[cleaned.length - 1];

      let parts = cur.parts;
      if (cur.role === 'model' && parts.some((p) => 'functionCall' in p)) {
        const nextHasResponse = Boolean(next && next.role === 'user' && next.parts.some((p) => 'functionResponse' in p));
        if (!nextHasResponse) {
          const dropped = parts.filter((p) => 'functionCall' in p);
          parts = parts.filter((p) => !('functionCall' in p));
          if (parts.length === 0 && dropped.length > 0) {
            const summary = dropped
              .map((p) => (p.functionCall as { name?: string })?.name || 'tool')
              .join(', ');
            parts = [{ text: `[Unfinished tool call: ${summary}]` }];
          }
        }
      } else if (cur.role === 'user' && parts.some((p) => 'functionResponse' in p)) {
        const prevHasCall = Boolean(prev && prev.role === 'model' && prev.parts.some((p) => 'functionCall' in p));
        if (!prevHasCall) {
          const dropped = parts.filter((p) => 'functionResponse' in p);
          parts = parts.filter((p) => !('functionResponse' in p));
          if (parts.length === 0 && dropped.length > 0) {
            parts = [{ text: '[Previous tool result omitted]' }];
          }
        }
      }

      if (parts.length > 0) {
        appendTurn(cleaned, cur.role, parts);
      }
    }
    contents = cleaned;
  }

  // Fold system instructions into the first user turn for Gemma models
  if (isGemma && systemTexts.length > 0) {
    const sysPrefix = `Instructions:\n${systemTexts.join('\n\n')}`;
    const firstUser = contents.find((c) => c.role === 'user');
    if (firstUser) {
      firstUser.parts.unshift({ text: `${sysPrefix}\n\n` });
    } else {
      contents.unshift({ role: 'user', parts: [{ text: sysPrefix }] });
    }
  }

  // Ensure contents always starts with a user turn
  if (contents.length === 0 || contents[0].role !== 'user') {
    contents.unshift({ role: 'user', parts: [{ text: 'Continue.' }] });
  }

  const payload: Record<string, unknown> = { contents };
  if (!isGemma && systemTexts.length > 0) {
    payload.systemInstruction = { parts: [{ text: systemTexts.join('\n\n') }] };
  }
  if (!isGemma && tools && tools.length > 0) {
    const functionDeclarations = tools.map((t) => {
      const sanitized = sanitizeGeminiSchema(t.parameters, true) as Record<string, unknown> | undefined;
      const props =
        sanitized?.properties && typeof sanitized.properties === 'object' && !Array.isArray(sanitized.properties)
          ? Object.keys(sanitized.properties as Record<string, unknown>)
          : [];
      const decl: Record<string, unknown> = {
        name: t.name,
        description: t.description,
      };
      if (sanitized && props.length > 0) {
        decl.parameters = sanitized;
      }
      return decl;
    });
    payload.tools = [{ functionDeclarations }];
  }
  return payload;
}

export async function streamGeminiCompletion(
  profile: ModelProfile,
  request: LlmCompletionRequest,
  callbacks: LlmStreamCallbacks,
  signal?: AbortSignal,
): Promise<LlmResponse> {
  const apiKey = sanitizeApiKey(profile.apiKey);
  if (!apiKey) {
    throw new Error(
      'Gemini API error (401): Missing API key. Open Settings → API Models, paste your Google Gemini API key, and click Save Settings.',
    );
  }
  const baseUrl = profile.baseUrl.replace(/\/+$/, '');
  const modelName = profile.model.replace(/^models\//, '');
  const url = `${baseUrl}/models/${encodeURIComponent(modelName)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;

  const payload = toGeminiPayload(request.messages, request.tools, modelName);
  const generationConfig: Record<string, unknown> = {};
  if (typeof profile.temperature === 'number') generationConfig.temperature = profile.temperature;
  if (typeof profile.topP === 'number') generationConfig.topP = profile.topP;
  if (typeof profile.maxTokens === 'number' && profile.maxTokens > 0) {
    generationConfig.maxOutputTokens = profile.maxTokens;
  }

  const thinkingRes = buildGeminiThinkingConfig(
    modelName,
    request.thinkingEffort,
    typeof generationConfig.maxOutputTokens === 'number' ? generationConfig.maxOutputTokens : undefined,
  );
  if (thinkingRes.thinkingConfig) {
    generationConfig.thinkingConfig = thinkingRes.thinkingConfig;
  }
  if (thinkingRes.bumpedMaxOutputTokens) {
    generationConfig.maxOutputTokens = thinkingRes.bumpedMaxOutputTokens;
  }
  if (Object.keys(generationConfig).length > 0) {
    payload.generationConfig = generationConfig;
  }

  const doFetch = (body: Record<string, unknown>) =>
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(profile.customHeaders ?? {}) },
      body: JSON.stringify(body),
      signal,
    });

  let res = await doFetch(payload);
  let rl = extractRateLimitHeaders(res.headers);
  if (rl) callbacks.onRateLimit?.(rl);

  if (!res.ok) {
    let errText = await res.text().catch(() => res.statusText);
    if (
      res.status === 400 &&
      generationConfig.thinkingConfig &&
      /thinking/i.test(errText)
    ) {
      const retryGenConfig = { ...generationConfig };
      delete retryGenConfig.thinkingConfig;
      const retryPayload = { ...payload };
      if (Object.keys(retryGenConfig).length > 0) {
        retryPayload.generationConfig = retryGenConfig;
      } else {
        delete retryPayload.generationConfig;
      }
      res = await doFetch(retryPayload);
      rl = extractRateLimitHeaders(res.headers);
      if (rl) callbacks.onRateLimit?.(rl);
      if (!res.ok) {
        errText = await res.text().catch(() => res.statusText);
        throw new Error(`Gemini API error (${res.status}): ${errText}`);
      }
    } else {
      throw new Error(`Gemini API error (${res.status}): ${errText}`);
    }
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
              thoughtSignature?: string;
              thought_signature?: string;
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
          const sig = part.thoughtSignature ?? part.thought_signature;
          toolCalls.push({
            id: `gemini_call_${callCounter}_${Date.now()}`,
            name: part.functionCall.name,
            arguments: part.functionCall.args ?? {},
            ...(sig ? { thoughtSignature: sig } : {}),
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
  const apiKey = sanitizeApiKey(profile.apiKey);
  try {
    const idSet = new Set<string>();
    const metadata: Record<string, ModelDiscoveredMeta> = {};
    let pageToken = '';
    for (let page = 0; page < 5; page++) {
      const qs = new URLSearchParams({ pageSize: '1000', key: apiKey });
      if (pageToken) qs.set('pageToken', pageToken);
      const res = await fetch(`${baseUrl}/models?${qs.toString()}`, {
        method: 'GET',
        headers: profile.customHeaders ?? {},
      });
      if (!res.ok) {
        const err = await res.text().catch(() => res.statusText);
        if (page === 0) {
          return { ok: false, models: [], error: `HTTP ${res.status}: ${err}` };
        }
        break;
      }
      const json = (await res.json()) as {
        nextPageToken?: string;
        models?: Array<{
          name?: string;
          displayName?: string;
          description?: string;
          inputTokenLimit?: number;
          outputTokenLimit?: number;
          supportedGenerationMethods?: string[];
        }>;
      };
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
      if (!json.nextPageToken || json.nextPageToken === pageToken) break;
      pageToken = json.nextPageToken;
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
