import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AssistantEngine } from '../electron/assistant/assistantEngine';
import { CompanionBridgeServer } from '../electron/companion/companionServer';
import { discoverLocalModels } from '../electron/llm/localDiscovery';
import { AnddyStore } from '../electron/storage/store';
import { searchProjectText } from '../electron/workspace/projectSearch';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'andy-v10-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    await fs.rm(d, { recursive: true, force: true }).catch(() => {});
  }
});

describe('Andy v1.0.0 Features (Companion, Checkpoints, Search, Failover)', () => {
  it('creates and restores multi-turn workspace checkpoints cleanly', async () => {
    const userDir = await makeTempDir();
    const projectDir = await makeTempDir();
    const targetFile = path.join(projectDir, 'app.ts');
    await fs.writeFile(targetFile, 'export const version = 1;\n', 'utf8');

    const store = new AnddyStore(userDir);
    const s = await store.getSettings();
    await store.saveSettings({ ...s, workingDirectory: projectDir });

    const list1 = await store.createCheckpoint('Before refactor');
    expect(list1.length).toBe(1);
    expect(list1[0].fileCount).toBe(1);

    await fs.writeFile(targetFile, 'export const version = 999; // broken\n', 'utf8');
    expect(await fs.readFile(targetFile, 'utf8')).toContain('999');

    const res = await store.restoreCheckpoint(list1[0].id);
    expect(res.ok).toBe(true);
    expect(res.restoredFiles).toBe(1);
    expect(await fs.readFile(targetFile, 'utf8')).toBe('export const version = 1;\n');

    const afterDel = await store.deleteCheckpoint(list1[0].id);
    expect(afterDel.length).toBe(0);
  });

  it('searches project text files while skipping node_modules and binaries', async () => {
    const projectDir = await makeTempDir();
    await fs.mkdir(path.join(projectDir, 'src'), { recursive: true });
    await fs.mkdir(path.join(projectDir, 'node_modules', 'pkg'), { recursive: true });
    await fs.writeFile(path.join(projectDir, 'src', 'hello.ts'), 'const alpha = "findMeHere";\n', 'utf8');
    await fs.writeFile(path.join(projectDir, 'node_modules', 'pkg', 'ignored.js'), 'findMeHere', 'utf8');
    await fs.writeFile(path.join(projectDir, 'bin.dat'), Buffer.from([0, 1, 2, 3]));

    const matches = await searchProjectText(projectDir, 'findMeHere');
    expect(matches.length).toBe(1);
    expect(matches[0].relativePath).toBe('src/hello.ts');
    expect(matches[0].line).toBe(1);
  });

  it('starts CompanionBridgeServer with token auth and serves state', async () => {
    const userDir = await makeTempDir();
    const store = new AnddyStore(userDir);
    const engine = new AssistantEngine({ store, emit: () => {} });
    const bridge = new CompanionBridgeServer({ store, engine, token: 'testtoken123' });

    const info = await bridge.start(0);
    try {
      expect(info.running).toBe(true);
      const baseUrl = `http://127.0.0.1:${info.port}`;

      const healthRes = await fetch(`${baseUrl}/health`);
      expect(healthRes.status).toBe(200);

      const unauthRes = await fetch(`${baseUrl}/api/state`);
      expect(unauthRes.status).toBe(401);

      const authRes = await fetch(`${baseUrl}/api/state`, {
        headers: { 'x-andy-token': 'testtoken123' },
      });
      expect(authRes.status).toBe(200);
      const json = (await authRes.json()) as { ok: boolean };
      expect(json.ok).toBe(true);
    } finally {
      bridge.stop();
    }
  });

  it('automatically fails over to a backup model profile when primary fails', async () => {
    const userDir = await makeTempDir();
    const store = new AnddyStore(userDir);
    const s = await store.getSettings();
    const primary = { ...s.profiles[0], apiKey: 'test-key-primary' };
    const backup = {
      id: 'backup-local',
      name: 'Backup Local',
      protocol: 'openai-compatible' as const,
      capability: 'text' as const,
      baseUrl: 'http://127.0.0.1:11434/v1',
      apiKey: '',
      model: 'qwen2.5:7b',
    };
    await store.saveSettings({
      ...s,
      profiles: [primary, backup],
      activeProfileId: primary.id,
      enableAssistantTools: false,
      autoFailover: true,
    });

    const events: string[] = [];
    const calledModels: string[] = [];
    const engine = new AssistantEngine({
      store,
      emit: (ev) => {
        if (ev.type === 'focus_update') events.push(ev.focusText);
      },
      llmStreamFn: async (prof, _req, callbacks) => {
        calledModels.push(prof.id);
        if (prof.id === primary.id) {
          throw new Error('HTTP 503 Upstream unavailable');
        }
        callbacks.onTextDelta?.('Recovered via backup');
        return { text: 'Recovered via backup', thinking: '', toolCalls: [] };
      },
    });

    const chat = await store.createChat(s.activePersonaId, primary.id);
    await engine.send({
      chatId: chat.id,
      prompt: 'Hello?',
      personaId: s.activePersonaId,
      modelProfileId: primary.id,
    });

    expect(calledModels).toEqual([primary.id, 'backup-local']);
    expect(events.some((e) => e.includes('Failover'))).toBe(true);
    const updated = await store.getChat(chat.id);
    expect(updated?.messages.at(-1)?.content).toBe('Recovered via backup');
  });

  it('probes local Ollama/LM Studio endpoints safely without throwing', async () => {
    const models = await discoverLocalModels();
    expect(Array.isArray(models)).toBe(true);
  });
});
