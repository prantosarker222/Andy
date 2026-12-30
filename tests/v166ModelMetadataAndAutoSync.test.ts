import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { testConnection } from '../electron/llm/client';
import { listGeminiModels } from '../electron/llm/geminiAdapter';
import {
  classifyModelRole,
  describeModelCapabilities,
  pickRoutedProfile,
  probeModelPoolHealth,
  syncModelPoolFromProfile,
} from '../electron/llm/modelPool';
import { extractRateLimitHeaders } from '../electron/llm/types';
import { listOpenAiModels } from '../electron/llm/openaiAdapter';
import { AnddyStore } from '../electron/storage/store';
import type { ModelPoolEntry, ModelProfile } from '../shared/types';
import {
  detectProfileNameMismatch,
  findLargerContextAlternative,
  formatFreeLimitSummary,
  formatLastCheckedAgo,
  formatModelSizeSummary,
  formatProfilePoolSummary,
  getRemainingCooldownSec,
  isSelectableChatPoolEntry,
  providerOriginKey,
  resolveProfileHealthState,
  suggestMatchedProfileName,
} from '../src/utils/modelSelector';

function makeProfile(overrides: Partial<ModelProfile> = {}): ModelProfile {
  return {
    id: overrides.id ?? 'p1',
    name: overrides.name ?? 'NVIDIA NIM',
    protocol: overrides.protocol ?? 'openai-compatible',
    baseUrl: overrides.baseUrl ?? 'https://integrate.api.nvidia.com/v1',
    apiKey: overrides.apiKey ?? 'test-key-1234567890',
    model: overrides.model ?? 'nvidia/nemotron-3-ultra-550b-a55b',
    capability: overrides.capability ?? 'text',
  };
}

describe('v1.6.6 model metadata engine, classifier, and auto-sync helpers', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('classifies extractor/detector models as extractor and kimi models as reasoning', () => {
    expect(classifyModelRole('fastino/gliner2-pii')).toBe('extractor');
    expect(classifyModelRole('nvidia/ai-synthetic-video-detector')).toBe('extractor');
    expect(classifyModelRole('nvidia/nemotron-page-elements-v2')).toBe('extractor');
    expect(classifyModelRole('moonshotai/kimi-k3.1-pro')).toBe('reasoning');
    expect(classifyModelRole('moonshotai/kimi-k2-instruct')).toBe('reasoning');
    expect(classifyModelRole('nvidia/nv-embedqa-e5-v5')).toBe('embed');

    const desc = describeModelCapabilities('fastino/gliner2-pii', 'extractor');
    expect(desc.capabilities).toContain('Non-Chat Utility');
  });

  it('extracts rich metadata from OpenAI-compatible and Gemini /models responses', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [
            {
              id: 'deepseek/deepseek-r1:free',
              name: 'DeepSeek R1 Free',
              description: 'Reasoning model',
              context_length: 163840,
              top_provider: { max_completion_tokens: 16384 },
              pricing: { prompt: '0', completion: '0' },
            },
            {
              id: 'llama-3.3-70b-versatile',
              context_window: 131072,
              max_completion_tokens: 32768,
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    const openAiRes = await listOpenAiModels(
      makeProfile({ baseUrl: 'https://openrouter.ai/api/v1' }),
    );
    expect(openAiRes.ok).toBe(true);
    expect(openAiRes.metadata?.['deepseek/deepseek-r1:free']).toMatchObject({
      inputLimit: 163840,
      outputLimit: 16384,
      accessTier: 'free',
      metadataSource: 'api',
    });
    expect(openAiRes.metadata?.['llama-3.3-70b-versatile']).toMatchObject({
      inputLimit: 131072,
      outputLimit: 32768,
      metadataSource: 'api',
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          models: [
            {
              name: 'models/gemini-2.5-flash',
              displayName: 'Gemini 2.5 Flash',
              description: 'Fast multimodal model',
              inputTokenLimit: 1048576,
              outputTokenLimit: 65536,
              supportedGenerationMethods: ['generateContent'],
            },
            {
              name: 'models/text-embedding-004',
              inputTokenLimit: 2048,
              supportedGenerationMethods: ['embedContent'],
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    const geminiRes = await listGeminiModels(
      makeProfile({
        protocol: 'gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      }),
    );
    expect(geminiRes.ok).toBe(true);
    expect(geminiRes.models).toEqual(['gemini-2.5-flash', 'text-embedding-004']);
    expect(geminiRes.metadata?.['gemini-2.5-flash']).toMatchObject({
      displayName: 'Gemini 2.5 Flash',
      inputLimit: 1048576,
      outputLimit: 65536,
      metadataSource: 'api',
    });
  });

  it('enriches entries via 3-tier fallback and preserves live probe metadata on re-sync', async () => {
    const existing: ModelPoolEntry[] = [
      {
        id: 'custom/my-embed-v1',
        role: 'embed',
        baseUrl: 'https://integrate.api.nvidia.com/v1',
        protocol: 'openai-compatible',
        sourceProfileId: 'p1',
        discoveredAt: 1000,
        vectorDimensions: 1536,
        rateLimitRpm: 40,
        healthStatus: 'live',
        metadataSource: 'probe',
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [
            { id: 'custom/my-embed-v1' },
            { id: 'fastino/gliner2-pii' },
            { id: 'moonshotai/kimi-k3.1-pro' },
            { id: 'nvidia/nv-embedqa-e5-v5' },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    const res = await syncModelPoolFromProfile(makeProfile(), existing);
    expect(res.ok).toBe(true);

    const embedCustom = res.entries.find((e) => e.id === 'custom/my-embed-v1');
    expect(embedCustom?.vectorDimensions).toBe(1536);
    expect(embedCustom?.rateLimitRpm).toBe(40);
    expect(embedCustom?.healthStatus).toBe('live');
    expect(embedCustom?.metadataSource).toBe('probe');

    const gliner = res.entries.find((e) => e.id === 'fastino/gliner2-pii');
    expect(gliner?.role).toBe('extractor');
    expect(gliner?.bestFor).toBeTruthy();

    const kimi = res.entries.find((e) => e.id === 'moonshotai/kimi-k3.1-pro');
    expect(kimi?.role).toBe('reasoning');
    expect(kimi?.inputLimit).toBe(262_144);

    const nvEmbed = res.entries.find((e) => e.id === 'nvidia/nv-embedqa-e5-v5');
    expect(nvEmbed?.vectorDimensions).toBe(1024);
    expect(nvEmbed?.inputLimit).toBe(512);
  });

  it('captures live rate-limit headers and embedding vector dimensions during health probe', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/embeddings')) {
        return new Response(
          JSON.stringify({ data: [{ embedding: new Array(1024).fill(0.01) }] }),
          {
            status: 200,
            headers: {
              'content-type': 'application/json',
              'x-ratelimit-limit-requests': '60',
            },
          },
        );
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'ok' } }] }),
        {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'x-ratelimit-limit-requests': '40',
            'x-ratelimit-limit-tokens': '100000',
          },
        },
      );
    });

    const entries: ModelPoolEntry[] = [
      {
        id: 'moonshotai/kimi-k3.1-pro',
        role: 'reasoning',
        baseUrl: 'https://integrate.api.nvidia.com/v1',
        protocol: 'openai-compatible',
        sourceProfileId: 'p1',
        discoveredAt: Date.now(),
      },
      {
        id: 'custom/embed-model',
        role: 'embed',
        baseUrl: 'https://integrate.api.nvidia.com/v1',
        protocol: 'openai-compatible',
        sourceProfileId: 'p1',
        discoveredAt: Date.now(),
      },
    ];

    const probed = await probeModelPoolHealth({
      entries,
      allProfiles: [makeProfile()],
      limit: 10,
    });
    expect(probed.liveCount).toBe(2);
    expect(probed.entries[0].rateLimitRpm).toBe(40);
    expect(probed.entries[0].rateLimitTpm).toBe(100000);
    expect(probed.entries[0].metadataSource).toBe('probe');
    expect(probed.entries[1].vectorDimensions).toBe(1024);
    expect(probed.entries[1].metadataSource).toBe('probe');
  });

  it('heals stale misclassified modelPool entries in AnddyStore.getSettings()', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'andy-v166-'));
    try {
      const store = new AnddyStore(tmpDir);
      const settings = await store.getSettings();
      await store.saveSettings({
        ...settings,
        modelPool: [
          {
            id: 'fastino/gliner2-pii',
            role: 'general',
            baseUrl: 'https://integrate.api.nvidia.com/v1',
            protocol: 'openai-compatible',
            sourceProfileId: 'profile-nvidia-nim',
            discoveredAt: Date.now(),
          },
          {
            id: 'moonshotai/kimi-k3.1-pro',
            role: 'general',
            baseUrl: 'https://integrate.api.nvidia.com/v1',
            protocol: 'openai-compatible',
            sourceProfileId: 'profile-nvidia-nim',
            discoveredAt: Date.now(),
          },
        ],
      });

      const reloaded = await store.getSettings();
      const gliner = reloaded.modelPool?.find((e) => e.id === 'fastino/gliner2-pii');
      const kimi = reloaded.modelPool?.find((e) => e.id === 'moonshotai/kimi-k3.1-pro');
      expect(gliner?.role).toBe('extractor');
      expect(gliner?.bestFor).toBeTruthy();
      expect(kimi?.role).toBe('reasoning');
      expect(kimi?.inputLimit).toBe(262_144);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('guards chat selector from extractor models and detects profile name mismatches', () => {
    const endpoints = new Set(['https://integrate.api.nvidia.com/v1']);
    expect(
      isSelectableChatPoolEntry(
        {
          id: 'fastino/gliner2-pii',
          role: 'extractor',
          baseUrl: 'https://integrate.api.nvidia.com/v1',
          protocol: 'openai-compatible',
          sourceProfileId: 'p1',
          discoveredAt: Date.now(),
        },
        endpoints,
      ),
    ).toBe(false);
    expect(
      isSelectableChatPoolEntry(
        {
          id: 'nvidia/ai-synthetic-video-detector',
          role: 'general',
          baseUrl: 'https://integrate.api.nvidia.com/v1',
          protocol: 'openai-compatible',
          sourceProfileId: 'p1',
          discoveredAt: Date.now(),
        },
        endpoints,
      ),
    ).toBe(false);

    const summary = formatProfilePoolSummary(makeProfile(), [
      {
        id: 'moonshotai/kimi-k3.1-pro',
        role: 'reasoning',
        baseUrl: 'https://integrate.api.nvidia.com/v1',
        protocol: 'openai-compatible',
        sourceProfileId: 'p1',
        discoveredAt: Date.now(),
        healthStatus: 'live',
      },
      {
        id: 'fastino/gliner2-pii',
        role: 'extractor',
        baseUrl: 'https://integrate.api.nvidia.com/v1',
        protocol: 'openai-compatible',
        sourceProfileId: 'p1',
        discoveredAt: Date.now(),
      },
    ]);
    expect(summary.summary).toBe('2 models · 1 chat · 1 live');
    expect(formatProfilePoolSummary(makeProfile({ apiKey: '' }), []).summary).toBe('No Key');
    expect(formatProfilePoolSummary(makeProfile({ apiKey: '', baseUrl: 'http://localhost:11434/v1' }), []).summary).toBe('Local');

    const mismatch = detectProfileNameMismatch(
      'NVIDIA Research (DeepSeek R1)',
      'nvidia/nemotron-3-ultra-550b-a55b',
    );
    expect(mismatch?.impliedLabel).toBe('DeepSeek R1');
    expect(
      suggestMatchedProfileName('NVIDIA Research (DeepSeek R1)', 'nvidia/nemotron-3-ultra-550b-a55b'),
    ).toBe('NVIDIA Research (nemotron-3-ultra-550b-a55b)');
    expect(
      detectProfileNameMismatch('NVIDIA Research (DeepSeek R1)', 'deepseek-ai/deepseek-r1'),
    ).toBeNull();
  });

  it('resolves honest live/offline health dots and formats size & free-limit columns', () => {
    const active = makeProfile({ id: 'p-active', model: 'nvidia/nemotron-3-ultra-550b-a55b' });
    const other = makeProfile({ id: 'p-other', model: 'moonshotai/kimi-k3.1-pro' });
    const pool: ModelPoolEntry[] = [
      {
        id: 'nvidia/nemotron-3-ultra-550b-a55b',
        role: 'reasoning',
        baseUrl: 'https://integrate.api.nvidia.com/v1',
        protocol: 'openai-compatible',
        sourceProfileId: 'p-active',
        discoveredAt: Date.now(),
        healthStatus: 'live',
      },
      {
        id: 'moonshotai/kimi-k3.1-pro',
        role: 'reasoning',
        baseUrl: 'https://integrate.api.nvidia.com/v1',
        protocol: 'openai-compatible',
        sourceProfileId: 'p-other',
        discoveredAt: Date.now(),
        healthStatus: 'rate_limited',
        inputLimit: 262_144,
        outputLimit: 16_384,
        rateLimitRpm: 40,
        rateLimitTpm: 100_000,
      },
    ];

    // Active profile reflects actual top-bar Offline status instead of lying with green dot
    expect(resolveProfileHealthState(active, pool, 'p-active', 'error')).toBe('error');
    expect(resolveProfileHealthState(active, pool, 'p-active', 'connected')).toBe('live');
    expect(resolveProfileHealthState(other, pool, 'p-active', 'error')).toBe('rate_limited');
    expect(
      resolveProfileHealthState(makeProfile({ id: 'p-unk', model: 'unknown/model' }), pool, 'p-active', 'error'),
    ).toBe('unknown');

    expect(formatModelSizeSummary(pool[1])).toBe('262k in / 16k out');
    expect(
      formatModelSizeSummary({
        role: 'embed',
        inputLimit: 512,
        vectorDimensions: 1024,
      }),
    ).toBe('512 in · 1024d');
    expect(formatFreeLimitSummary(pool[1])).toBe('40 RPM · 100k TPM');
    expect(formatFreeLimitSummary({ freeLimitHint: 'NVIDIA trial credits (~40 RPM)' })).toBe(
      'NVIDIA trial credits (~40 RPM)',
    );
  });

  it('supports passive rate-limit header parsing, cooldown timer, pool role pins, unknown-only probe, and context handoff', async () => {
    const hdrs = new Headers({
      'x-ratelimit-limit-requests': '40',
      'x-ratelimit-remaining-requests': '31',
      'x-ratelimit-limit-tokens': '100000',
      'x-ratelimit-remaining-tokens': '85000',
      'retry-after': '42',
    });
    expect(extractRateLimitHeaders(hdrs)).toEqual({
      rpm: 40,
      tpm: 100000,
      remainingRequests: 31,
      remainingTokens: 85000,
      retryAfterSec: 42,
    });
    expect(
      formatFreeLimitSummary({ rateLimitRpm: 40, rateLimitRemainingReq: 31, rateLimitTpm: 100000 }),
    ).toBe('40 RPM (31 left) · 100k TPM');

    const now = 1_700_000_000_000;
    expect(getRemainingCooldownSec({ cooldownUntil: now + 37_500 }, now)).toBe(38);
    expect(getRemainingCooldownSec({ cooldownUntil: now - 1000 }, now)).toBe(0);
    expect(formatLastCheckedAgo(now - 5 * 60_000, now)).toBe('5m ago');
    expect(providerOriginKey('https://integrate.api.nvidia.com/v1')).toBe('nvidia.com');
    expect(providerOriginKey('https://ai.api.nvidia.com/v1/genai')).toBe('nvidia.com');

    // poolRolePins routes coder requests directly to pinned pool model
    const active = makeProfile({ id: 'p1', model: 'nvidia/nemotron-3-ultra-550b-a55b' });
    const pool: ModelPoolEntry[] = [
      {
        id: 'qwen/qwen2.5-coder-32b-instruct',
        role: 'coder',
        baseUrl: 'https://integrate.api.nvidia.com/v1',
        protocol: 'openai-compatible',
        sourceProfileId: 'p1',
        discoveredAt: now,
        healthStatus: 'live',
      },
      {
        id: 'moonshotai/kimi-k3.1-pro',
        role: 'reasoning',
        baseUrl: 'https://integrate.api.nvidia.com/v1',
        protocol: 'openai-compatible',
        sourceProfileId: 'p1',
        discoveredAt: now,
        healthStatus: 'unknown',
        inputLimit: 262_144,
      },
    ];
    const routed = pickRoutedProfile({
      prompt: 'Fix this TypeScript build bug',
      mode: 'agent',
      hasImages: false,
      activeProfile: active,
      allProfiles: [active],
      pool,
      poolRolePins: { coder: 'qwen/qwen2.5-coder-32b-instruct' },
    });
    expect(routed.profile.model).toBe('qwen/qwen2.5-coder-32b-instruct');

    // onlyUnknown skips already-live entries
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const probed = await probeModelPoolHealth({
      entries: pool,
      allProfiles: [active],
      limit: 10,
      onlyUnknown: true,
    });
    expect(probed.checkedCount).toBe(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // findLargerContextAlternative suggests kimi (262k) when current is 128k
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'andy-v166-all-'));
    try {
      const settings = await new AnddyStore(tmpDir).getSettings();
      const alt = findLargerContextAlternative(
        { ...settings, profiles: [active], modelPool: pool },
        128_000,
        active.model,
      );
      expect(alt?.id).toBe('moonshotai/kimi-k3.1-pro');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('testConnection avoids forced chat_template_kwargs and retries cleanly on HTTP 400', async () => {
    const seenBodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      seenBodies.push(JSON.parse(String(init?.body || '{}')) as Record<string, unknown>);
      if (seenBodies.length === 1) {
        return new Response('temperature 0 not supported', { status: 400 });
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'OK' } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    const prof = makeProfile({
      extraBody: { chat_template_kwargs: { enable_thinking: true } },
    });
    const res = await testConnection(prof);
    expect(res.ok).toBe(true);
    expect(seenBodies.length).toBe(2);
    expect(seenBodies[0].chat_template_kwargs).toBeUndefined();
    expect(seenBodies[0].max_tokens).toBe(16);
  });

  it('scopes probeModelPoolHealth strictly to providerOrigin when specified', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const nvProf = makeProfile({ id: 'nv', baseUrl: 'https://integrate.api.nvidia.com/v1' });
    const groqProf = makeProfile({ id: 'gq', baseUrl: 'https://api.groq.com/openai/v1' });
    const entries: ModelPoolEntry[] = [
      {
        id: 'nvidia/nemotron-3-ultra-550b-a55b',
        role: 'reasoning',
        baseUrl: 'https://integrate.api.nvidia.com/v1',
        protocol: 'openai-compatible',
        sourceProfileId: 'nv',
        discoveredAt: Date.now(),
      },
      {
        id: 'llama-3.3-70b-versatile',
        role: 'general',
        baseUrl: 'https://api.groq.com/openai/v1',
        protocol: 'openai-compatible',
        sourceProfileId: 'gq',
        discoveredAt: Date.now(),
      },
    ];

    const res = await probeModelPoolHealth({
      entries,
      allProfiles: [nvProf, groqProf],
      limit: 10,
      providerOrigin: 'nvidia.com',
    });
    expect(res.checkedCount).toBe(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(res.entries[0].healthStatus).toBe('live');
    expect(res.entries[1].healthStatus).toBeUndefined();
  });

  it('never hijacks a selected provider (e.g. Gemini) to another provider roleAssignment/poolRolePin', () => {
    const gemini = makeProfile({
      id: 'gemini-4',
      name: 'Gemini 4 Helium',
      protocol: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-4-helium',
      apiKey: 'gm-key-123456',
    });
    const nvidiaCoder = makeProfile({
      id: 'profile-nvidia-coder',
      name: 'NVIDIA Fast Coder',
      baseUrl: 'https://integrate.api.nvidia.com/v1',
      model: 'qwen/qwen2.5-coder-32b-instruct',
      apiKey: 'nv-key-123456',
    });
    const pool: ModelPoolEntry[] = [
      {
        id: 'qwen/qwen2.5-coder-32b-instruct',
        role: 'coder',
        baseUrl: 'https://integrate.api.nvidia.com/v1',
        protocol: 'openai-compatible',
        sourceProfileId: 'profile-nvidia-coder',
        discoveredAt: Date.now(),
        healthStatus: 'live',
      },
    ];
    const routed = pickRoutedProfile({
      prompt: 'Fix this TypeScript code bug and build it',
      mode: 'agent',
      hasImages: false,
      activeProfile: gemini,
      allProfiles: [gemini, nvidiaCoder],
      pool,
      roleAssignments: { coder: 'profile-nvidia-coder' },
      poolRolePins: { coder: 'qwen/qwen2.5-coder-32b-instruct' },
    });
    expect(routed.profile.id).toBe('gemini-4');
    expect(routed.profile.model).toBe('gemini-4-helium');
    expect(routed.reason).toBeUndefined();
  });
});
