import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AnddyStore } from '../electron/storage/store';

describe('AnddyStore', () => {
  let tmpDir = '';
  let store: AnddyStore;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'anddy-store-'));
    store = new AnddyStore(tmpDir);
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('initializes with NVIDIA NIM as default active profile and personas', async () => {
    const s = await store.getSettings();
    expect(s.activeProfileId).toBe('profile-nvidia-nim');
    expect(s.profiles[0].model).toBe('nvidia/nemotron-3-ultra-550b-a55b');
    expect(s.personas.length).toBeGreaterThanOrEqual(4);
  });

  it('manages tasks, notes, and pinned chats', async () => {
    await store.addTask('Buy groceries', 'today');
    const tasks = await store.listTasks();
    expect(tasks).toHaveLength(1);
    expect(tasks[0].dueHint).toBe('today');

    const { matchedTitle } = await store.completeTaskByQuery('groceries');
    expect(matchedTitle).toBe('Buy groceries');
    expect((await store.listTasks())[0].completed).toBe(true);

    await store.saveNote({ title: 'GPU Limerick', content: 'Parallel power sublime', tags: ['poem'] });
    const found = await store.searchNotes('sublime');
    expect(found).toHaveLength(1);

    const c1 = await store.createChat();
    const c2 = await store.createChat();
    await store.toggleChatPin(c1.id);
    const list = await store.listChats();
    expect(list[0].id).toBe(c1.id);
    expect(list[0].pinned).toBe(true);
    expect(list[1].id).toBe(c2.id);
  });
});
