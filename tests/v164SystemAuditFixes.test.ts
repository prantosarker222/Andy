import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AssistantEngine } from '../electron/assistant/assistantEngine';
import {
  classifyModelRole,
  isChatCapableProfile,
  isChatCompatibleRole,
  resolveChatSafeProfile,
} from '../electron/llm/modelPool';
import { AnddyStore } from '../electron/storage/store';
import type { ModelProfile } from '../shared/types';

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

describe('v1.6.4 Window Drag & Full-System Audit Fixes', () => {
  it('keeps TitleBar draggable with dedicated drag spacer and no container-wide no-drag wrappers', async () => {
    const titleBarSrc = await fs.readFile(path.resolve(process.cwd(), 'src/components/TitleBar.tsx'), 'utf8');
    const appCssSrc = await fs.readFile(path.resolve(process.cwd(), 'src/styles/app.css'), 'utf8');
    const mainSrc = await fs.readFile(path.resolve(process.cwd(), 'electron/main.ts'), 'utf8');

    expect(titleBarSrc).toContain('titlebar-drag-spacer');
    expect(titleBarSrc).not.toContain('titlebar-left no-drag');
    expect(titleBarSrc).not.toContain('titlebar-mid no-drag');
    expect(titleBarSrc).not.toContain('titlebar-right no-drag');
    expect(titleBarSrc).toContain('createPortal(');

    expect(appCssSrc).toContain('-webkit-app-region: drag');
    expect(appCssSrc).toContain('.titlebar-drag-spacer');
    expect(appCssSrc).toContain('.resize-drag-shield');

    // Frameless main window should NOT pass titleBarStyle: 'hidden' alongside frame: false
    expect(mainSrc).toContain('frame: false,');
    expect(mainSrc).not.toContain("titleBarStyle: 'hidden'");
  });

  it('classifies audio & moderation models cleanly and heals stale modelPool roles on disk', async () => {
    expect(classifyModelRole('whisper-large-v3-turbo')).toBe('audio');
    expect(classifyModelRole('openai/whisper-large-v3')).toBe('audio');
    expect(classifyModelRole('playai-tts')).toBe('audio');
    expect(classifyModelRole('meta-llama/llama-guard-4-12b')).toBe('moderation');
    expect(classifyModelRole('llama-3.3-70b-versatile')).toBe('general');

    expect(isChatCompatibleRole('audio')).toBe(false);
    expect(isChatCompatibleRole('moderation')).toBe(false);
    expect(isChatCompatibleRole('general')).toBe(true);

    const ud = await makeTempDir('andy-v164-heal-');
    const store = new AnddyStore(ud);
    const s = await store.getSettings();
    await store.saveSettings({
      ...s,
      modelPool: [
        {
          id: 'whisper-large-v3-turbo',
          role: 'fast', // stale misclassified entry from older version
          baseUrl: 'https://api.groq.com/openai/v1',
          protocol: 'openai-compatible',
          sourceProfileId: 'profile-groq-stt',
          discoveredAt: Date.now(),
        },
        {
          id: 'meta-llama/llama-guard-4-12b',
          role: 'general', // stale misclassified entry
          baseUrl: 'https://api.groq.com/openai/v1',
          protocol: 'openai-compatible',
          sourceProfileId: 'profile-groq-stt',
          discoveredAt: Date.now(),
        },
      ],
    });

    const reloaded = await store.getSettings();
    const whisper = reloaded.modelPool?.find((e) => e.id === 'whisper-large-v3-turbo');
    const guard = reloaded.modelPool?.find((e) => e.id === 'meta-llama/llama-guard-4-12b');
    expect(whisper?.role).toBe('audio');
    expect(guard?.role).toBe('moderation');
  });

  it('resolveChatSafeProfile avoids non-chat STT/Image profiles and resume() honors switched active model', async () => {
    const ud = await makeTempDir('andy-v164-resume-');
    const store = new AnddyStore(ud);
    const s = await store.getSettings();

    const profA: ModelProfile = {
      id: 'prof-a',
      name: 'Profile A',
      protocol: 'openai-compatible',
      capability: 'text',
      baseUrl: 'https://integrate.api.nvidia.com/v1',
      apiKey: 'key-a',
      model: 'model-a',
    };
    const profB: ModelProfile = {
      id: 'prof-b',
      name: 'Profile B',
      protocol: 'openai-compatible',
      capability: 'text',
      baseUrl: 'https://api.groq.com/openai/v1',
      apiKey: 'key-b',
      model: 'llama-3.3-70b-versatile',
    };
    const sttProf: ModelProfile = {
      id: 'profile-groq-stt',
      name: 'Groq Voice STT',
      protocol: 'openai-compatible',
      capability: 'audio',
      baseUrl: 'https://api.groq.com/openai/v1',
      apiKey: 'key-groq',
      model: 'whisper-large-v3-turbo',
    };

    expect(isChatCapableProfile(sttProf)).toBe(false);
    expect(isChatCapableProfile(profB)).toBe(true);

    const safe = resolveChatSafeProfile(
      { profiles: [sttProf, profB], activeProfileId: sttProf.id, modelPool: [] },
      sttProf.id,
    );
    expect(safe.id).toBe('prof-b');

    await store.saveSettings({
      ...s,
      workingDirectory: ud,
      enableAssistantTools: false,
      profiles: [sttProf, profA, profB],
      activeProfileId: 'prof-a',
    });

    const chat = await store.createChat(s.activePersonaId, 'prof-a');
    chat.messages.push({
      id: 'u1',
      role: 'user',
      content: 'Start task',
      timestamp: Date.now() - 1000,
    });
    chat.messages.push({
      id: 'a1',
      role: 'assistant',
      content: 'Failed earlier',
      interrupted: true,
      timestamp: Date.now() - 500,
    });
    await store.saveChat(chat);

    // User switches active model in TitleBar to prof-b, then clicks Continue (resume)
    const latest = await store.getSettings();
    await store.saveSettings({ ...latest, activeProfileId: 'prof-b' });

    const usedModels: string[] = [];
    const engine = new AssistantEngine({
      store,
      emit: () => {},
      llmStreamFn: async (profile) => {
        usedModels.push(profile.model);
        return { text: 'Resumed with Profile B!', thinking: '', toolCalls: [] };
      },
    });

    await engine.resume(chat.id);
    expect(usedModels[0]).toBe('llama-3.3-70b-versatile');
  });
});
