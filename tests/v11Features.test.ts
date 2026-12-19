import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AssistantEngine } from '../electron/assistant/assistantEngine';
import { EventWatcherService } from '../electron/automation/watcherService';
import { RagKnowledgeBase } from '../electron/rag/knowledgeBase';
import { AnddyStore } from '../electron/storage/store';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'andy-v11-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    await fs.rm(d, { recursive: true, force: true }).catch(() => {});
  }
});

describe('Andy v1.1.0 Features (RAG, Event Triggers, Telemetry, Parallel Role Swarm)', () => {
  it('indexes documents and notes into RagKnowledgeBase and retrieves matching chunks', async () => {
    const userDir = await makeTempDir();
    const projectDir = await makeTempDir();
    await fs.writeFile(
      path.join(projectDir, 'architecture.md'),
      '# Architecture\nAndy uses NVIDIA NIM Nemotron Ultra and Qwen Coder for parallel execution.',
      'utf8',
    );

    const store = new AnddyStore(userDir);
    const s = await store.getSettings();
    await store.saveSettings({ ...s, workingDirectory: projectDir });
    await store.saveNote({
      title: 'Deployment Note',
      content: 'Android APK requires minSdkVersion 28 for Android 9 compatibility.',
    });

    const rag = new RagKnowledgeBase();
    const stats = await rag.rebuild(store);
    expect(stats.totalDocuments).toBeGreaterThanOrEqual(2);
    expect(stats.totalChunks).toBeGreaterThanOrEqual(2);

    const hits = await rag.query(store, 'Nemotron Ultra parallel');
    expect(hits.some((h) => h.relativePath.includes('architecture.md'))).toBe(true);

    const noteHits = await rag.query(store, 'minSdkVersion 28');
    expect(noteHits.some((h) => h.relativePath.includes('Deployment Note'))).toBe(true);
  });

  it('stores, toggles, fires onMonitorDown, and deletes EventTriggerRules', async () => {
    const userDir = await makeTempDir();
    const store = new AnddyStore(userDir);

    const list1 = await store.addTrigger({
      name: 'Diagnose API Outage',
      kind: 'monitor_down',
      pattern: 'api.example.com',
      prompt: 'Check status and summarize error.',
    });
    expect(list1.length).toBe(1);

    const fired: string[] = [];
    const watcher = new EventWatcherService({
      store,
      emit: () => {},
      runPrompt: async (rule, ctx) => {
        fired.push(`${rule.name}:${ctx}`);
        return 'Diagnosed';
      },
    });

    await watcher.onMonitorDown({
      id: 'mon_1',
      name: 'Prod API',
      url: 'https://api.example.com/health',
      intervalMinutes: 5,
      enabled: true,
      state: 'down',
      lastStatus: 503,
      history: [],
    });

    // Give background fireRule promise a microtask turn
    await new Promise((r) => setTimeout(r, 40));
    expect(fired.length).toBe(1);
    expect(fired[0]).toContain('Diagnose API Outage');

    const toggled = await store.toggleTrigger(list1[0].id);
    expect(toggled[0].enabled).toBe(false);
    const remaining = await store.deleteTrigger(list1[0].id);
    expect(remaining.length).toBe(0);
    watcher.stopAll();
  });

  it('records and aggregates model telemetry summary and clears cleanly', async () => {
    const userDir = await makeTempDir();
    const store = new AnddyStore(userDir);

    await store.recordTelemetry({
      profileId: 'p1',
      profileName: 'NVIDIA NIM',
      model: 'nvidia/nemotron-3-ultra-550b-a55b',
      promptTokens: 500,
      completionTokens: 200,
      latencyMs: 1200,
      success: true,
    });
    await store.recordTelemetry({
      profileId: 'p1',
      profileName: 'NVIDIA NIM',
      model: 'nvidia/nemotron-3-ultra-550b-a55b',
      promptTokens: 300,
      completionTokens: 0,
      latencyMs: 800,
      success: false,
      error: 'Timeout',
    });

    const summary = await store.getTelemetrySummary();
    expect(summary.length).toBe(1);
    expect(summary[0].calls).toBe(2);
    expect(summary[0].errors).toBe(1);
    expect(summary[0].avgLatencyMs).toBe(1000);
    expect(summary[0].totalPromptTokens).toBe(800);

    await store.clearTelemetry();
    expect((await store.getTelemetrySummary()).length).toBe(0);
  });

  it('routes invoke_parallel_subagents to role-assigned profiles concurrently and records telemetry', async () => {
    const userDir = await makeTempDir();
    const projectDir = await makeTempDir();
    const store = new AnddyStore(userDir);
    const s = await store.getSettings();
    const profiles = s.profiles.map((p) => ({ ...p, apiKey: 'test-key' }));
    await store.saveSettings({
      ...s,
      profiles,
      workingDirectory: projectDir,
      autoApproveActions: true,
      enableAssistantTools: true,
    });

    const usedProfiles: string[] = [];
    let mainStep = 0;
    const engine = new AssistantEngine({
      store,
      emit: () => {},
      llmStreamFn: async (prof) => {
        usedProfiles.push(prof.id);
        if (prof.id === s.activeProfileId && mainStep === 0) {
          mainStep += 1;
          return {
            text: '',
            thinking: '',
            toolCalls: [
              {
                id: 'tc_par',
                name: 'invoke_parallel_subagents',
                arguments: {
                  tasks: [
                    { role: 'Research Analyst', prompt: 'Summarize docs' },
                    { role: 'Coder', prompt: 'Draft helper' },
                  ],
                },
              },
            ],
          };
        }
        return { text: `Done by ${prof.id}`, thinking: '', toolCalls: [] };
      },
    });

    const chat = await store.createChat(s.activePersonaId, s.activeProfileId);
    await engine.send({
      chatId: chat.id,
      prompt: 'Run research and coding in parallel',
      personaId: s.activePersonaId,
      modelProfileId: s.activeProfileId,
    });

    expect(usedProfiles).toContain('profile-nvidia-research');
    expect(usedProfiles).toContain('profile-nvidia-coder');

    const tel = await store.getTelemetrySummary();
    expect(tel.some((t) => t.profileId === s.activeProfileId && t.calls >= 2)).toBe(true);
  });
});
