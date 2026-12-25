import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AssistantEngine } from '../electron/assistant/assistantEngine';
import { AnddyStore } from '../electron/storage/store';
import type { ChatSession, ChatStreamEvent, ModelProfile } from '../shared/types';
import { applyStreamEventToChat } from '../src/state/chatStreamReducer';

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

describe('v1.5.6 Concurrent Multi-Chat Execution', () => {
  it('runs two chats simultaneously without blocking or cross-talk', async () => {
    const ud = await makeTempDir('andy-v156-conc-');
    const store = new AnddyStore(ud);
    const s = await store.getSettings();
    const prof: ModelProfile = { ...s.profiles[0], apiKey: 'test-key' };
    await store.saveSettings({
      ...s,
      workingDirectory: ud,
      enableAssistantTools: false,
      profiles: [prof],
      activeProfileId: prof.id,
    });

    const chatA = await store.createChat(s.activePersonaId, prof.id);
    const chatB = await store.createChat(s.activePersonaId, prof.id);

    const events: ChatStreamEvent[] = [];
    const activeStarts: string[] = [];
    let maxConcurrent = 0;
    let inFlight = 0;

    const engine = new AssistantEngine({
      store,
      emit: (ev) => events.push(ev),
      llmStreamFn: async (_profile, req, cbs) => {
        const text = req.messages[req.messages.length - 1]?.content || '';
        const label = text.includes('CHAT_A') ? 'A' : 'B';
        activeStarts.push(label);
        inFlight += 1;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        await new Promise((r) => setTimeout(r, label === 'A' ? 180 : 60));
        inFlight -= 1;
        const reply = `Reply from ${label}`;
        cbs?.onTextDelta?.(reply);
        return { text: reply, thinking: '', toolCalls: [] };
      },
    });

    await Promise.all([
      engine.send({
        chatId: chatA.id,
        prompt: 'Hello CHAT_A',
        personaId: s.activePersonaId,
        modelProfileId: prof.id,
        mode: 'agent',
      }),
      engine.send({
        chatId: chatB.id,
        prompt: 'Hello CHAT_B',
        personaId: s.activePersonaId,
        modelProfileId: prof.id,
        mode: 'agent',
      }),
    ]);

    expect(maxConcurrent).toBe(2);
    expect(activeStarts.sort()).toEqual(['A', 'B']);

    const savedA = await store.getChat(chatA.id);
    const savedB = await store.getChat(chatB.id);
    expect(savedA?.messages.some((m) => m.role === 'assistant' && m.content.includes('Reply from A'))).toBe(true);
    expect(savedB?.messages.some((m) => m.role === 'assistant' && m.content.includes('Reply from B'))).toBe(true);
    expect(savedA?.messages.some((m) => m.content.includes('Reply from B'))).toBe(false);
    expect(savedB?.messages.some((m) => m.content.includes('Reply from A'))).toBe(false);

    const doneA = events.find((e) => e.type === 'done' && e.chatId === chatA.id);
    const doneB = events.find((e) => e.type === 'done' && e.chatId === chatB.id);
    expect(doneA).toBeDefined();
    expect(doneB).toBeDefined();
  });

  it('stops only the targeted chat while another chat completes normally', async () => {
    const ud = await makeTempDir('andy-v156-stop-');
    const store = new AnddyStore(ud);
    const s = await store.getSettings();
    const prof: ModelProfile = { ...s.profiles[0], apiKey: 'test-key' };
    await store.saveSettings({
      ...s,
      workingDirectory: ud,
      enableAssistantTools: false,
      profiles: [prof],
      activeProfileId: prof.id,
    });

    const chatA = await store.createChat(s.activePersonaId, prof.id);
    const chatB = await store.createChat(s.activePersonaId, prof.id);

    let markStartedA!: () => void;
    const startedA = new Promise<void>((r) => { markStartedA = r; });

    const engine = new AssistantEngine({
      store,
      emit: () => {},
      llmStreamFn: async (_profile, req, cbs, signal) => {
        const text = req.messages[req.messages.length - 1]?.content || '';
        const isA = text.includes('SLOW_A');
        if (isA) markStartedA();
        await new Promise<void>((resolve, reject) => {
          const t = setTimeout(resolve, isA ? 800 : 120);
          signal?.addEventListener('abort', () => {
            clearTimeout(t);
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
        const reply = isA ? 'Should not finish A' : 'Completed B!';
        cbs?.onTextDelta?.(reply);
        return { text: reply, thinking: '', toolCalls: [] };
      },
    });

    const pA = engine.send({
      chatId: chatA.id,
      prompt: 'SLOW_A',
      personaId: s.activePersonaId,
      modelProfileId: prof.id,
      mode: 'agent',
    });
    const pB = engine.send({
      chatId: chatB.id,
      prompt: 'FAST_B',
      personaId: s.activePersonaId,
      modelProfileId: prof.id,
      mode: 'agent',
    });

    await startedA;
    engine.stop(chatA.id);
    await Promise.allSettled([pA, pB]);

    const savedA = await store.getChat(chatA.id);
    const savedB = await store.getChat(chatB.id);
    expect(savedA?.messages.some((m) => m.content.includes('Should not finish A'))).toBe(false);
    expect(savedB?.messages.some((m) => m.role === 'assistant' && m.content.includes('Completed B!'))).toBe(true);
  });

  it('applyStreamEventToChat preserves live background chat state and ignores other chats', () => {
    const baseChat: ChatSession = {
      id: 'chat_bg',
      title: 'Background Chat',
      pinned: false,
      personaId: 'p',
      modelProfileId: 'm',
      messages: [],
      createdAt: 1,
      updatedAt: 1,
    };

    // Event for another chat is ignored
    let state = applyStreamEventToChat(baseChat, {
      type: 'text_delta',
      chatId: 'chat_other',
      messageId: 'm1',
      delta: 'WRONG',
    });
    expect(state.messages).toHaveLength(0);

    state = applyStreamEventToChat(state, {
      type: 'focus_update',
      chatId: 'chat_bg',
      focusText: 'Running build...',
    });
    state = applyStreamEventToChat(state, {
      type: 'thinking_delta',
      chatId: 'chat_bg',
      messageId: 'm_bg',
      delta: 'Planning...',
    });
    state = applyStreamEventToChat(state, {
      type: 'skills_activated',
      chatId: 'chat_bg',
      messageId: 'm_bg',
      skills: [{ slug: 'ui-ux-pro-max', name: 'UI UX Pro Max', source: 'auto' }],
    });
    state = applyStreamEventToChat(state, {
      type: 'tool_start',
      chatId: 'chat_bg',
      messageId: 'm_bg',
      tool: { id: 't1', name: 'run_command', args: { command: 'npm test' }, status: 'running' },
    });
    state = applyStreamEventToChat(state, {
      type: 'tool_result',
      chatId: 'chat_bg',
      messageId: 'm_bg',
      tool: { id: 't1', name: 'run_command', args: { command: 'npm test' }, status: 'completed', result: 'ok' },
    });
    state = applyStreamEventToChat(state, {
      type: 'text_delta',
      chatId: 'chat_bg',
      messageId: 'm_bg',
      delta: 'All done!',
    });

    expect(state.focusText).toBe('Running build...');
    expect(state.messages).toHaveLength(1);
    expect(state.messages[0].thinking).toBe('Planning...');
    expect(state.messages[0].content).toBe('All done!');
    expect(state.messages[0].activeSkills?.[0].slug).toBe('ui-ux-pro-max');
    expect(state.messages[0].toolActivities?.[0].status).toBe('completed');
    expect(state.messages[0].toolActivities?.[0].result).toBe('ok');
  });
});
