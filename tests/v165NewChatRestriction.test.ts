import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AssistantEngine } from '../electron/assistant/assistantEngine';
import { AnddyStore } from '../electron/storage/store';
import type { ChatSession, ModelProfile } from '../shared/types';
import {
  isLikelyHomeDirectory,
  isValidProjectChatName,
  needsConversationSetup,
  sanitizeSubfolderName,
  validateNewConversationSetup,
} from '../src/utils/newChatValidation';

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

describe('v1.6.5 Mandatory Project Folder & Chat Name Restriction', () => {
  it('validates project folders and rejects bare OS Home directories or generic chat names', () => {
    expect(isLikelyHomeDirectory('')).toBe(true);
    expect(isLikelyHomeDirectory('C:\\Users\\skpra')).toBe(true);
    expect(isLikelyHomeDirectory('C:\\Users\\skpra\\')).toBe(true);
    expect(isLikelyHomeDirectory('/Users/alice')).toBe(true);
    expect(isLikelyHomeDirectory('/home/bob/')).toBe(true);
    expect(isLikelyHomeDirectory('D:\\Projects\\ClientA')).toBe(false);
    expect(isLikelyHomeDirectory('G:\\My Drive\\DriveFS\\AGY\\Andy')).toBe(false);

    expect(isValidProjectChatName('')).toBe(false);
    expect(isValidProjectChatName('a')).toBe(false);
    expect(isValidProjectChatName('New Chat')).toBe(false);
    expect(isValidProjectChatName('untitled')).toBe(false);
    expect(isValidProjectChatName('Bistar SEO Audit')).toBe(true);
    expect(isValidProjectChatName('ই-কমার্স ওয়েবসাইট')).toBe(true);

    expect(validateNewConversationSetup({ folder: '', chatName: '' }).ok).toBe(false);
    expect(
      validateNewConversationSetup({ folder: 'C:\\Users\\skpra', chatName: 'My App' }).folderError,
    ).toBeTruthy();
    expect(
      validateNewConversationSetup({ folder: 'D:\\Projects\\App', chatName: 'New Chat' }).nameError,
    ).toBeTruthy();
    expect(
      validateNewConversationSetup({ folder: 'D:\\Projects\\App', chatName: 'Client App' }).ok,
    ).toBe(true);

    expect(sanitizeSubfolderName('  My:Bad/Name*  ')).toBe('My-Bad-Name');
  });

  it('needsConversationSetup blocks unconfigured empty chats but never blocks active conversations', () => {
    expect(needsConversationSetup({ activeChat: null, workingDirectory: 'D:\\Projects\\App' })).toBe(true);

    const blankChat: ChatSession = {
      id: 'c1',
      title: 'New Chat',
      pinned: false,
      personaId: 'p',
      modelProfileId: 'm',
      messages: [],
      createdAt: 1,
      updatedAt: 1,
    };
    expect(needsConversationSetup({ activeChat: blankChat, workingDirectory: 'D:\\Projects\\App' })).toBe(true);

    const homeConfigured: ChatSession = {
      ...blankChat,
      title: 'Website Audit',
      setupCompleted: true,
      projectFolder: 'C:\\Users\\skpra',
    };
    expect(needsConversationSetup({ activeChat: homeConfigured })).toBe(true);

    const validConfigured: ChatSession = {
      ...blankChat,
      title: 'Website Audit',
      setupCompleted: true,
      projectFolder: 'D:\\Projects\\ClientSite',
    };
    expect(needsConversationSetup({ activeChat: validConfigured })).toBe(false);

    const existingWithMessages: ChatSession = {
      ...blankChat,
      messages: [{ id: 'm1', role: 'user', content: 'Hello', timestamp: 1 }],
    };
    expect(needsConversationSetup({ activeChat: existingWithMessages, workingDirectory: 'C:\\Users\\skpra' })).toBe(false);
  });

  it('persists custom project chat name & folder, preserves title on first send, and tracks recent folders', async () => {
    const ud = await makeTempDir('andy-v165-ud-');
    const proj = await makeTempDir('andy-v165-proj-');
    const store = new AnddyStore(ud);
    const s = await store.getSettings();
    const prof: ModelProfile = {
      ...s.profiles[0],
      id: 'p1',
      apiKey: 'fake-key',
      capability: 'text',
    };
    const savedSettings = await store.saveSettings({
      ...s,
      workingDirectory: proj,
      enableAssistantTools: false,
      profiles: [prof],
      activeProfileId: 'p1',
    });

    expect(savedSettings.recentWorkingDirectories).toContain(path.resolve(proj));
    expect(
      savedSettings.recentWorkingDirectories?.some(
        (d) => d.toLowerCase() === path.resolve(os.homedir()).toLowerCase(),
      ),
    ).toBe(false);

    const created = await store.createChat(s.activePersonaId, 'p1', 'Bistar SEO Audit', proj);
    expect(created.title).toBe('Bistar SEO Audit');
    expect(created.projectFolder).toBe(path.resolve(proj));
    expect(created.setupCompleted).toBe(true);

    const engine = new AssistantEngine({
      store,
      emit: () => {},
      llmStreamFn: async () => ({ text: 'Started SEO audit.', thinking: '', toolCalls: [] }),
    });

    await engine.send({
      chatId: created.id,
      prompt: 'Analyze the homepage meta tags first',
      personaId: s.activePersonaId,
      modelProfileId: 'p1',
      mode: 'agent',
    });

    const reloaded = await store.getChat(created.id);
    expect(reloaded?.title).toBe('Bistar SEO Audit');
    expect(reloaded?.projectFolder).toBe(path.resolve(proj));
  });
});
