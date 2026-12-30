import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildGeminiThinkingConfig,
  listGeminiModels,
  sanitizeGeminiSchema,
  streamGeminiCompletion,
  toGeminiPayload,
} from '../electron/llm/geminiAdapter';
import { listModels, resolveEffectiveProtocol, streamCompletion, testConnection } from '../electron/llm/client';
import { classifyModelRole, estimateModelContextWindow, probeModelPoolHealth } from '../electron/llm/modelPool';
import type { ModelPoolEntry, ModelProfile } from '../shared/types';
import { getThinkingControlSupport } from '../shared/types';
import { NON_CHAT_MODEL_RE } from '../src/utils/modelSelector';

function makeGeminiProfile(overrides: Partial<ModelProfile> = {}): ModelProfile {
  return {
    id: overrides.id ?? 'gm-1',
    name: overrides.name ?? 'Google Gemini',
    protocol: overrides.protocol ?? 'gemini',
    baseUrl: overrides.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta',
    apiKey: overrides.apiKey ?? 'AIzaTestKey1234567890',
    model: overrides.model ?? 'gemini-2.5-flash',
    capability: overrides.capability ?? 'text',
    temperature: overrides.temperature,
    topP: overrides.topP,
    maxTokens: overrides.maxTokens,
  };
}

function makeGeminiSse(chunks: Array<Record<string, unknown>>): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(enc.encode(`data: ${JSON.stringify(chunk)}\n\n`));
      }
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

describe('v1.6.10 Google Gemini & Gemma fixes', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('omits parameters for parameterless tools and sanitizes unsupported schema fields & empty nested objects', () => {
    const payload = toGeminiPayload(
      [{ role: 'user', content: 'List tasks and inspect metadata' }],
      [
        {
          name: 'list_tasks',
          description: 'List current tasks.',
          parameters: { type: 'object', properties: {} },
        },
        {
          name: 'complex_tool',
          description: 'Tool with nested empty object and extra keys.',
          parameters: {
            type: 'object',
            properties: {
              name: {
                type: ['string', 'null'],
                default: 'abc',
                minLength: 1,
                pattern: '^[a-z]+$',
                examples: ['foo'],
              },
              metadata: {
                type: 'object',
                description: 'Arbitrary key-value metadata',
                additionalProperties: true,
              },
            },
            required: ['name', 'nonexistent_key'],
          },
        },
      ],
      'gemini-2.5-flash',
    );

    const decls = ((payload.tools as Array<{ functionDeclarations: Array<Record<string, unknown>> }>)[0])
      .functionDeclarations;
    expect(decls[0].name).toBe('list_tasks');
    expect('parameters' in decls[0]).toBe(false);

    const complexParams = decls[1].parameters as {
      properties: Record<string, Record<string, unknown>>;
      required: string[];
    };
    expect(complexParams.properties.name).toEqual({ type: 'string', nullable: true });
    expect(complexParams.properties.metadata).toEqual({
      type: 'string',
      description: 'Arbitrary key-value metadata',
    });
    expect(complexParams.required).toEqual(['name']);

    const sanitizedRoot = sanitizeGeminiSchema(
      { type: 'object', additionalProperties: false, $schema: 'http://json-schema.org/draft-07/schema#', properties: {} },
      true,
    ) as Record<string, unknown>;
    expect(sanitizedRoot.additionalProperties).toBeUndefined();
    expect(sanitizedRoot.$schema).toBeUndefined();
    expect(sanitizedRoot.properties).toBeUndefined();
  });

  it('captures thoughtSignature from SSE and echoes it back (or skip sentinel for missing Gemini 3+/4+ signatures)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeGeminiSse([
        {
          candidates: [
            {
              content: {
                parts: [
                  { text: 'Let me check...', thought: true },
                  {
                    functionCall: { name: 'list_tasks', args: {} },
                    thoughtSignature: 'sig_encrypted_abc123',
                  },
                ],
              },
            },
          ],
        },
      ]),
    );

    const res = await streamGeminiCompletion(
      makeGeminiProfile({ model: 'gemini-3-pro' }),
      { messages: [{ role: 'user', content: 'Check my tasks' }], thinkingEffort: 'high' },
      {},
    );
    expect(res.thinking).toBe('Let me check...');
    expect(res.toolCalls).toHaveLength(1);
    expect(res.toolCalls[0].thoughtSignature).toBe('sig_encrypted_abc123');

    const nextPayload = toGeminiPayload(
      [
        { role: 'user', content: 'Check my tasks' },
        { role: 'assistant', content: '', toolCalls: res.toolCalls },
        { role: 'tool', toolCallId: res.toolCalls[0].id, toolName: 'list_tasks', content: '[]' },
        {
          role: 'assistant',
          content: '',
          toolCalls: [{ id: 'old_call', name: 'get_current_time', arguments: {} }],
        },
        { role: 'tool', toolCallId: 'old_call', toolName: 'get_current_time', content: '{"now":"12:00"}' },
      ],
      undefined,
      'gemini-4-helium',
    );
    const contents = nextPayload.contents as Array<{ role: string; parts: Array<Record<string, unknown>> }>;
    expect(contents[1].parts[0].thoughtSignature).toBe('sig_encrypted_abc123');
    expect(contents[3].parts[0].thoughtSignature).toBe('skip_thought_signature_validator');
  });

  it('builds thinkingConfig properly for Gemini 2.5 vs Gemini 3+/4+ and skips non-thinking models', () => {
    const g25Pro = buildGeminiThinkingConfig('gemini-2.5-pro', 'low', 500);
    expect(g25Pro.thinkingConfig).toEqual({ thinkingBudget: 2048, includeThoughts: true });
    expect(g25Pro.bumpedMaxOutputTokens).toBe(2560);

    const g25FlashOff = buildGeminiThinkingConfig('gemini-2.5-flash', 'off', 1024);
    expect(g25FlashOff.thinkingConfig).toEqual({ thinkingBudget: 0, includeThoughts: false });
    expect(g25FlashOff.bumpedMaxOutputTokens).toBeUndefined();

    const g3 = buildGeminiThinkingConfig('gemini-3-pro', 'medium', 4096);
    expect(g3.thinkingConfig).toEqual({ thinkingLevel: 'MEDIUM', includeThoughts: true });
    expect('thinkingBudget' in (g3.thinkingConfig ?? {})).toBe(false);

    const g4 = buildGeminiThinkingConfig('gemini-4-helium', 'off', 4096);
    expect(g4.thinkingConfig).toEqual({ thinkingLevel: 'LOW', includeThoughts: false });

    expect(buildGeminiThinkingConfig('gemini-2.5-flash-image', 'high').thinkingConfig).toBeUndefined();
    expect(buildGeminiThinkingConfig('gemini-2.5-flash-preview-tts', 'high').thinkingConfig).toBeUndefined();
    expect(buildGeminiThinkingConfig('gemma-3-27b-it', 'high').thinkingConfig).toBeUndefined();
    expect(buildGeminiThinkingConfig('gemini-2.5-pro', undefined, 16).thinkingConfig).toBeUndefined();

    expect(getThinkingControlSupport(makeGeminiProfile({ model: 'gemini-4-helium' }))).toEqual({
      mode: 'levels',
      allowOff: false,
    });
  });

  it('retries automatically without thinkingConfig when API returns HTTP 400 mentioning thinking', async () => {
    const sentBodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      sentBodies.push(JSON.parse(String(init?.body || '{}')) as Record<string, unknown>);
      if (sentBodies.length === 1) {
        return new Response('thinking_level is not supported by this model', { status: 400 });
      }
      return makeGeminiSse([
        { candidates: [{ content: { parts: [{ text: 'Hello from Gemini' }] }, finishReason: 'STOP' }] },
      ]);
    });

    const res = await streamGeminiCompletion(
      makeGeminiProfile({ model: 'gemini-3-flash-preview', maxTokens: 1024 }),
      { messages: [{ role: 'user', content: 'hi' }], thinkingEffort: 'high' },
      {},
    );
    expect(res.text).toBe('Hello from Gemini');
    expect(sentBodies).toHaveLength(2);
    expect((sentBodies[0].generationConfig as Record<string, unknown>).thinkingConfig).toBeDefined();
    expect((sentBodies[1].generationConfig as Record<string, unknown>).thinkingConfig).toBeUndefined();
  });

  it('handles Gemma models by folding systemInstruction into first user message and omitting tools', () => {
    const payload = toGeminiPayload(
      [
        { role: 'system', content: 'Be helpful.' },
        { role: 'user', content: 'Hello' },
        { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'list_tasks', arguments: {} }] },
        { role: 'tool', toolCallId: 'c1', toolName: 'list_tasks', content: '["Task 1"]' },
      ],
      [{ name: 'list_tasks', description: 'List tasks', parameters: { type: 'object', properties: {} } }],
      'gemma-3-27b-it',
    );
    expect(payload.systemInstruction).toBeUndefined();
    expect(payload.tools).toBeUndefined();
    const contents = payload.contents as Array<{ role: string; parts: Array<{ text?: string }> }>;
    expect(contents[0].role).toBe('user');
    expect(contents[0].parts[0].text).toContain('Be helpful.');
    expect(contents[1].parts[0].text).toContain('[Tool call: list_tasks');
    expect(contents[2].parts[0].text).toContain('[Tool result (list_tasks)');
  });

  it('merges consecutive same-role turns and strips orphaned functionCall / functionResponse parts', () => {
    const payload = toGeminiPayload(
      [
        { role: 'assistant', content: 'Orphan model start' },
        { role: 'user', content: 'First user' },
        { role: 'user', content: 'Second user' },
        { role: 'assistant', content: '', toolCalls: [{ id: 'orphan', name: 'run_command', arguments: { command: 'ls' } }] },
        { role: 'user', content: 'No tool response followed' },
      ],
      undefined,
      'gemini-2.5-flash',
    );
    const contents = payload.contents as Array<{ role: string; parts: Array<Record<string, unknown>> }>;
    expect(contents[0].role).toBe('user');
    for (let i = 1; i < contents.length; i++) {
      expect(contents[i].role).not.toBe(contents[i - 1].role);
    }
    for (const c of contents) {
      expect(c.parts.some((p) => 'functionCall' in p)).toBe(false);
    }
  });

  it('follows nextPageToken pagination in listGeminiModels', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            models: [{ name: 'models/gemini-2.5-flash', inputTokenLimit: 1048576, supportedGenerationMethods: ['generateContent'] }],
            nextPageToken: 'page_2',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            models: [{ name: 'models/gemini-3-pro', inputTokenLimit: 1048576, supportedGenerationMethods: ['generateContent'] }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );

    const res = await listGeminiModels(makeGeminiProfile());
    expect(res.ok).toBe(true);
    expect(res.models).toEqual(['gemini-2.5-flash', 'gemini-3-pro']);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(String(fetchSpy.mock.calls[0][0])).toContain('pageSize=1000');
    expect(String(fetchSpy.mock.calls[1][0])).toContain('pageToken=page_2');
  });

  it('auto-routes generativelanguage.googleapis.com to Gemini adapter even when protocol is openai-compatible', async () => {
    const wrongProto = makeGeminiProfile({
      protocol: 'openai-compatible',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    });
    expect(resolveEffectiveProtocol(wrongProto)).toBe('gemini');
    expect(
      resolveEffectiveProtocol(
        makeGeminiProfile({
          protocol: 'gemini',
          baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        }),
      ),
    ).toBe('openai-compatible');

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        makeGeminiSse([
          { candidates: [{ content: { parts: [{ text: 'OK' }] }, finishReason: 'STOP' }] },
        ]),
      )
      .mockResolvedValueOnce(
        makeGeminiSse([
          { candidates: [{ content: { parts: [{ text: 'OK' }] }, finishReason: 'STOP' }] },
        ]),
      );

    const listRes = await listModels(wrongProto);
    expect(listRes.models).toEqual(['gemini-2.5-flash']);
    expect(String(fetchSpy.mock.calls[0][0])).toContain('?pageSize=1000&key=');

    const streamRes = await streamCompletion(wrongProto, { messages: [{ role: 'user', content: 'hi' }] }, {});
    expect(streamRes.text).toBe('OK');
    expect(String(fetchSpy.mock.calls[1][0])).toContain(':streamGenerateContent?alt=sse&key=');

    const testRes = await testConnection(wrongProto);
    expect(testRes.ok).toBe(true);
    const probeBody = JSON.parse(String(fetchSpy.mock.calls[2][1]?.body || '{}')) as {
      generationConfig?: { maxOutputTokens?: number };
    };
    expect(probeBody.generationConfig?.maxOutputTokens).toBe(64);
  });

  it('classifies Gemini image/reasoning/aqa models accurately and probes Gemini embeddings via :embedContent', async () => {
    expect(classifyModelRole('gemini-2.5-flash-image')).toBe('image');
    expect(classifyModelRole('gemini-2.0-flash-preview-image-generation')).toBe('image');
    expect(classifyModelRole('nano-banana-pro-preview')).toBe('image');
    expect(classifyModelRole('gemini-2.5-pro')).toBe('reasoning');
    expect(classifyModelRole('gemini-3-pro')).toBe('reasoning');
    expect(classifyModelRole('gemini-4-helium')).toBe('reasoning');
    expect(classifyModelRole('gemini-2.5-flash')).toBe('fast');
    expect(classifyModelRole('aqa')).toBe('extractor');
    expect(estimateModelContextWindow('gemini-4-helium')).toBe(1_000_000);
    expect(NON_CHAT_MODEL_RE.test('gemini-2.5-flash-image')).toBe(true);
    expect(NON_CHAT_MODEL_RE.test('aqa')).toBe(true);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes(':embedContent')) {
        return new Response(JSON.stringify({ embedding: { values: new Array(768).fill(0.1) } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return makeGeminiSse([
        { candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] },
      ]);
    });

    const prof = makeGeminiProfile({ model: 'gemini-2.5-pro' });
    const pool: ModelPoolEntry[] = [
      {
        id: 'text-embedding-004',
        role: 'embed',
        baseUrl: prof.baseUrl,
        protocol: 'gemini',
        sourceProfileId: prof.id,
        discoveredAt: Date.now(),
      },
      {
        id: 'gemini-2.5-pro',
        role: 'reasoning',
        baseUrl: prof.baseUrl,
        protocol: 'gemini',
        sourceProfileId: prof.id,
        discoveredAt: Date.now(),
      },
    ];

    const probed = await probeModelPoolHealth({
      entries: pool,
      allProfiles: [prof],
      limit: 10,
    });
    expect(probed.liveCount).toBe(2);
    expect(probed.entries[0].vectorDimensions).toBe(768);
    expect(probed.entries[0].metadataSource).toBe('probe');
    expect(String(fetchSpy.mock.calls.find((c) => String(c[0]).includes(':embedContent'))?.[0])).toContain(
      ':embedContent?key=',
    );
  });
});
