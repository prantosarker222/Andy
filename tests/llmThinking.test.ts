import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ModelProfile } from '../shared/types';
import { streamCompletion } from '../electron/llm/client';

function makeOkSse(): Response {
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n'));
      controller.enqueue(enc.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

describe('ThinkingEffort mapping for NVIDIA NIM', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const nimProfile: ModelProfile = {
    id: 'p-nim',
    name: 'NVIDIA NIM',
    protocol: 'openai-compatible',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    apiKey: 'nvapi-test',
    model: 'nvidia/nemotron-3-ultra-550b-a55b',
    temperature: 1,
    topP: 0.95,
    maxTokens: 4096,
  };

  it('maps off, low, medium, and high thinkingEffort accurately', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(makeOkSse())
      .mockResolvedValueOnce(makeOkSse())
      .mockResolvedValueOnce(makeOkSse())
      .mockResolvedValueOnce(makeOkSse());

    await streamCompletion(nimProfile, { messages: [{ role: 'user', content: 'hi' }], thinkingEffort: 'off' }, {});
    await streamCompletion(nimProfile, { messages: [{ role: 'user', content: 'hi' }], thinkingEffort: 'low' }, {});
    await streamCompletion(nimProfile, { messages: [{ role: 'user', content: 'hi' }], thinkingEffort: 'medium' }, {});
    await streamCompletion(nimProfile, { messages: [{ role: 'user', content: 'hi' }], thinkingEffort: 'high' }, {});

    const bodies = fetchSpy.mock.calls.map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
    expect(bodies[0].chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(bodies[1].chat_template_kwargs).toEqual({ enable_thinking: true, low_effort: true });
    expect(bodies[2].chat_template_kwargs).toEqual({ enable_thinking: true, medium_effort: true });
    expect(bodies[3].chat_template_kwargs).toEqual({ enable_thinking: true });
    expect(bodies[3].max_tokens).toBe(16384);
  });

  it('retries cleanly without low_effort/medium_effort if server returns 400', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('unsupported field', { status: 400 }))
      .mockResolvedValueOnce(makeOkSse());

    const res = await streamCompletion(
      nimProfile,
      { messages: [{ role: 'user', content: 'hi' }], thinkingEffort: 'medium' },
      {},
    );
    expect(res.text).toBe('ok');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const retryBody = JSON.parse(String(fetchSpy.mock.calls[1][1]?.body)) as Record<string, unknown>;
    expect(retryBody.chat_template_kwargs).toEqual({ enable_thinking: true });
  });

  it('strips accidental Bearer/quotes from Authorization header and adds 401 guidance', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(makeOkSse())
      .mockResolvedValueOnce(new Response('Unauthorized access', { status: 401 }));

    await streamCompletion(
      { ...nimProfile, apiKey: '  "Bearer nvapi-clean123"  ' },
      { messages: [{ role: 'user', content: 'hi' }] },
      {},
    );
    const headers = fetchSpy.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer nvapi-clean123');

    await expect(
      streamCompletion(
        { ...nimProfile, apiKey: '' },
        { messages: [{ role: 'user', content: 'hi' }] },
        {},
      ),
    ).rejects.toThrow(/Missing API key.*Settings/i);
  });
});
