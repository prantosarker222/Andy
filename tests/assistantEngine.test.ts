import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChatStreamEvent } from '../shared/types';
import { AssistantEngine, buildProjectSnapshot, runPowerShellCommand } from '../electron/assistant/assistantEngine';
import type { LlmResponse } from '../electron/llm/types';
import { AnddyStore } from '../electron/storage/store';
import { BackgroundTaskManager } from '../electron/terminal/backgroundTaskManager';

describe('AssistantEngine', () => {
  let tmpDir = '';
  let workDir = '';
  let store: AnddyStore;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'anddy-eng-'));
    workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'anddy-work-'));
    store = new AnddyStore(tmpDir);
    const s = await store.getSettings();
    await store.saveSettings({ ...s, workingDirectory: workDir, autoApproveActions: false });
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
    await fs.rm(workDir, { recursive: true, force: true });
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

  it('executes file tools, step updates, and command approval (approve & reject)', async () => {
    const events: ChatStreamEvent[] = [];
    let turn = 0;

    const engine = new AssistantEngine({
      store,
      emit: (ev) => {
        events.push(ev);
        if (ev.type === 'approval_required') {
          const decision = ev.request.summary.includes('blocked') ? 'reject' : 'approve';
          setTimeout(() => engine.resolveApproval(ev.request.approvalId, decision), 10);
        }
      },
      llmStreamFn: async (): Promise<LlmResponse> => {
        turn += 1;
        if (turn === 1) {
          return {
            text: 'Working on it.',
            thinking: '',
            toolCalls: [
              {
                id: 's1',
                name: 'update_steps',
                arguments: { steps: [{ title: 'Create script', status: 'done' }] },
              },
              {
                id: 'f1',
                name: 'write_file',
                arguments: { path: 'hello.txt', content: 'hi world' },
              },
              {
                id: 'f2',
                name: 'edit_file',
                arguments: { path: 'hello.txt', target: 'world', replacement: 'anddy' },
              },
              {
                id: 'f3',
                name: 'read_file',
                arguments: { path: 'hello.txt' },
              },
              {
                id: 'c1',
                name: 'run_command',
                arguments: { command: 'echo ok' },
              },
              {
                id: 'c2',
                name: 'run_command',
                arguments: { command: 'echo blocked' },
              },
            ],
          };
        }
        return { text: 'Completed!', thinking: '', toolCalls: [] };
      },
      commandRunnerFn: async (cmd) => ({ exitCode: 0, output: `ran:${cmd}` }),
    });

    const s = await store.getSettings();
    const chat = await store.createChat(s.activePersonaId, s.activeProfileId);

    await engine.send({
      chatId: chat.id,
      prompt: 'Create hello.txt and run commands',
      personaId: s.activePersonaId,
      modelProfileId: s.activeProfileId,
    });

    expect(await fs.readFile(path.join(workDir, 'hello.txt'), 'utf8')).toBe('hi anddy');
    expect(events.some((e) => e.type === 'steps_updated')).toBe(true);

    const updated = await store.getChat(chat.id);
    const activities = updated?.messages.flatMap((m) => m.toolActivities ?? []) ?? [];
    expect(activities.find((a) => a.id === 'c1')?.status).toBe('completed');
    expect(activities.find((a) => a.id === 'c2')?.status).toBe('rejected');
  });

  it('inspects system info and installs Windows apps with live streaming output', async () => {
    const events: ChatStreamEvent[] = [];
    let turn = 0;

    const engine = new AssistantEngine({
      store,
      emit: (ev) => {
        events.push(ev);
        if (ev.type === 'approval_required') {
          setTimeout(() => engine.resolveApproval(ev.request.approvalId, 'approve'), 10);
        }
      },
      llmStreamFn: async (): Promise<LlmResponse> => {
        turn += 1;
        if (turn === 1) {
          return {
            text: '',
            thinking: '',
            toolCalls: [
              { id: 'sys1', name: 'check_system_info', arguments: {} },
              {
                id: 'inst1',
                name: 'install_windows_app',
                arguments: { packageName: 'Git.Git', method: 'winget' },
              },
            ],
          };
        }
        return { text: 'Git installed!', thinking: '', toolCalls: [] };
      },
      commandRunnerFn: async (cmd, _cwd, _sig, onDelta) => {
        onDelta?.(`Running: ${cmd}\n`);
        return { exitCode: 0, output: `OK: ${cmd}` };
      },
    });

    const s = await store.getSettings();
    const chat = await store.createChat(s.activePersonaId, s.activeProfileId);

    await engine.send({
      chatId: chat.id,
      prompt: 'Install Git for Windows',
      personaId: s.activePersonaId,
      modelProfileId: s.activeProfileId,
    });

    expect(events.some((e) => e.type === 'tool_output_delta' && e.delta.includes('winget install --id "Git.Git"'))).toBe(
      true,
    );
    const updated = await store.getChat(chat.id);
    const activities = updated?.messages.flatMap((m) => m.toolActivities ?? []) ?? [];
    expect(activities.find((a) => a.id === 'sys1')?.status).toBe('completed');
    expect(activities.find((a) => a.id === 'inst1')?.status).toBe('completed');
  });

  it('injects live <project_workspace> snapshot & Antigravity clean rules while hiding .andy metadata', async () => {
    await fs.mkdir(path.join(workDir, 'src'), { recursive: true });
    await fs.writeFile(path.join(workDir, 'src', 'index.ts'), 'export const x = 1;', 'utf8');
    await fs.writeFile(path.join(workDir, 'README.md'), '# Existing Project', 'utf8');

    const snapshot = await buildProjectSnapshot(workDir);
    expect(snapshot).toContain('src/');
    expect(snapshot).toContain('index.ts');
    expect(snapshot).toContain('README.md');
    expect(snapshot).not.toContain('.andy');

    let capturedSystem = '';
    const engine = new AssistantEngine({
      store,
      emit: () => {},
      llmStreamFn: async (_profile, req): Promise<LlmResponse> => {
        capturedSystem = req.messages.find((m) => m.role === 'system')?.content || '';
        return { text: 'Inspected project.', thinking: '', toolCalls: [] };
      },
    });

    const s = await store.getSettings();
    const chat = await store.createChat(s.activePersonaId, s.activeProfileId);
    await engine.send({
      chatId: chat.id,
      prompt: 'Check my project files',
      personaId: s.activePersonaId,
      modelProfileId: s.activeProfileId,
    });

    expect(capturedSystem).toContain('<project_workspace>');
    expect(capturedSystem).toContain('index.ts');
    expect(capturedSystem).toContain('CODEBASE & CLEAN ORGANIZATION RULES');
  });

  it('times out hung PowerShell commands cleanly instead of blocking forever', async () => {
    const controller = new AbortController();
    const res = await runPowerShellCommand(
      'Start-Sleep -Seconds 30',
      os.tmpdir(),
      controller.signal,
      undefined,
      5000,
    );
    expect(res.exitCode).toBe(124);
    expect(res.output).toContain('timed out');
  }, 15000);

  it('promotes still-running commands to BackgroundTaskManager instead of killing them', async () => {
    const controller = new AbortController();
    const bgMgr = new BackgroundTaskManager();
    try {
      const res = await runPowerShellCommand(
        'Start-Sleep -Seconds 4; Write-Output "AFTER_HANDOFF"',
        os.tmpdir(),
        controller.signal,
        undefined,
        2200,
        1000,
        {
          adoptToBackground: (proc, initialOutput, startedAt) =>
            bgMgr.adopt({ proc, command: 'slow-test', cwd: os.tmpdir(), initialOutput, startedAt }),
        },
      );
      expect(res.exitCode).toBe(0);
      expect(res.stillRunning).toBe(true);
      expect(res.backgroundTaskId).toBeTruthy();
      expect(res.output).toContain('Still Running');

      // Wait for the adopted background process to finish cleanly
      const deadline = Date.now() + 10000;
      let done = bgMgr.getOutput(res.backgroundTaskId!);
      while (Date.now() < deadline && done.task?.status === 'running') {
        await new Promise((r) => setTimeout(r, 150));
        done = bgMgr.getOutput(res.backgroundTaskId!);
      }
      expect(done.task?.status).toBe('completed');
      expect(done.output).toContain('AFTER_HANDOFF');
    } finally {
      bgMgr.dispose();
    }
  }, 20000);
});
