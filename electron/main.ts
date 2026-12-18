import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  safeStorage,
  session,
  shell,
  Tray,
} from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  AgentMode,
  AnddySettings,
  ApprovalDecision,
  ChatAttachment,
  ChatSession,
  MemoryCategory,
  ModelProfile,
  WorkspaceEntry,
} from '../shared/types';
import { AssistantEngine } from './assistant/assistantEngine';
import { AutomationSchedulerService } from './automation/schedulerService';
import { WebBrowserController } from './browser/webAgent';
import { importSkillsFromGitHub } from './github/githubInspector';
import { listModels, testConnection } from './llm/client';
import { transcribeAudioWithApi, type VoiceLanguage } from './llm/speechToText';
import { SiteMonitorService } from './monitor/siteMonitor';
import { migrateLegacyLocalStateSync } from './storage/legacyMigration';
import { AnddyStore } from './storage/store';

// Migrate legacy `%APPDATA%/anddy/Local State` BEFORE `app.whenReady()` so Chromium
// OSCrypt initializes with the key that encrypted pre-rename API keys.
migrateLegacyLocalStateSync(app.getPath('userData'));

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let store: AnddyStore;
let engine: AssistantEngine;
let browserController: WebBrowserController;
let monitorService: SiteMonitorService;
let schedulerService: AutomationSchedulerService;

function sendToRenderer(channel: string, payload: unknown) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function createTrayIcon() {
  // Minimal 16x16 PNG data URL for a crisp teal/violet orb tray icon without external asset files
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#14b8a6"/><stop offset="100%" stop-color="#8b5cf6"/></linearGradient></defs>
    <rect x="2" y="2" width="28" height="28" rx="9" fill="url(#g)"/>
    <circle cx="16" cy="16" r="5" fill="#ffffff"/>
  </svg>`;
  const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
  return nativeImage.createFromDataURL(dataUrl);
}

function toggleWindowVisibility() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isVisible() && mainWindow.isFocused()) {
    mainWindow.hide();
  } else {
    mainWindow.show();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
}

async function createWindow() {
  const isSmokeTest = process.env.ANDY_SMOKE_TEST === '1' || process.env.ANDDY_SMOKE_TEST === '1';
  const settings = await store.getSettings();

  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 860,
    minHeight: 580,
    show: !isSmokeTest,
    alwaysOnTop: isSmokeTest ? false : settings.alwaysOnTop,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#09090b',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.on('maximize', () => sendToRenderer('window:maximized', true));
  mainWindow.on('unmaximize', () => sendToRenderer('window:maximized', false));

  mainWindow.webContents.on('context-menu', (_event, params) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const template: Electron.MenuItemConstructorOptions[] = params.isEditable
      ? [
          { role: 'cut', label: 'Cut', enabled: params.editFlags.canCut },
          { role: 'copy', label: 'Copy', enabled: params.editFlags.canCopy },
          { role: 'paste', label: 'Paste', enabled: params.editFlags.canPaste },
          { type: 'separator' },
          { role: 'selectAll', label: 'Select All', enabled: params.editFlags.canSelectAll },
        ]
      : [
          { role: 'copy', label: 'Copy', enabled: params.selectionText.trim().length > 0 },
          { role: 'selectAll', label: 'Select All' },
        ];
    Menu.buildFromTemplate(template).popup({ window: mainWindow });
  });

  if (isSmokeTest) {
    mainWindow.webContents.once('did-finish-load', () => {
      const activeProf = settings.profiles.find((p) => p.id === settings.activeProfileId);
      console.log(
        `ANDY_SMOKE_TEST_OK activeProfile=${activeProf?.id ?? 'none'} keyLen=${activeProf?.apiKey.trim().length ?? 0}`,
      );
      app.quit();
    });
    mainWindow.webContents.once('did-fail-load', (_e, code, desc) => {
      console.error(`ANDY_SMOKE_TEST_FAILED: ${code} ${desc}`);
      app.exit(1);
    });
  } else {
    try {
      tray = new Tray(createTrayIcon());
      tray.setToolTip('Andy AI Assistant (Ctrl+Shift+Space)');
      tray.setContextMenu(
        Menu.buildFromTemplate([
          { label: 'Show / Hide Andy', click: () => toggleWindowVisibility() },
          { type: 'separator' },
          { label: 'Quit Andy', click: () => app.quit() },
        ]),
      );
      tray.on('click', () => toggleWindowVisibility());
    } catch {
      // Tray optional if desktop environment denies tray creation
    }

    try {
      globalShortcut.register('CommandOrControl+Shift+Space', () => toggleWindowVisibility());
    } catch {
      // Ignore if shortcut already claimed by another app
    }
  }

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

function registerIpc() {
  ipcMain.handle('window:minimize', () => mainWindow?.minimize());
  ipcMain.handle('window:maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.handle('window:close', () => mainWindow?.close());
  ipcMain.handle('window:isMaximized', () => mainWindow?.isMaximized() ?? false);
  ipcMain.handle('window:setAlwaysOnTop', async (_e, flag: boolean) => {
    mainWindow?.setAlwaysOnTop(flag);
    const cur = await store.getSettings();
    await store.saveSettings({ ...cur, alwaysOnTop: flag });
    return flag;
  });

  ipcMain.handle('dialog:pickTextFile', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      title: 'Attach Image or File to Andy',
      filters: [
        { name: 'Images & Text', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'txt', 'md', 'json', 'csv', 'log', 'ts', 'tsx', 'js', 'py'] },
        { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] },
        { name: 'Text & Code', extensions: ['txt', 'md', 'json', 'csv', 'log', 'ts', 'tsx', 'js', 'py'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const filePath = res.filePaths[0];
    const ext = path.extname(filePath).toLowerCase();
    const imageMimeMap: Record<string, string> = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.bmp': 'image/bmp',
    };
    if (imageMimeMap[ext]) {
      const buf = await fs.readFile(filePath);
      const mimeType = imageMimeMap[ext];
      return {
        name: path.basename(filePath),
        content: '[Image attached]',
        kind: 'image' as const,
        mimeType,
        dataUrl: `data:${mimeType};base64,${buf.toString('base64')}`,
      };
    }
    const content = await fs.readFile(filePath, 'utf8');
    return {
      name: path.basename(filePath),
      content: content.slice(0, 24000),
      kind: 'text' as const,
    };
  });

  ipcMain.handle('dialog:pickFolder', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory'],
      title: 'Select Working Folder for Andy Agent',
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('dialog:exportMarkdown', async (_e, title: string, markdown: string) => {
    if (!mainWindow) return false;
    const safeName = title.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 40) || 'andy-chat';
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Export Chat as Markdown',
      defaultPath: `${safeName}.md`,
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (res.canceled || !res.filePath) return false;
    await fs.writeFile(res.filePath, markdown, 'utf8');
    return true;
  });

  ipcMain.handle('clipboard:readText', () => clipboard.readText());
  ipcMain.handle('clipboard:writeText', (_e, text: string) => {
    clipboard.writeText(text ?? '');
  });

  ipcMain.handle('settings:get', () => store.getSettings());
  ipcMain.handle('settings:save', (_e, s: AnddySettings) => store.saveSettings(s));
  ipcMain.handle('llm:testConnection', (_e, profile: ModelProfile) => testConnection(profile));
  ipcMain.handle('llm:listModels', (_e, profile: ModelProfile) => listModels(profile));
  ipcMain.handle(
    'llm:transcribeAudio',
    async (_e, params: { audioBase64: string; mimeType: string; language: VoiceLanguage }) => {
      const s = await store.getSettings();
      const activeProfile = s.profiles.find((p) => p.id === s.activeProfileId) ?? s.profiles[0];
      return transcribeAudioWithApi({
        audioBase64: params.audioBase64,
        mimeType: params.mimeType,
        language: params.language,
        activeProfile,
        allProfiles: s.profiles,
      });
    },
  );

  ipcMain.handle('chats:list', () => store.listChats());
  ipcMain.handle('chats:get', (_e, id: string) => store.getChat(id));
  ipcMain.handle('chats:create', (_e, personaId?: string, modelProfileId?: string) =>
    store.createChat(personaId, modelProfileId),
  );
  ipcMain.handle('chats:save', (_e, chat: ChatSession) => store.saveChat(chat));
  ipcMain.handle('chats:togglePin', (_e, id: string) => store.toggleChatPin(id));
  ipcMain.handle('chats:delete', (_e, id: string) => store.deleteChat(id));

  ipcMain.handle('tasks:list', () => store.listTasks());
  ipcMain.handle('tasks:add', (_e, title: string, dueHint?: string) => store.addTask(title, dueHint));
  ipcMain.handle('tasks:toggle', (_e, id: string) => store.toggleTask(id));
  ipcMain.handle('tasks:delete', (_e, id: string) => store.deleteTask(id));

  ipcMain.handle('notes:list', () => store.listNotes());
  ipcMain.handle('notes:save', (_e, note: { id?: string; title: string; content: string; tags?: string[] }) =>
    store.saveNote(note),
  );
  ipcMain.handle('notes:delete', (_e, id: string) => store.deleteNote(id));

  ipcMain.handle('skills:list', () => store.listSkills());
  ipcMain.handle(
    'skills:save',
    (
      _e,
      skill: {
        id?: string;
        slug?: string;
        name: string;
        description: string;
        content: string;
        sourceUrl?: string;
        enabled?: boolean;
        autoLearned?: boolean;
      },
    ) => store.saveSkill(skill),
  );
  ipcMain.handle('skills:toggle', (_e, id: string) => store.toggleSkill(id));
  ipcMain.handle('skills:delete', (_e, id: string) => store.deleteSkill(id));
  ipcMain.handle('skills:importFromGitHub', (_e, repoOrUrl: string, specificPath?: string) =>
    importSkillsFromGitHub(repoOrUrl, store, specificPath),
  );

  ipcMain.handle('brain:listMemories', () => store.listMemories());
  ipcMain.handle('brain:addMemory', (_e, category: MemoryCategory, content: string, tags?: string[]) =>
    store.addMemory(category, content, tags),
  );
  ipcMain.handle('brain:deleteMemory', (_e, id: string) => store.deleteMemory(id));
  ipcMain.handle('brain:reflectOnChat', (_e, chatId: string) => engine.reflectAndLearn(chatId));

  ipcMain.handle('monitors:list', () => store.listMonitors());
  ipcMain.handle(
    'monitors:add',
    (_e, input: { name: string; url: string; intervalMinutes: number; keyword?: string }) =>
      monitorService.addMonitor(input),
  );
  ipcMain.handle('monitors:toggle', (_e, id: string) => monitorService.toggleMonitor(id));
  ipcMain.handle('monitors:checkNow', (_e, id: string) => monitorService.checkNow(id));
  ipcMain.handle('monitors:delete', (_e, id: string) => monitorService.deleteMonitor(id));

  ipcMain.handle('automations:list', () => store.listAutomations());
  ipcMain.handle('automations:add', (_e, input: { name: string; prompt: string; intervalMinutes: number }) =>
    schedulerService.addAutomation(input),
  );
  ipcMain.handle('automations:toggle', (_e, id: string) => schedulerService.toggleAutomation(id));
  ipcMain.handle('automations:runNow', (_e, id: string) => schedulerService.runNow(id));
  ipcMain.handle('automations:delete', (_e, id: string) => schedulerService.deleteAutomation(id));

  ipcMain.handle('workspace:listDir', async (_e, dirPath?: string): Promise<WorkspaceEntry[]> => {
    const s = await store.getSettings();
    const target = dirPath ? path.resolve(s.workingDirectory, dirPath) : s.workingDirectory;
    const entries = await fs.readdir(target, { withFileTypes: true }).catch(() => []);
    const list: WorkspaceEntry[] = entries
      .filter((ent) => ent.name !== 'node_modules' && ent.name !== '.git' && ent.name !== '.andy')
      .slice(0, 200)
      .map((ent) => {
        const fullPath = path.join(target, ent.name);
        return {
          name: ent.name,
          fullPath,
          relativePath: path.relative(s.workingDirectory, fullPath) || ent.name,
          type: ent.isDirectory() ? 'directory' : 'file',
        };
      });
    return list.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  });

  ipcMain.handle('workspace:readFile', async (_e, filePath: string) => {
    const s = await store.getSettings();
    const full = path.isAbsolute(filePath) ? filePath : path.resolve(s.workingDirectory, filePath);
    const buf = await fs.readFile(full);
    const len = Math.min(buf.length, 4096);
    for (let i = 0; i < len; i++) {
      if (buf[i] === 0) return { content: '[Binary file]', isBinary: true };
    }
    return { content: buf.toString('utf8'), isBinary: false };
  });

  ipcMain.handle('workspace:writeFile', async (_e, filePath: string, content: string) => {
    const s = await store.getSettings();
    const full = path.isAbsolute(filePath) ? filePath : path.resolve(s.workingDirectory, filePath);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, content, 'utf8');
  });

  ipcMain.handle(
    'assistant:send',
    (
      _e,
      params: {
        chatId: string;
        prompt: string;
        personaId: string;
        modelProfileId: string;
        mode?: AgentMode;
        attachments?: ChatAttachment[];
      },
    ) => {
      void engine.send(params);
    },
  );
  ipcMain.handle('assistant:regenerate', (_e, chatId: string, personaId: string, modelProfileId: string) => {
    void engine.regenerate(chatId, personaId, modelProfileId);
  });
  ipcMain.handle('assistant:stop', (_e, chatId: string) => {
    engine.stop(chatId);
  });
  ipcMain.handle('assistant:approveAction', (_e, approvalId: string, decision: ApprovalDecision) => {
    engine.resolveApproval(approvalId, decision);
  });
  ipcMain.handle('assistant:approvePlan', (_e, chatId: string) => {
    void engine.approvePlan(chatId);
  });
  ipcMain.handle('assistant:revertFileChange', (_e, chatId: string, changeId: string) =>
    engine.revertFileChange(chatId, changeId),
  );
  ipcMain.handle('assistant:undoTurn', (_e, chatId: string, userMessageId?: string) =>
    engine.undoTurn(chatId, userMessageId),
  );
  ipcMain.handle('assistant:compactChat', (_e, chatId: string) => engine.compactChat(chatId));
}

void app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'media' || permission === 'clipboard-read');
  });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'Edit',
        submenu: [
          { role: 'undo' },
          { role: 'redo' },
          { type: 'separator' },
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { role: 'selectAll' },
        ],
      },
    ]),
  );

  const userDataDir = app.getPath('userData');
  store = new AnddyStore(userDataDir, safeStorage);
  browserController = new WebBrowserController(userDataDir);
  monitorService = new SiteMonitorService(
    store,
    (event) => sendToRenderer('assistant:event', event),
    (title, body) => {
      try {
        if (Notification.isSupported()) {
          new Notification({ title, body }).show();
        }
      } catch {
        // Ignore if OS blocks toast notification
      }
    },
  );
  engine = new AssistantEngine({
    store,
    emit: (event) => sendToRenderer('assistant:event', event),
    browserController,
    monitorService,
    openTargetFn: async (target) => {
      if (/^https?:\/\//i.test(target)) {
        await shell.openExternal(target);
      } else {
        const err = await shell.openPath(target);
        if (err) throw new Error(err);
      }
    },
  });
  schedulerService = new AutomationSchedulerService(
    store,
    (job) => engine.runAutomatedPrompt(job.prompt),
    (event) => sendToRenderer('assistant:event', event),
    (title, body) => {
      try {
        if (Notification.isSupported()) new Notification({ title, body }).show();
      } catch {
        // Ignore if OS blocks notification
      }
    },
  );
  engine.setSchedulerService(schedulerService);
  registerIpc();
  await createWindow();
  if (process.env.ANDY_SMOKE_TEST !== '1' && process.env.ANDDY_SMOKE_TEST !== '1') {
    void monitorService.startAll();
    void schedulerService.startAll();
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
    }
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  engine?.stopAll();
  monitorService?.stopAll();
  schedulerService?.stopAll();
  browserController?.dispose();
  tray?.destroy();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
