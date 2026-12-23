import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AnddyStore, sanitizeApiKey } from '../electron/storage/store';
import { migrateLegacyLocalStateSync } from '../electron/storage/legacyMigration';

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

  it('sanitizes accidental quotes, Bearer prefix, and newlines from API keys', () => {
    expect(sanitizeApiKey('  "Bearer nvapi-abc123"\r\n')).toBe('nvapi-abc123');
    expect(sanitizeApiKey("  'nvapi-xyz789'  ")).toBe('nvapi-xyz789');
    expect(sanitizeApiKey('bearer nvapi-test\nkey')).toBe('nvapi-testkey');
    expect(sanitizeApiKey('   ')).toBe('');
  });

  it('migrates and self-heals legacy anddy Local State key when enc: ciphertext matches', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'andy-migrate-'));
    try {
      const legacyDir = path.join(parent, 'anddy');
      const newDir = path.join(parent, 'andy');
      await fs.mkdir(path.join(legacyDir, 'anddy'), { recursive: true });
      await fs.mkdir(path.join(newDir, 'andy'), { recursive: true });

      const legacyLocalState = { os_crypt: { encrypted_key: 'OLD_KEY_BASE64' }, other: true };
      const legacySettings = {
        profiles: [{ id: 'profile-nvidia-nim', apiKey: 'enc:shared_cipher' }],
      };
      await fs.writeFile(path.join(legacyDir, 'Local State'), JSON.stringify(legacyLocalState), 'utf8');
      await fs.writeFile(path.join(legacyDir, 'anddy', 'settings.json'), JSON.stringify(legacySettings), 'utf8');

      // 1. Fresh migration copies Local State
      expect(migrateLegacyLocalStateSync(newDir)).toBe(true);
      const copied = JSON.parse(await fs.readFile(path.join(newDir, 'Local State'), 'utf8')) as {
        os_crypt: { encrypted_key: string };
      };
      expect(copied.os_crypt.encrypted_key).toBe('OLD_KEY_BASE64');

      // 2. Self-healing overwrites mismatched Local State when enc: ciphertext matches legacy settings
      await fs.writeFile(
        path.join(newDir, 'Local State'),
        JSON.stringify({ os_crypt: { encrypted_key: 'NEW_WRONG_KEY' }, extra: 1 }),
        'utf8',
      );
      await fs.writeFile(path.join(newDir, 'andy', 'settings.json'), JSON.stringify(legacySettings), 'utf8');
      expect(migrateLegacyLocalStateSync(newDir)).toBe(true);
      const healed = JSON.parse(await fs.readFile(path.join(newDir, 'Local State'), 'utf8')) as {
        os_crypt: { encrypted_key: string };
        extra?: number;
      };
      expect(healed.os_crypt.encrypted_key).toBe('OLD_KEY_BASE64');
      expect(healed.extra).toBe(1);

      // 3. Does NOT overwrite if user re-saved a brand new encrypted key
      await fs.writeFile(
        path.join(newDir, 'Local State'),
        JSON.stringify({ os_crypt: { encrypted_key: 'USER_NEW_KEY' } }),
        'utf8',
      );
      await fs.writeFile(
        path.join(newDir, 'andy', 'settings.json'),
        JSON.stringify({ profiles: [{ id: 'profile-nvidia-nim', apiKey: 'enc:brand_new_cipher' }] }),
        'utf8',
      );
      expect(migrateLegacyLocalStateSync(newDir)).toBe(false);
      const kept = JSON.parse(await fs.readFile(path.join(newDir, 'Local State'), 'utf8')) as {
        os_crypt: { encrypted_key: string };
      };
      expect(kept.os_crypt.encrypted_key).toBe('USER_NEW_KEY');
    } finally {
      await fs.rm(parent, { recursive: true, force: true });
    }
  });

  it('scopes chats, tasks, notes, skills, and MEMORY.md inside <ProjectFolder>/.andy when workingDirectory is set', async () => {
    const projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'andy-proj-'));
    try {
      const s = await store.getSettings();
      await store.saveSettings({ ...s, workingDirectory: projectDir });

      expect(store.getActiveDataDir()).toBe(path.join(projectDir, '.andy'));
      await store.addTask('Project-scoped task');
      await store.saveNote({ title: 'Project Note', content: 'Stored in project folder' });
      await store.addMemory('fact', 'Project uses TypeScript', ['ts']);
      const chat = await store.createChat();
      expect(chat.id).toBeTruthy();

      const tasksRaw = await fs.readFile(path.join(projectDir, '.andy', 'tasks.json'), 'utf8');
      expect(tasksRaw).toContain('Project-scoped task');
      const memoryMd = await fs.readFile(path.join(projectDir, '.andy', 'MEMORY.md'), 'utf8');
      expect(memoryMd).toContain('Project uses TypeScript');
      const chatFiles = await fs.readdir(path.join(projectDir, '.andy', 'chats'));
      expect(chatFiles.length).toBeGreaterThanOrEqual(1);
    } finally {
      await fs.rm(projectDir, { recursive: true, force: true });
    }
  });

  it('auto-connects all NVIDIA Multi-Model Chain profiles using the single primary NVIDIA API key', async () => {
    const s = await store.getSettings();
    const updatedProfiles = s.profiles.map((p) =>
      p.id === 'profile-nvidia-nim' ? { ...p, apiKey: 'test-nv-key-123' } : p,
    );
    await store.saveSettings({ ...s, profiles: updatedProfiles });

    const reloaded = await store.getSettings();
    const nvidiaIds = [
      'profile-nvidia-nim',
      'profile-nvidia-research',
      'profile-nvidia-coder',
      'profile-nvidia-vision',
      'profile-nvidia-image',
      'profile-nvidia-stt',
    ];
    for (const id of nvidiaIds) {
      const prof = reloaded.profiles.find((p) => p.id === id);
      expect(prof).toBeDefined();
      expect(prof?.apiKey).toBe('test-nv-key-123');
    }
  });

  it('locks assistantName and primary persona name against edits after initial save', async () => {
    const s = await store.getSettings();
    expect(s.assistantName).toBe('Andy');
    await store.saveSettings({
      ...s,
      assistantName: 'RenamedBot',
      personas: s.personas.map((p) => (p.id === 'persona-anddy' ? { ...p, name: 'RenamedBot' } : p)),
    });
    const reloaded = await store.getSettings();
    expect(reloaded.assistantName).toBe('Andy');
    expect(reloaded.personas.find((p) => p.id === 'persona-anddy')?.name).toBe('Andy');
  });
});
