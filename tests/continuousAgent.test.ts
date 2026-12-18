import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChatStreamEvent } from '../shared/types';
import { AssistantEngine } from '../electron/assistant/assistantEngine';
import type { LlmResponse } from '../electron/llm/types';
import { AnddyStore } from '../electron/storage/store';

describe('Continuous Antigravity Agent Loop (v0.5.0)', () => {
  let tmpDir = '';
  let workDir = '';
  let store: AnddyStore;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'anddy-v5-'));
    workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'anddy-v5-work-'));
    store = new AnddyStore(tmpDir);
    const s = await store.getSettings();
    await store.saveSettings({ ...s, workingDirectory: workDir, autoApproveActions: true });
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
    await fs.rm(workDir, { recursive: true, force: true });
  });

  it('nudges and continues automatically when model stops mid-task with pending steps', async () => {
    const events: ChatStreamEvent[] = [];
    let call = 0;

    const engine = new AssistantEngine({
      store,
      emit: (e) => events.push(e),
      llmStreamFn: async (): Promise<LlmResponse> => {
        call += 1;
        if (call === 1) {
          return {
            text: '',
            thinking: '',
            toolCalls: [
              {
                id: 'st1',
                name: 'update_steps',
                arguments: {
                  steps: [
                    { title: 'Create app.txt', status: 'in_progress' },
                    { title: 'Finish step 2', status: 'pending' },
                  ],
                },
              },
            ],
          };
        }
        if (call === 2) {
          // Simulates model pausing mid-task without calling a tool
          return { text: 'Next I will create app.txt.', thinking: '', toolCalls: [] };
        }
        if (call === 3) {
          return {
            text: '',
            thinking: '',
            toolCalls: [
              { id: 'w1', name: 'write_file', arguments: { path: 'app.txt', content: 'built!' } },
              {
                id: 'st2',
                name: 'update_steps',
                arguments: {
                  steps: [
                    { title: 'Create app.txt', status: 'done' },
                    { title: 'Finish step 2', status: 'done' },
                  ],
                },
              },
            ],
          };
        }
        return { text: 'All steps completed!', thinking: '', toolCalls: [] };
      },
    });

    const s = await store.getSettings();
    const chat = await store.createChat(s.activePersonaId, s.activeProfileId);
    await engine.send({
      chatId: chat.id,
      prompt: 'Build app.txt completely',
      personaId: s.activePersonaId,
      modelProfileId: s.activeProfileId,
      mode: 'goal',
    });

    expect(call).toBe(4);
    expect(await fs.readFile(path.join(workDir, 'app.txt'), 'utf8')).toBe('built!');
    const updated = await store.getChat(chat.id);
    expect(updated?.steps?.every((st) => st.status === 'done')).toBe(true);
    expect(events.some((e) => e.type === 'focus_update' && e.focusText.includes('Continuing'))).toBe(true);
  });

  it('blocks writes in Plan mode, requests plan approval, then executes and supports diff revert', async () => {
    const events: ChatStreamEvent[] = [];
    let phase = 0;

    const engine = new AssistantEngine({
      store,
      emit: (e) => events.push(e),
      llmStreamFn: async (): Promise<LlmResponse> => {
        phase += 1;
        if (phase === 1) {
          return {
            text: '',
            thinking: '',
            toolCalls: [
              { id: 'bad', name: 'write_file', arguments: { path: 'blocked.txt', content: 'no' } },
              {
                id: 'art',
                name: 'create_artifact',
                arguments: { title: 'Execution Plan', kind: 'plan', content: '# Plan\n- Create file' },
              },
            ],
          };
        }
        if (phase === 2) {
          return { text: 'Please approve the plan.', thinking: '', toolCalls: [] };
        }
        if (phase === 3) {
          return {
            text: '',
            thinking: '',
            toolCalls: [
              { id: 'sub1', name: 'invoke_subagent', arguments: { role: 'Checker', prompt: 'Check dir', allowWrites: false } },
              { id: 'w2', name: 'write_file', arguments: { path: 'created.txt', content: 'v1\nv2' } },
            ],
          };
        }
        if (phase === 4) {
          return { text: 'Subagent finished checking.', thinking: '', toolCalls: [] };
        }
        return { text: 'Done executing plan!', thinking: '', toolCalls: [] };
      },
    });

    const s = await store.getSettings();
    const chat = await store.createChat(s.activePersonaId, s.activeProfileId);
    await engine.send({
      chatId: chat.id,
      prompt: 'Plan creating created.txt',
      personaId: s.activePersonaId,
      modelProfileId: s.activeProfileId,
      mode: 'plan',
    });

    await expect(fs.access(path.join(workDir, 'blocked.txt'))).rejects.toThrow();
    expect(events.some((e) => e.type === 'plan_approval_required')).toBe(true);
    expect(events.some((e) => e.type === 'artifact_created')).toBe(true);

    await engine.approvePlan(chat.id);
    expect(await fs.readFile(path.join(workDir, 'created.txt'), 'utf8')).toBe('v1\nv2');

    const afterRun = await store.getChat(chat.id);
    expect(afterRun?.fileChanges).toHaveLength(1);
    const changeId = afterRun!.fileChanges![0].id;

    const afterRevert = await engine.revertFileChange(chat.id, changeId);
    expect(afterRevert.fileChanges?.[0].reverted).toBe(true);
    await expect(fs.access(path.join(workDir, 'created.txt'))).rejects.toThrow();
  });
});
