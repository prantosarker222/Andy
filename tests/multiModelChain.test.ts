import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AssistantEngine } from '../electron/assistant/assistantEngine';
import {
  buildPoolRosterSummary,
  buildProfileFromPoolEntry,
  resolveModelProfileByHint,
  selectCouncilTeam,
} from '../electron/llm/modelPool';
import { AnddyStore } from '../electron/storage/store';
import type { ChatStreamEvent, ModelPoolEntry, ModelProfile } from '../shared/types';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

const nvidiaProfile: ModelProfile = {
  id: 'profile-nvidia-nim',
  name: 'NVIDIA Primary',
  protocol: 'openai-compatible',
  baseUrl: 'https://integrate.api.nvidia.com/v1',
  apiKey: 'nvapi-test-key-123456',
  model: 'meta/llama-3.3-70b-instruct',
  capability: 'text',
  temperature: 0.2,
  maxTokens: 2048,
};

const samplePool: ModelPoolEntry[] = [
  {
    id: 'deepseek-ai/deepseek-r1',
    role: 'reasoning',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    protocol: 'openai-compatible',
    sourceProfileId: 'profile-nvidia-nim',
    discoveredAt: 1,
    healthStatus: 'live',
    latencyMs: 320,
  },
  {
    id: 'nvidia/llama-3.1-nemotron-ultra-253b-v1',
    role: 'reasoning',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    protocol: 'openai-compatible',
    sourceProfileId: 'profile-nvidia-nim',
    discoveredAt: 1,
    healthStatus: 'live',
    latencyMs: 410,
  },
  {
    id: 'qwen/qwen2.5-coder-32b-instruct',
    role: 'coder',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    protocol: 'openai-compatible',
    sourceProfileId: 'profile-nvidia-nim',
    discoveredAt: 1,
    healthStatus: 'live',
    latencyMs: 210,
  },
  {
    id: 'meta/llama-3.2-3b-instruct',
    role: 'fast',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    protocol: 'openai-compatible',
    sourceProfileId: 'profile-nvidia-nim',
    discoveredAt: 1,
    healthStatus: 'live',
    latencyMs: 120,
  },
  {
    id: 'meta/llama-3.2-90b-vision-instruct',
    role: 'vision',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    protocol: 'openai-compatible',
    sourceProfileId: 'profile-nvidia-nim',
    discoveredAt: 1,
    healthStatus: 'no_access',
  },
  {
    id: 'black-forest-labs/flux.1-dev',
    role: 'image',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    protocol: 'openai-compatible',
    sourceProfileId: 'profile-nvidia-nim',
    discoveredAt: 1,
    healthStatus: 'live',
  },
];

describe('Multi-Model Chain, Council & Single-Key Pool Orchestrator', () => {
  it('rewrites NVIDIA pooled image model baseUrl to ai.api.nvidia.com/v1/genai', () => {
    const imgEntry = samplePool.find((e) => e.role === 'image')!;
    const built = buildProfileFromPoolEntry(imgEntry, [nvidiaProfile], nvidiaProfile);
    expect(built.baseUrl).toBe('https://ai.api.nvidia.com/v1/genai');
    expect(built.capability).toBe('image');
    expect(built.apiKey).toBe('nvapi-test-key-123456');
  });

  it('resolves pooled models by role/hint, skips no_access/cooldown, and synthesizes NVIDIA image fallback', () => {
    const cooldowns = new Map<string, number>();
    cooldowns.set('deepseek-ai/deepseek-r1', Date.now() + 60_000);

    const reasoner = resolveModelProfileByHint({
      hint: 'reasoning',
      allProfiles: [nvidiaProfile],
      pool: samplePool,
      activeProfile: nvidiaProfile,
      cooldownMap: cooldowns,
    });
    expect(reasoner?.model).toBe('nvidia/llama-3.1-nemotron-ultra-253b-v1');

    const coder = resolveModelProfileByHint({
      hint: 'qwen2.5-coder',
      allProfiles: [nvidiaProfile],
      pool: samplePool,
      activeProfile: nvidiaProfile,
    });
    expect(coder?.model).toBe('qwen/qwen2.5-coder-32b-instruct');

    // no_access vision model must be skipped
    const blockedVision = resolveModelProfileByHint({
      hint: 'llama-3.2-90b-vision',
      allProfiles: [nvidiaProfile],
      pool: samplePool,
      activeProfile: nvidiaProfile,
    });
    expect(blockedVision).toBeNull();

    // Synthesize single-key NVIDIA FLUX image profile even when pool has NO image entry
    const textOnlyPool = samplePool.filter((e) => e.role !== 'image');
    const autoImg = resolveModelProfileByHint({
      preferredRole: 'image',
      allProfiles: [nvidiaProfile],
      pool: textOnlyPool,
      activeProfile: nvidiaProfile,
    });
    expect(autoImg?.baseUrl).toBe('https://ai.api.nvidia.com/v1/genai');
    expect(autoImg?.model).toBe('black-forest-labs/flux.1-dev');
    expect(autoImg?.apiKey).toBe('nvapi-test-key-123456');
  });

  it('selects distinct council specialists, synthesizer, and image specialist from one API key', () => {
    const team = selectCouncilTeam({
      allProfiles: [nvidiaProfile],
      pool: samplePool,
      activeProfile: nvidiaProfile,
      includeImage: true,
    });
    expect(team.specialists.length).toBe(3);
    const modelIds = team.specialists.map((s) => s.profile.model);
    expect(new Set(modelIds).size).toBe(3);
    expect(team.synthesizer.model).not.toBe('');
    expect(team.imageSpecialist?.capability).toBe('image');

    const roster = buildPoolRosterSummary({
      allProfiles: [nvidiaProfile],
      pool: samplePool,
      activeProfile: nvidiaProfile,
    });
    expect(roster).toContain('Standby Pool (6 models connected via same API key)');
    expect(roster).toContain('deepseek-ai/deepseek-r1 [live]');
  });

  it('executes run_model_council with parallel specialists, 429 failover, synthesizer, and live chain events', async () => {
    const ud = await makeTempDir('andy-council-');
    const store = new AnddyStore(ud);
    const s = await store.getSettings();
    await store.saveSettings({
      ...s,
      workingDirectory: ud,
      profiles: [nvidiaProfile],
      activeProfileId: nvidiaProfile.id,
      modelPool: samplePool,
      multiModelChainEnabled: true,
    });

    const events: ChatStreamEvent[] = [];
    const calledModels: string[] = [];
    let toolCallIssued = false;
    let r1FailedOnce = false;

    const engine = new AssistantEngine({
      store,
      emit: (ev) => events.push(ev),
      llmStreamFn: async (prof, req) => {
        calledModels.push(prof.model);
        const promptText = req.messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n');

        // Turn 1: primary model decides to invoke run_model_council
        if (!toolCallIssued && req.tools && req.tools.length > 0) {
          toolCallIssued = true;
          return {
            text: '',
            thinking: '',
            toolCalls: [
              {
                id: 'tc_council_1',
                name: 'run_model_council',
                arguments: { prompt: 'Design a resilient caching layer in TypeScript.' },
              },
            ],
          };
        }

        // Simulate 429 rate-limit on first reasoning model -> must failover automatically!
        if (prof.model === 'deepseek-ai/deepseek-r1' && !r1FailedOnce) {
          r1FailedOnce = true;
          throw new Error('429 rate limit exceeded');
        }

        if (promptText.includes('Synthesize and critically review')) {
          return { text: 'Unified Council Answer: Use LRU + TTL + single-flight deduplication.', thinking: '', toolCalls: [] };
        }

        if (req.tools && req.tools.length > 0) {
          return { text: 'Council completed! Here is the unified recommendation.', thinking: '', toolCalls: [] };
        }

        return { text: `Contribution from ${prof.model}`, thinking: '', toolCalls: [] };
      },
    });

    const chat = await store.createChat(s.activePersonaId, nvidiaProfile.id);
    await engine.send({
      chatId: chat.id,
      prompt: 'Use multiple models together to design a resilient caching layer.',
      personaId: s.activePersonaId,
      modelProfileId: nvidiaProfile.id,
      mode: 'agent',
    });

    const chainEvents = events.filter((e) => e.type === 'model_chain_update');
    expect(chainEvents.length).toBeGreaterThanOrEqual(2);
    // Final chain event should have all steps completed
    const lastChain = chainEvents[chainEvents.length - 1];
    if (lastChain.type === 'model_chain_update') {
      expect(lastChain.steps.every((st) => st.status === 'completed')).toBe(true);
    }

    // Verify 429 failover invoked alternate reasoning model!
    expect(r1FailedOnce).toBe(true);
    expect(calledModels).toContain('nvidia/llama-3.1-nemotron-ultra-253b-v1');
    expect(calledModels).toContain('qwen/qwen2.5-coder-32b-instruct');

    const finalChat = await store.getChat(chat.id);
    const toolRes = finalChat?.messages
      .flatMap((m) => m.toolActivities ?? [])
      .find((t) => t.name === 'run_model_council');
    expect(toolRes?.status).toBe('completed');
    expect(toolRes?.result).toContain('Unified Council Answer');
  });

  it('executes run_model_chain using pooled role hints and emits live chain updates', async () => {
    const ud = await makeTempDir('andy-chain-');
    const store = new AnddyStore(ud);
    const s = await store.getSettings();
    await store.saveSettings({
      ...s,
      workingDirectory: ud,
      profiles: [nvidiaProfile],
      activeProfileId: nvidiaProfile.id,
      modelPool: samplePool,
      multiModelChainEnabled: true,
    });

    const events: ChatStreamEvent[] = [];
    let toolCallIssued = false;
    const chainModels: string[] = [];

    const engine = new AssistantEngine({
      store,
      emit: (ev) => events.push(ev),
      llmStreamFn: async (prof, req) => {
        if (!toolCallIssued && req.tools && req.tools.length > 0) {
          toolCallIssued = true;
          return {
            text: '',
            thinking: '',
            toolCalls: [
              {
                id: 'tc_chain_1',
                name: 'run_model_chain',
                arguments: {
                  steps: [
                    { profileName: 'reasoning', instruction: 'Plan the function.' },
                    { profileName: 'coder', instruction: 'Write the TypeScript code.' },
                  ],
                },
              },
            ],
          };
        }
        if (req.tools && req.tools.length > 0) {
          return { text: 'Chain done!', thinking: '', toolCalls: [] };
        }
        chainModels.push(prof.model);
        return { text: `Output from ${prof.model}`, thinking: '', toolCalls: [] };
      },
    });

    const chat = await store.createChat(s.activePersonaId, nvidiaProfile.id);
    await engine.send({
      chatId: chat.id,
      prompt: 'Run a chain of models.',
      personaId: s.activePersonaId,
      modelProfileId: nvidiaProfile.id,
      mode: 'agent',
    });

    expect(chainModels).toEqual(['deepseek-ai/deepseek-r1', 'qwen/qwen2.5-coder-32b-instruct']);
    const chainEvents = events.filter((e) => e.type === 'model_chain_update');
    expect(chainEvents.length).toBeGreaterThanOrEqual(3);
  });
});
