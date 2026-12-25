import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AssistantEngine,
  evaluateAutonomousContinuation,
  MAX_AUTO_ACTIVE_SKILLS,
  MAX_PINNED_SKILLS,
} from '../electron/assistant/assistantEngine';
import { AnddyStore } from '../electron/storage/store';
import type { ChatStreamEvent, ModelProfile } from '../shared/types';

const tempDirs: string[] = [];
const originalBundledSkillsEnv = process.env.ANDY_BUNDLED_SKILLS_DIR;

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
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe('v1.6.3 Multi-Skill Activation (up to 8 auto + 12 pinned) & Autonomous Watchdog', () => {
  it('auto-activates more than 2 skills across a multi-domain prompt', async () => {
    process.env.ANDY_BUNDLED_SKILLS_DIR = path.resolve(process.cwd(), 'andy-skills-backup');

    const ud = await makeTempDir('andy-v163-multi-');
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
    let capturedPrompt = '';
    const engine = new AssistantEngine({
      store,
      emit: (ev) => events.push(ev),
      llmStreamFn: async (_profile, req) => {
        capturedPrompt = req.messages[0]?.content || '';
        return { text: 'Done with multi-skill orchestration.', thinking: '', toolCalls: [] };
      },
    });

    const chat = await store.createChat(s.activePersonaId, prof.id);
    await engine.send({
      chatId: chat.id,
      prompt:
        'Build a modern React landing page with technical SEO audit, security hardening, and Playwright testing',
      personaId: s.activePersonaId,
      modelProfileId: prof.id,
      mode: 'agent',
    });

    expect(MAX_AUTO_ACTIVE_SKILLS).toBe(8);
    expect(capturedPrompt).toContain('<auto_active_skills');
    expect(capturedPrompt).toContain('INTERNAL EXECUTION PLAYBOOKS');
    expect(capturedPrompt).toContain('AUTONOMOUS EXECUTION RULE (ACTION OVER ADVICE)');

    const actEvents = events.filter((e) => e.type === 'skills_activated' && e.chatId === chat.id);
    expect(actEvents.length).toBeGreaterThanOrEqual(1);
    const lastAct = actEvents[actEvents.length - 1];
    if (lastAct.type === 'skills_activated') {
      expect(lastAct.skills.length).toBeGreaterThan(2);
      expect(lastAct.skills.length).toBeLessThanOrEqual(8);
      expect(lastAct.skills.every((sk) => sk.source === 'auto')).toBe(true);
    }
  }, 15000);

  it('nudges Goal Mode automatically when model gives passive advice with 0 tool calls', async () => {
    const ud = await makeTempDir('andy-v163-goal-');
    const store = new AnddyStore(ud);
    const s = await store.getSettings();
    const prof: ModelProfile = { ...s.profiles[0], apiKey: 'test-key' };
    await store.saveSettings({
      ...s,
      workingDirectory: ud,
      enableAssistantTools: true,
      autoApproveActions: true,
      profiles: [prof],
      activeProfileId: prof.id,
    });

    const events: ChatStreamEvent[] = [];
    let call = 0;
    const engine = new AssistantEngine({
      store,
      emit: (ev) => events.push(ev),
      llmStreamFn: async (_profile, req) => {
        call += 1;
        if (call === 1) {
          expect(req.messages[0]?.content).toContain('GOAL MODE EXECUTION POLICY');
          return {
            text: 'To achieve this goal, follow these steps:\n1. Run npm init\n2. Create goal.txt\nWould you like me to start?',
            thinking: '',
            toolCalls: [],
          };
        }
        if (call === 2) {
          return {
            text: '',
            thinking: '',
            toolCalls: [{ id: 'w_goal', name: 'write_file', arguments: { path: 'goal.txt', content: 'achieved!' } }],
          };
        }
        return { text: 'Created goal.txt and verified it.', thinking: '', toolCalls: [] };
      },
    });

    const chat = await store.createChat(s.activePersonaId, prof.id);
    await engine.send({
      chatId: chat.id,
      prompt: 'Complete this goal: create goal.txt',
      personaId: s.activePersonaId,
      modelProfileId: prof.id,
      mode: 'goal',
    });

    expect(call).toBe(3);
    expect(await fs.readFile(path.join(ud, 'goal.txt'), 'utf8')).toBe('achieved!');
    expect(events.some((e) => e.type === 'focus_update' && e.focusText.includes('Goal Mode'))).toBe(true);
  }, 15000);

  it('nudges Agent Mode on passive Bangla DIY instructions, but NOT on pure questions or Ask Mode', async () => {
    // Pure helper checks
    expect(
      evaluateAutonomousContinuation({
        mode: 'agent',
        userPrompt: 'এটা করা যাবে কি?',
        assistantText: 'হ্যাঁ, আপনি চাইলে এভাবে করতে পারেন।',
        toolsExecutedInTurn: 0,
        hasIncompleteSteps: false,
        askedClarificationInTurn: false,
        consecutiveNudges: 0,
        enableAssistantTools: true,
      }).shouldNudge,
    ).toBe(false);

    expect(
      evaluateAutonomousContinuation({
        mode: 'ask',
        userPrompt: 'create index.html',
        assistantText: 'Follow these steps: 1. Create file.',
        toolsExecutedInTurn: 0,
        hasIncompleteSteps: false,
        askedClarificationInTurn: false,
        consecutiveNudges: 0,
        enableAssistantTools: true,
      }).shouldNudge,
    ).toBe(false);

    const ud = await makeTempDir('andy-v163-agent-');
    const store = new AnddyStore(ud);
    const s = await store.getSettings();
    const prof: ModelProfile = { ...s.profiles[0], apiKey: 'test-key' };
    await store.saveSettings({
      ...s,
      workingDirectory: ud,
      enableAssistantTools: true,
      autoApproveActions: true,
      profiles: [prof],
      activeProfileId: prof.id,
    });

    let call = 0;
    const engine = new AssistantEngine({
      store,
      emit: () => {},
      llmStreamFn: async () => {
        call += 1;
        if (call === 1) {
          return {
            text: 'আপনি নিচের ধাপগুলো অনুসরণ করে কমান্ডটি রান করুন এবং নিজেই ফাইলটি তৈরি করুন।',
            thinking: '',
            toolCalls: [],
          };
        }
        if (call === 2) {
          return {
            text: '',
            thinking: '',
            toolCalls: [{ id: 'w_idx', name: 'write_file', arguments: { path: 'index.html', content: '<h1>Ready</h1>' } }],
          };
        }
        return { text: 'আমি index.html তৈরি করে দিয়েছি।', thinking: '', toolCalls: [] };
      },
    });

    const chat = await store.createChat(s.activePersonaId, prof.id);
    await engine.send({
      chatId: chat.id,
      prompt: 'একটা index.html তৈরি করে দাও',
      personaId: s.activePersonaId,
      modelProfileId: prof.id,
      mode: 'agent',
    });

    expect(call).toBe(3);
    expect(await fs.readFile(path.join(ud, 'index.html'), 'utf8')).toBe('<h1>Ready</h1>');
  }, 15000);

  it('supports up to 12 pinned skills per chat without truncating at 5', async () => {
    expect(MAX_PINNED_SKILLS).toBe(12);
    const ud = await makeTempDir('andy-v163-pin-');
    const store = new AnddyStore(ud);
    const s = await store.getSettings();
    const prof: ModelProfile = { ...s.profiles[0], apiKey: 'test-key' };
    await store.saveSettings({
      ...s,
      workingDirectory: ud,
      enableAssistantTools: true,
      profiles: [prof],
      activeProfileId: prof.id,
    });

    const pins = [];
    for (let i = 1; i <= 8; i++) {
      await store.saveSkill({
        slug: `pin-skill-${i}`,
        name: `Pin Skill ${i}`,
        description: `Custom skill ${i}`,
        content: `Apply rule ${i}`,
      });
      pins.push({ slug: `pin-skill-${i}`, name: `Pin Skill ${i}` });
    }

    const chat = await store.createChat(s.activePersonaId, prof.id);
    chat.pinnedSkills = pins;
    await store.saveChat(chat);

    let capturedPrompt = '';
    const engine = new AssistantEngine({
      store,
      emit: () => {},
      llmStreamFn: async (_profile, req) => {
        capturedPrompt = req.messages[0]?.content || '';
        return { text: 'Applied all 8 pinned skills.', thinking: '', toolCalls: [] };
      },
    });

    await engine.send({
      chatId: chat.id,
      prompt: 'Use all my pinned skills',
      personaId: s.activePersonaId,
      modelProfileId: prof.id,
      mode: 'agent',
    });

    expect(capturedPrompt).toContain('<pinned_skills count="8">');
    expect(capturedPrompt).toContain('pin-skill-8');
  }, 15000);
});
