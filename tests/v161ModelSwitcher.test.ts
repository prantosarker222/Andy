import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AnddySettings, ModelPoolEntry, ModelProfile } from '../shared/types';
import { syncAllConfiguredModelPools } from '../electron/llm/modelPool';
import {
  buildTopBarModelChoices,
  formatContextBadge,
  formatModelShortName,
  getProviderLabel,
  isChatUsableProfile,
  isSelectableChatPoolEntry,
} from '../src/utils/modelSelector';

function makeProfile(overrides: Partial<ModelProfile>): ModelProfile {
  return {
    id: overrides.id ?? 'p1',
    name: overrides.name ?? 'Test',
    protocol: overrides.protocol ?? 'openai-compatible',
    baseUrl: overrides.baseUrl ?? 'https://integrate.api.nvidia.com/v1',
    apiKey: overrides.apiKey ?? '',
    model: overrides.model ?? 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    temperature: 0.4,
    maxTokens: 4096,
    capability: overrides.capability ?? 'text',
  };
}

function makePoolEntry(overrides: Partial<ModelPoolEntry>): ModelPoolEntry {
  return {
    id: overrides.id ?? 'deepseek-ai/deepseek-r1',
    role: overrides.role ?? 'reasoning',
    baseUrl: overrides.baseUrl ?? 'https://integrate.api.nvidia.com/v1',
    protocol: overrides.protocol ?? 'openai-compatible',
    sourceProfileId: overrides.sourceProfileId ?? 'nvidia-main',
    discoveredAt: Date.now(),
    healthStatus: overrides.healthStatus ?? 'unknown',
    latencyMs: overrides.latencyMs,
    contextWindow: overrides.contextWindow ?? 128_000,
    capabilities: overrides.capabilities ?? ['Chat'],
  };
}

describe('v1.6.1 top-bar model selector helpers', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('filters non-chat utility profiles out of chat-usable list', () => {
    expect(
      isChatUsableProfile(makeProfile({ capability: 'audio', model: 'whisper-large-v3-turbo' })),
    ).toBe(false);
    expect(
      isChatUsableProfile(makeProfile({ capability: 'image', model: 'black-forest-labs/flux.1-dev' })),
    ).toBe(false);
    expect(
      isChatUsableProfile(makeProfile({ capability: 'text', model: 'playai-tts' })),
    ).toBe(false);
    expect(
      isChatUsableProfile(makeProfile({ capability: 'text', model: 'nvidia/nv-embedqa-e5-v5' })),
    ).toBe(false);
    expect(
      isChatUsableProfile(makeProfile({ capability: 'text', model: 'whisper-large-v3' })),
    ).toBe(false);
    expect(
      isChatUsableProfile(makeProfile({ capability: 'text', model: 'llama-3.3-70b-versatile' })),
    ).toBe(true);
    expect(
      isChatUsableProfile(makeProfile({ capability: 'vision', model: 'nvidia/nemotron-nano-12b-v2-vl' })),
    ).toBe(true);
  });

  it('excludes utility, no_access, and unconfigured entries from connected pool', () => {
    const endpoints = new Set(['https://integrate.api.nvidia.com/v1', 'https://api.groq.com/openai/v1']);

    expect(
      isSelectableChatPoolEntry(
        makePoolEntry({ id: 'whisper-large-v3-turbo', role: 'fast', baseUrl: 'https://api.groq.com/openai/v1' }),
        endpoints,
      ),
    ).toBe(false);
    expect(
      isSelectableChatPoolEntry(
        makePoolEntry({ id: 'playai-tts', role: 'general', baseUrl: 'https://api.groq.com/openai/v1' }),
        endpoints,
      ),
    ).toBe(false);
    expect(
      isSelectableChatPoolEntry(
        makePoolEntry({
          id: 'meta-llama/llama-guard-4-12b',
          role: 'general',
          baseUrl: 'https://api.groq.com/openai/v1',
        }),
        endpoints,
      ),
    ).toBe(false);
    expect(
      isSelectableChatPoolEntry(
        makePoolEntry({ id: 'black-forest-labs/flux.1-dev', role: 'image' }),
        endpoints,
      ),
    ).toBe(false);
    expect(
      isSelectableChatPoolEntry(
        makePoolEntry({ id: 'nvidia/nv-embedqa-e5-v5', role: 'embed' }),
        endpoints,
      ),
    ).toBe(false);
    expect(
      isSelectableChatPoolEntry(
        makePoolEntry({ id: 'deepseek-ai/deepseek-r1', healthStatus: 'no_access' }),
        endpoints,
      ),
    ).toBe(false);
    expect(
      isSelectableChatPoolEntry(
        makePoolEntry({ id: 'gpt-4.1', role: 'general', baseUrl: 'https://api.openai.com/v1' }),
        endpoints,
      ),
    ).toBe(false);
    expect(
      isSelectableChatPoolEntry(
        makePoolEntry({
          id: 'llama-3.3-70b-versatile',
          role: 'general',
          baseUrl: 'https://api.groq.com/openai/v1',
        }),
        endpoints,
      ),
    ).toBe(true);
  });

  it('builds deduplicated choices with live models first and unlocks Groq chat models from STT key', () => {
    const settings = {
      profiles: [
        makeProfile({
          id: 'nv-main',
          name: 'NVIDIA Main',
          baseUrl: 'https://integrate.api.nvidia.com/v1',
          apiKey: 'test-key-nv',
          model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
        }),
        makeProfile({
          id: 'groq-stt',
          name: 'Groq Voice STT',
          baseUrl: 'https://api.groq.com/openai/v1',
          apiKey: 'test-key-groq',
          model: 'whisper-large-v3-turbo',
          capability: 'audio',
        }),
        makeProfile({
          id: 'gem-empty',
          name: 'Gemini',
          protocol: 'gemini',
          baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
          apiKey: '',
          model: 'gemini-2.5-flash',
        }),
      ],
      modelPool: [
        // Already in readyProfiles -> should be deduplicated
        makePoolEntry({
          id: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
          role: 'vision',
          baseUrl: 'https://integrate.api.nvidia.com/v1',
        }),
        makePoolEntry({
          id: 'qwen/qwen2.5-coder-32b-instruct',
          role: 'coder',
          baseUrl: 'https://integrate.api.nvidia.com/v1',
          healthStatus: 'unknown',
        }),
        makePoolEntry({
          id: 'llama-3.3-70b-versatile',
          role: 'general',
          baseUrl: 'https://api.groq.com/openai/v1',
          healthStatus: 'live',
        }),
        makePoolEntry({
          id: 'whisper-large-v3-turbo',
          role: 'fast',
          baseUrl: 'https://api.groq.com/openai/v1',
          healthStatus: 'live',
        }),
        makePoolEntry({
          id: 'gemini-2.5-pro',
          role: 'reasoning',
          baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
          healthStatus: 'live',
        }),
      ],
    } as unknown as AnddySettings;

    const choices = buildTopBarModelChoices(settings);
    expect(choices.readyProfiles.map((p) => p.id)).toEqual(['nv-main']);
    expect(choices.unconfiguredProfiles.map((p) => p.id)).toEqual(['gem-empty']);
    expect(choices.connectedPoolEntries.map((e) => e.id)).toEqual([
      'llama-3.3-70b-versatile', // live comes first
      'qwen/qwen2.5-coder-32b-instruct',
    ]);
    expect(choices.totalConnectedCount).toBe(3);
  });

  it('formats provider labels, short names, and context badges', () => {
    expect(getProviderLabel('https://integrate.api.nvidia.com/v1')).toBe('NVIDIA');
    expect(getProviderLabel('https://api.groq.com/openai/v1')).toBe('Groq');
    expect(getProviderLabel('https://generativelanguage.googleapis.com/v1beta')).toBe('Gemini');
    expect(getProviderLabel('http://localhost:11434/v1')).toBe('Local');
    expect(formatModelShortName('nvidia/nemotron-3.5-super-vl-120b-a12b')).toBe('nemotron-3.5-super-vl-120b-a12b');
    expect(formatContextBadge(1_000_000)).toBe('1M');
    expect(formatContextBadge(128_000)).toBe('128k');
  });

  it('syncAllConfiguredModelPools syncs multiple API-key providers in parallel and preserves health', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('integrate.api.nvidia.com')) {
        return new Response(
          JSON.stringify({ data: [{ id: 'deepseek-ai/deepseek-r1' }, { id: 'qwen/qwen2.5-coder-32b-instruct' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('api.groq.com')) {
        return new Response(
          JSON.stringify({ data: [{ id: 'llama-3.3-70b-versatile' }, { id: 'whisper-large-v3-turbo' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('unexpected', { status: 500 });
    });

    const profiles: ModelProfile[] = [
      makeProfile({
        id: 'nv-main',
        name: 'NVIDIA Main',
        baseUrl: 'https://integrate.api.nvidia.com/v1',
        apiKey: 'fake-nv',
        capability: 'text',
      }),
      makeProfile({
        id: 'nv-img',
        name: 'NVIDIA Image',
        baseUrl: 'https://ai.api.nvidia.com/v1/genai',
        apiKey: 'fake-nv',
        capability: 'image',
      }),
      makeProfile({
        id: 'groq-stt',
        name: 'Groq STT',
        baseUrl: 'https://api.groq.com/openai/v1',
        apiKey: 'fake-groq',
        model: 'whisper-large-v3-turbo',
        capability: 'audio',
      }),
      makeProfile({
        id: 'openai-empty',
        name: 'OpenAI',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: '',
      }),
    ];

    const existing: ModelPoolEntry[] = [
      makePoolEntry({
        id: 'deepseek-ai/deepseek-r1',
        baseUrl: 'https://integrate.api.nvidia.com/v1',
        healthStatus: 'live',
        latencyMs: 320,
      }),
    ];

    const res = await syncAllConfiguredModelPools(profiles, existing);
    expect(res.ok).toBe(true);
    expect(res.syncedProviders).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const ds = res.entries.find((e) => e.id === 'deepseek-ai/deepseek-r1');
    expect(ds?.healthStatus).toBe('live');
    expect(ds?.latencyMs).toBe(320);

    expect(res.entries.some((e) => e.id === 'llama-3.3-70b-versatile')).toBe(true);
    expect(res.entries.some((e) => e.id === 'qwen/qwen2.5-coder-32b-instruct')).toBe(true);
  });
});
