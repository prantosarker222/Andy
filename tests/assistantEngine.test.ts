import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChatStreamEvent } from '../shared/types';
import { AssistantEngine } from '../electron/assistant/assistantEngine';
import type { LlmResponse } from '../electron/llm/types';
import { AnddyStore } from '../electron/storage/store';

describe('AssistantEngine', () => {
  let tmpDir = '';
  let store: AnddyStore;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'anddy-eng-'));
    store = new AnddyStore(tmpDir);
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('streams thinking/text and executes assistant task & note tools', async () => {
    const events: ChatStreamEvent[] = [];
    let turn = 0;

    const engine = new AssistantEngine({
      store,
      emit: (ev) => events.push(ev),
      llmStreamFn: async (_profile, _req, callbacks): Promise<LlmResponse> => {
        turn += 1;
        if (turn === 1) {
          callbacks.onThinkingDelta?.('Planning task & note...');
          return {
            text: '',
            thinking: 'Planning task & note...',
            toolCalls: [
              { id: 't1', name: 'add_task', arguments: { title: 'Review roadmap', dueHint: '5pm' } },
              { id: 't2', name: 'save_note', arguments: { title: 'Kickoff', content: 'Focus on Q1 goals.' } },
              { id: 't3', name: 'get_current_time', arguments: {} },
            ],
          };
        }
        callbacks.onTextDelta?.('I added your task and saved the note!');
        return {
          text: 'I added your task and saved the note!',
          thinking: '',
          toolCalls: [],
        };
      },
    });

    const s = await store.getSettings();
    const chat = await store.createChat(s.activePersonaId, s.activeProfileId);

    await engine.send({
      chatId: chat.id,
      prompt: 'Add a task to review roadmap at 5pm and save a Kickoff note.',
      personaId: s.activePersonaId,
      modelProfileId: s.activeProfileId,
    });

    const tasks = await store.listTasks();
    const notes = await store.listNotes();
    expect(tasks).toHaveLength(1);
    expect(tasks[0].title).toBe('Review roadmap');
    expect(notes).toHaveLength(1);
    expect(notes[0].title).toBe('Kickoff');

    expect(events.some((e) => e.type === 'tasks_updated')).toBe(true);
    expect(events.some((e) => e.type === 'notes_updated')).toBe(true);
    expect(events.some((e) => e.type === 'done')).toBe(true);

    const updatedChat = await store.getChat(chat.id);
    expect(updatedChat?.messages.some((m) => m.thinking?.includes('Planning task'))).toBe(true);
  });
});
