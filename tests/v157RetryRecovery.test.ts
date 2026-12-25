import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AssistantEngine } from '../electron/assistant/assistantEngine';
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

describe('v1.5.7 Consecutive Retry Recovery & Strategy Pivot', () => {
  it('never triggers premature stop across 5 non-consecutive command failures interleaved with progress', async () => {
    const ud = await makeTempDir('andy-v157-nonconsec-');
    const store = new AnddyStore(ud);
    const s = await store.getSettings();
    const prof: ModelProfile = { ...s.profiles[0], apiKey: 'test-key' };
    await store.saveSettings({
      ...s,
      workingDirectory: ud,
      autoApproveActions: true,
      maxCommandRetries: 3,
      profiles: [prof],
      activeProfileId: prof.id,
    });

    // 10 alternating fail -> succeed steps (5 total failures, NEVER consecutive > 1)
    let step = 0;
    const engine = new AssistantEngine({
      store,
      emit: () => {},
      commandRunnerFn: async (cmd) => {
        if (cmd.startsWith('fail-')) {
          return { exitCode: 1, output: `Simulated failure for ${cmd}` };
        }
        return { exitCode: 0, output: `OK for ${cmd}` };
      },
      llmStreamFn: async (_profile, _req, cbs) => {
        step += 1;
        if (step <= 10) {
          const isFail = step % 2 === 1;
          const cmd = isFail ? `fail-${step}` : `ok-${step}`;
          return {
            text: '',
            thinking: '',
            toolCalls: [{ id: `tc_${step}`, name: 'run_command', arguments: { command: cmd } }],
          };
        }
        const finalText = 'Completed all 10 steps cleanly!';
        cbs?.onTextDelta?.(finalText);
        return { text: finalText, thinking: '', toolCalls: [] };
      },
    });

    const chat = await store.createChat(s.activePersonaId, prof.id);
    await engine.send({
      chatId: chat.id,
      prompt: 'Run multi-step audit task',
      personaId: s.activePersonaId,
      modelProfileId: prof.id,
      mode: 'agent',
    });

    const saved = await store.getChat(chat.id);
    const lastAssistant = [...(saved?.messages ?? [])].reverse().find((m) => m.role === 'assistant');
    expect(lastAssistant?.interrupted).toBeFalsy();
    expect(lastAssistant?.content).toContain('Completed all 10 steps cleanly!');
  });

  it('injects STRATEGY PIVOT guidance after consecutive failures and allows clean recovery', async () => {
    const ud = await makeTempDir('andy-v157-pivot-');
    const store = new AnddyStore(ud);
    const s = await store.getSettings();
    const prof: ModelProfile = { ...s.profiles[0], apiKey: 'test-key' };
    await store.saveSettings({
      ...s,
      workingDirectory: ud,
      autoApproveActions: true,
      maxCommandRetries: 3,
      profiles: [prof],
      activeProfileId: prof.id,
    });

    let step = 0;
    const seenUserContents: string[] = [];
    const engine = new AssistantEngine({
      store,
      emit: () => {},
      commandRunnerFn: async (cmd) => {
        if (cmd.startsWith('bad-')) return { exitCode: 1, output: 'parse error' };
        return { exitCode: 0, output: 'script succeeded' };
      },
      llmStreamFn: async (_profile, req, cbs) => {
        step += 1;
        seenUserContents.push(req.messages.map((m) => m.content || '').join('\n'));
        if (step <= 3) {
          return {
            text: '',
            thinking: '',
            toolCalls: [{ id: `tc_${step}`, name: 'run_command', arguments: { command: `bad-${step}` } }],
          };
        }
        if (step === 4) {
          return {
            text: '',
            thinking: '',
            toolCalls: [{ id: 'tc_4', name: 'run_command', arguments: { command: 'node script.mjs' } }],
          };
        }
        const finalText = 'Recovered via strategy pivot!';
        cbs?.onTextDelta?.(finalText);
        return { text: finalText, thinking: '', toolCalls: [] };
      },
    });

    const chat = await store.createChat(s.activePersonaId, prof.id);
    await engine.send({
      chatId: chat.id,
      prompt: 'Extract SEO tags',
      personaId: s.activePersonaId,
      modelProfileId: prof.id,
      mode: 'agent',
    });

    expect(seenUserContents[3]).toContain('STRATEGY PIVOT');
    const saved = await store.getChat(chat.id);
    const lastAssistant = [...(saved?.messages ?? [])].reverse().find((m) => m.role === 'assistant');
    expect(lastAssistant?.interrupted).toBeFalsy();
    expect(lastAssistant?.content).toContain('Recovered via strategy pivot!');
  });

  it('still stops safely when the exact same broken command loops > sameCmdLimit times', async () => {
    const ud = await makeTempDir('andy-v157-loop-');
    const store = new AnddyStore(ud);
    const s = await store.getSettings();
    const prof: ModelProfile = { ...s.profiles[0], apiKey: 'test-key' };
    await store.saveSettings({
      ...s,
      workingDirectory: ud,
      autoApproveActions: true,
      maxCommandRetries: 3,
      profiles: [prof],
      activeProfileId: prof.id,
    });

    let calls = 0;
    const engine = new AssistantEngine({
      store,
      emit: () => {},
      commandRunnerFn: async () => ({ exitCode: 1, output: 'still broken' }),
      llmStreamFn: async () => {
        calls += 1;
        return {
          text: '',
          thinking: '',
          toolCalls: [{ id: `tc_${calls}`, name: 'run_command', arguments: { command: 'broken-same-cmd' } }],
        };
      },
    });

    const chat = await store.createChat(s.activePersonaId, prof.id);
    await engine.send({
      chatId: chat.id,
      prompt: 'Run broken command forever',
      personaId: s.activePersonaId,
      modelProfileId: prof.id,
      mode: 'agent',
    });

    expect(calls).toBe(4); // sameCmdLimit = max(3, 3) = 3 -> stops on 4th identical failure
    const saved = await store.getChat(chat.id);
    const lastAssistant = [...(saved?.messages ?? [])].reverse().find((m) => m.role === 'assistant');
    expect(lastAssistant?.interrupted).toBe(true);
    expect(lastAssistant?.lastError).toContain('consecutive time(s) without progress');
  });
});
