import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AnddyStore } from '../electron/storage/store';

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

describe('v1.6.0 Chat Archive & Universal Trash Bin', () => {
  it('archives and unarchives chats while clearing pinned flag on archive', async () => {
    const ud = await makeTempDir('andy-v160-arch-');
    const store = new AnddyStore(ud);
    const chat = await store.createChat();
    await store.toggleChatPin(chat.id);
    expect((await store.getChat(chat.id))?.pinned).toBe(true);

    const archived = await store.toggleChatArchive(chat.id);
    expect(archived?.archived).toBe(true);
    expect(archived?.pinned).toBe(false);

    const summary = (await store.listChats()).find((c) => c.id === chat.id);
    expect(summary?.archived).toBe(true);

    const restored = await store.toggleChatArchive(chat.id);
    expect(restored?.archived).toBe(false);
  });

  it('moves deleted chats, tasks, notes, skills, and memories into Trash Bin and restores them cleanly', async () => {
    const ud = await makeTempDir('andy-v160-trash-');
    const store = new AnddyStore(ud);

    const chat = await store.createChat();
    chat.title = 'Important Chat';
    chat.messages.push({ id: 'm1', role: 'user', content: 'keep me safe', timestamp: Date.now() });
    await store.saveChat(chat);

    const tasks = await store.addTask('Ship v1.6.0', 'today');
    const taskId = tasks[0].id;

    const notes = await store.saveNote({ title: 'Release Note', content: 'Trash bin rocks' });
    const noteId = notes[0].id;

    const skills = await store.saveSkill({
      slug: 'trash-test-skill',
      name: 'Trash Test Skill',
      description: 'Should restore cleanly',
      content: 'Use checklist A',
      enabled: true,
    });
    const skillId = skills[0].id;

    const memories = await store.addMemory('preference', 'User prefers concise Bangla replies', ['lang']);
    const memId = memories[0].id;

    // Delete all 5
    await store.deleteChat(chat.id);
    await store.deleteTask(taskId);
    await store.deleteNote(noteId);
    await store.deleteSkill(skillId, true);
    await store.deleteMemory(memId);

    // Confirm removed from active collections
    expect(await store.getChat(chat.id)).toBeNull();
    expect((await store.listTasks()).length).toBe(0);
    expect((await store.listNotes()).length).toBe(0);
    expect((await store.listSkills()).length).toBe(0);
    expect((await store.listMemories()).length).toBe(0);

    // Confirm all 5 exist in Trash Bin
    const trash = await store.listTrash();
    expect(trash.length).toBe(5);
    expect(new Set(trash.map((t) => t.kind))).toEqual(new Set(['chat', 'task', 'note', 'skill', 'memory']));

    // Restore all 5
    for (const item of trash) {
      const res = await store.restoreTrashItem(item.id);
      expect(res.ok).toBe(true);
    }

    expect((await store.listTrash()).length).toBe(0);
    const restoredChat = await store.getChat(chat.id);
    expect(restoredChat?.title).toBe('Important Chat');
    expect(restoredChat?.messages[0]?.content).toBe('keep me safe');
    expect((await store.listTasks()).some((t) => t.id === taskId)).toBe(true);
    expect((await store.listNotes()).some((n) => n.id === noteId)).toBe(true);
    expect((await store.listSkills()).some((s) => s.slug === 'trash-test-skill')).toBe(true);
    expect((await store.listMemories()).some((m) => m.id === memId)).toBe(true);
  });

  it('supports permanent delete of a single item and emptying the entire Trash Bin', async () => {
    const ud = await makeTempDir('andy-v160-empty-');
    const store = new AnddyStore(ud);
    const t1 = (await store.addTask('Task 1'))[0];
    const t2 = (await store.addTask('Task 2'))[0];
    const t3 = (await store.addTask('Task 3'))[0];

    await store.deleteTask(t1.id);
    await store.deleteTask(t2.id);
    await store.deleteTask(t3.id);

    let trash = await store.listTrash();
    expect(trash.length).toBe(3);

    trash = await store.deleteTrashItemPermanent(trash[0].id);
    expect(trash.length).toBe(2);

    trash = await store.emptyTrash();
    expect(trash.length).toBe(0);
    expect((await store.listTrash()).length).toBe(0);
  });
});
