import type { ThinkingEffort } from '../../shared/types';

export interface LlmToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  thoughtSignature?: string;
}

export interface LlmImageAttachment {
  mimeType: string;
  dataUrl: string;
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  images?: LlmImageAttachment[];
  thinking?: string;
  toolCalls?: LlmToolCall[];
  toolCallId?: string;
  toolName?: string;
}

export interface LlmToolDefinition {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface LlmCompletionRequest {
  messages: LlmMessage[];
  tools?: LlmToolDefinition[];
  thinkingEffort?: ThinkingEffort;
}

export interface LlmRateLimitInfo {
  rpm?: number;
  tpm?: number;
  remainingRequests?: number;
  remainingTokens?: number;
  retryAfterSec?: number;
}

export function extractRateLimitHeaders(headers: Headers): LlmRateLimitInfo | null {
  const toNum = (v: string | null) => {
    if (!v) return undefined;
    const n = Number(v.trim());
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : undefined;
  };
  const rpm =
    toNum(headers.get('x-ratelimit-limit-requests')) ??
    toNum(headers.get('x-ratelimit-limit-requests-minute')) ??
    toNum(headers.get('anthropic-ratelimit-requests-limit')) ??
    toNum(headers.get('ratelimit-limit'));
  const tpm =
    toNum(headers.get('x-ratelimit-limit-tokens')) ??
    toNum(headers.get('x-ratelimit-limit-tokens-minute')) ??
    toNum(headers.get('anthropic-ratelimit-tokens-limit'));
  const remainingRequests =
    toNum(headers.get('x-ratelimit-remaining-requests')) ??
    toNum(headers.get('x-ratelimit-remaining-requests-minute')) ??
    toNum(headers.get('anthropic-ratelimit-requests-remaining'));
  const remainingTokens =
    toNum(headers.get('x-ratelimit-remaining-tokens')) ??
    toNum(headers.get('x-ratelimit-remaining-tokens-minute')) ??
    toNum(headers.get('anthropic-ratelimit-tokens-remaining'));
  const retryAfterSec = toNum(headers.get('retry-after'));
  if (
    rpm === undefined &&
    tpm === undefined &&
    remainingRequests === undefined &&
    remainingTokens === undefined &&
    retryAfterSec === undefined
  ) {
    return null;
  }
  return { rpm, tpm, remainingRequests, remainingTokens, retryAfterSec };
}

export interface LlmStreamCallbacks {
  onTextDelta?: (delta: string) => void;
  onThinkingDelta?: (delta: string) => void;
  onRateLimit?: (info: LlmRateLimitInfo) => void;
}

export interface LlmResponse {
  text: string;
  thinking: string;
  toolCalls: LlmToolCall[];
  finishReason?: string;
}

export function safeParseJsonArgs(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { value: parsed };
  } catch {
    return { _raw: trimmed };
  }
}

export async function readSseStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (eventName: string | null, data: string) => void,
  signal?: AbortSignal,
  chunkTimeoutMs = 30000,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const readWithTimeout = async () => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      return await Promise.race([
        reader.read(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            reject(new Error(`Model stream timed out (no data received for ${Math.round(chunkTimeoutMs / 1000)}s).`));
          }, chunkTimeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  const processBlock = (block: string) => {
    const lines = block.split(/\r?\n/);
    let eventName: string | null = null;
    const dataLines: string[] = [];

    for (const line of lines) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }

    if (dataLines.length > 0) {
      onEvent(eventName, dataLines.join('\n'));
    }
  };

  try {
    while (true) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const { done, value } = await readWithTimeout();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let sepIndex = buffer.search(/\r?\n\r?\n/);
      while (sepIndex !== -1) {
        const block = buffer.slice(0, sepIndex);
        const match = buffer.slice(sepIndex).match(/^\r?\n\r?\n/);
        const sepLen = match ? match[0].length : 2;
        buffer = buffer.slice(sepIndex + sepLen);
        if (block.trim()) {
          processBlock(block);
        }
        sepIndex = buffer.search(/\r?\n\r?\n/);
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      processBlock(buffer);
    }
  } finally {
    reader.releaseLock();
  }
}
