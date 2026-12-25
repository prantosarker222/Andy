import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AssistantEngine } from '../electron/assistant/assistantEngine';
import { getOfflineWhisperStatus } from '../electron/llm/offlineWhisper';
import { transcribeAudioWithApi } from '../electron/llm/speechToText';
import { AnddyStore } from '../electron/storage/store';
import type { ChatStreamEvent, ModelProfile } from '../shared/types';

const tempDirs: string[] = [];
const originalBundledSkillsEnv = process.env.ANDY_BUNDLED_SKILLS_DIR;
const originalBundledVoiceEnv = process.env.ANDY_BUNDLED_VOICE_DIR;

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  if (originalBundledSkillsEnv === undefined) {
    delete process.env.ANDY_BUNDLED_SKILLS_DIR;
  } else {
    process.env.ANDY_BUNDLED_SKILLS_DIR = originalBundledSkillsEnv;
  }
  if (originalBundledVoiceEnv === undefined) {
    delete process.env.ANDY_BUNDLED_VOICE_DIR;
  } else {
    process.env.ANDY_BUNDLED_VOICE_DIR = originalBundledVoiceEnv;
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe('v1.5.5 Skill-First Auto-Activation & Bundled Offline Bangla Voice', () => {
  it('auto-activates matching built-in skills on English and Bangla work tasks with MANDATORY SKILL-FIRST rule and auto badge', async () => {
    process.env.ANDY_BUNDLED_SKILLS_DIR = path.resolve(process.cwd(), 'andy-skills-backup');

    const ud = await makeTempDir('andy-v155-auto-');
    const store = new AnddyStore(ud);
    const s = await store.getSettings();
    const prof: ModelProfile = { ...s.profiles[0], apiKey: 'test-key' };
    await store.saveSettings({
      ...s,
      workingDirectory: ud,
      enableAssistantTools: true,
      autoInstallCatalogSkills: true,
      profiles: [prof],
      activeProfileId: prof.id,
    });

    const events: ChatStreamEvent[] = [];
    const capturedPrompts: string[] = [];
    const engine = new AssistantEngine({
      store,
      emit: (ev) => events.push(ev),
      llmStreamFn: async (_profile, req) => {
        capturedPrompts.push(req.messages[0]?.content || '');
        return { text: 'Built with auto-active skills!', thinking: '', toolCalls: [] };
      },
    });

    const chatEn = await store.createChat(s.activePersonaId, prof.id);
    await engine.send({
      chatId: chatEn.id,
      prompt: 'Design a modern React landing page',
      personaId: s.activePersonaId,
      modelProfileId: prof.id,
      mode: 'agent',
    });

    expect(capturedPrompts[0]).toContain('SKILL-FIRST RULE:');
    expect(capturedPrompts[0]).toContain('<auto_active_skills');
    expect(capturedPrompts[0]).toContain('MANDATORY SKILL-FIRST EXECUTION');

    const enEvents = events.filter((e) => e.type === 'skills_activated' && e.chatId === chatEn.id);
    expect(enEvents.length).toBeGreaterThanOrEqual(1);
    const lastEn = enEvents[enEvents.length - 1];
    if (lastEn.type === 'skills_activated') {
      expect(lastEn.skills.length).toBeGreaterThanOrEqual(1);
      expect(lastEn.skills.length).toBeLessThanOrEqual(8);
      expect(lastEn.skills.every((sk) => sk.source === 'auto')).toBe(true);
    }

    const reloadedEn = await store.getChat(chatEn.id);
    const assistantEn = [...(reloadedEn?.messages ?? [])].reverse().find((m) => m.role === 'assistant');
    expect(assistantEn?.activeSkills?.some((sk) => sk.source === 'auto')).toBe(true);

    // Bangla work prompt should also auto-activate matching built-in skills
    const chatBn = await store.createChat(s.activePersonaId, prof.id);
    await engine.send({
      chatId: chatBn.id,
      prompt: 'আমার একটা সুন্দর ল্যান্ডিং পেজ ডিজাইন করে দাও',
      personaId: s.activePersonaId,
      modelProfileId: prof.id,
      mode: 'agent',
    });
    expect(capturedPrompts[1]).toContain('<auto_active_skills');
  }, 15000);

  it('does NOT auto-activate skills on casual English or Bangla greetings', async () => {
    process.env.ANDY_BUNDLED_SKILLS_DIR = path.resolve(process.cwd(), 'andy-skills-backup');

    const ud = await makeTempDir('andy-v155-greet-');
    const store = new AnddyStore(ud);
    const s = await store.getSettings();
    const prof: ModelProfile = { ...s.profiles[0], apiKey: 'test-key' };
    await store.saveSettings({
      ...s,
      workingDirectory: ud,
      enableAssistantTools: true,
      autoInstallCatalogSkills: true,
      profiles: [prof],
      activeProfileId: prof.id,
    });

    const capturedPrompts: string[] = [];
    const engine = new AssistantEngine({
      store,
      emit: () => {},
      llmStreamFn: async (_profile, req) => {
        capturedPrompts.push(req.messages[0]?.content || '');
        return { text: 'Hello!', thinking: '', toolCalls: [] };
      },
    });

    for (const greeting of ['hi', 'হ্যালো কেমন আছো']) {
      const chat = await store.createChat(s.activePersonaId, prof.id);
      await engine.send({
        chatId: chat.id,
        prompt: greeting,
        personaId: s.activePersonaId,
        modelProfileId: prof.id,
        mode: 'agent',
      });
    }

    expect(capturedPrompts[0]).not.toContain('<auto_active_skills count=');
    expect(capturedPrompts[1]).not.toContain('<auto_active_skills count=');
  }, 15000);

  it('detects bundled offline Bangla voice engine and routes transcribeAudioWithApi to it without needsOfflineInstall', async () => {
    const bundledDir = await makeTempDir('andy-v155-voice-bundle-');
    const emptyUd = await makeTempDir('andy-v155-voice-ud-');
    await fs.writeFile(path.join(bundledDir, 'whisper-cli.exe'), Buffer.from('fake-exe'));
    await fs.writeFile(path.join(bundledDir, 'ggml-small-q5_1.bin'), Buffer.from('fake-model'));
    process.env.ANDY_BUNDLED_VOICE_DIR = bundledDir;

    const status = await getOfflineWhisperStatus(emptyUd);
    expect(status.installed).toBe(true);
    expect(status.bundled).toBe(true);
    expect(status.modelKind).toBe('small-q5');

    // Verify transcribeAudioWithApi attempts the bundled engine (fails cleanly because fake-exe isn't runnable)
    // rather than claiming needsOfflineInstall=true / "not installed".
    const nimProfile: ModelProfile = {
      id: 'nim',
      name: 'NVIDIA NIM',
      protocol: 'openai-compatible',
      baseUrl: 'https://integrate.api.nvidia.com/v1',
      apiKey: 'nvapi-test',
      model: 'nvidia/nemotron-3-ultra-550b-a55b',
    };
    const ollamaProfile: ModelProfile = {
      id: 'ollama',
      name: 'Ollama (Local)',
      protocol: 'openai-compatible',
      baseUrl: 'http://localhost:11434/v1',
      apiKey: '',
      model: 'llama3.2',
    };

    const res = await transcribeAudioWithApi({
      audioBase64: Buffer.from('fake-wav').toString('base64'),
      mimeType: 'audio/wav',
      language: 'bn',
      activeProfile: nimProfile,
      allProfiles: [nimProfile, ollamaProfile],
      userDataDir: emptyUd,
    });
    expect(res.ok).toBe(false);
    expect(res.error).not.toBe('Offline Whisper engine is not installed.');
    expect(res.error).not.toContain('Offline Bangla Voice (~190 MB) ইনস্টল করুন');
  });
});
