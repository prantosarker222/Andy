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
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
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
import { AssistantEngine, runPowerShellCommand } from './assistant/assistantEngine';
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
let isQuitting = false;
let terminalCwd = '';
let terminalController: AbortController | null = null;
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

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function createTrayIcon() {
  // Generate a crisp 16x16 RGBA PNG directly (Windows Tray requires PNG/ICO, not SVG)
  const size = 16;
  const raw = Buffer.alloc((1 + size * 4) * size);
  for (let y = 0; y < size; y++) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0; // filter type 0
    for (let x = 0; x < size; x++) {
      const idx = rowStart + 1 + x * 4;
      const dx = x - 7.5;
      const dy = y - 7.5;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist <= 7.2) {
        // Teal-to-violet gradient orb with white center dot
        if (dist <= 2.4) {
          raw[idx] = 255;
          raw[idx + 1] = 255;
          raw[idx + 2] = 255;
          raw[idx + 3] = 255;
        } else {
          const t = (x + y) / (size * 2);
          raw[idx] = Math.round(20 + (139 - 20) * t);
          raw[idx + 1] = Math.round(184 + (92 - 184) * t);
          raw[idx + 2] = Math.round(166 + (246 - 166) * t);
          raw[idx + 3] = 255;
        }
      } else {
        raw[idx + 3] = 0;
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const idat = zlib.deflateSync(raw);
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
  return nativeImage.createFromBuffer(png);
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
  const startInTray = process.argv.includes('--tray');
  const settings = await store.getSettings();

  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 860,
    minHeight: 580,
    show: !isSmokeTest && !startInTray,
    icon: createTrayIcon(),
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
  mainWindow.on('close', (event) => {
    if (!isSmokeTest && !isQuitting) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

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
      tray.setToolTip('Andy AI Assistant (Running in Background)');
      tray.setContextMenu(
        Menu.buildFromTemplate([
          {
            label: 'Show Andy',
            click: () => {
              if (!mainWindow || mainWindow.isDestroyed()) return;
              mainWindow.show();
              if (mainWindow.isMinimized()) mainWindow.restore();
              mainWindow.focus();
            },
          },
          { label: 'Hide to Tray', click: () => mainWindow?.hide() },
          { type: 'separator' },
          {
            label: 'Exit Andy',
            click: () => {
              isQuitting = true;
              app.quit();
            },
          },
        ]),
      );
      tray.on('click', () => toggleWindowVisibility());
      tray.on('double-click', () => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        mainWindow.show();
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      });
    } catch {
      // Tray optional if desktop environment denies tray creation
    }

    try {
      globalShortcut.register('CommandOrControl+Shift+Space', () => toggleWindowVisibility());
      globalShortcut.register('CommandOrControl+Shift+M', () => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        mainWindow.show();
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
        sendToRenderer('voice:toggle', true);
      });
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
  ipcMain.handle('settings:save', (_e, s: AnddySettings) => {
    try {
      app.setLoginItemSettings({
        openAtLogin: Boolean(s.launchOnStartup),
        args: ['--tray'],
      });
    } catch {
      // Ignore if OS policy blocks login item updates
    }
    return store.saveSettings(s);
  });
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

  ipcMain.handle('workspace:getTerminalCwd', async () => {
    const s = await store.getSettings();
    if (!terminalCwd) terminalCwd = s.workingDirectory;
    return terminalCwd;
  });

  ipcMain.handle('workspace:killTerminal', () => {
    terminalController?.abort();
    terminalController = null;
  });

  ipcMain.handle('workspace:runTerminal', async (_e, command: string) => {
    const s = await store.getSettings();
    if (!terminalCwd) terminalCwd = s.workingDirectory;
    const trimmed = command.trim();
    const cdMatch = trimmed.match(/^cd\s+(.+)$/i);
    if (cdMatch && !trimmed.includes(';') && !trimmed.includes('&')) {
      const targetRaw = cdMatch[1].trim().replace(/^["']|["']$/g, '');
      const resolved = path.isAbsolute(targetRaw) ? path.resolve(targetRaw) : path.resolve(terminalCwd, targetRaw);
      const exists = await fs
        .stat(resolved)
        .then((st) => st.isDirectory())
        .catch(() => false);
      if (exists) {
        terminalCwd = resolved;
        return { exitCode: 0, output: `Changed directory to ${terminalCwd}`, cwd: terminalCwd };
      }
      return { exitCode: 1, output: `Directory not found: ${resolved}`, cwd: terminalCwd };
    }

    terminalController?.abort();
    terminalController = new AbortController();
    const activeCtrl = terminalController;
    try {
      const res = await runPowerShellCommand(
        command,
        terminalCwd,
        activeCtrl.signal,
        (chunk) => sendToRenderer('terminal:output', chunk),
        120000,
        10000,
      );
      return { ...res, cwd: terminalCwd };
    } finally {
      if (terminalController === activeCtrl) terminalController = null;
    }
  });

  ipcMain.handle('app:getVersion', () => app.getVersion());
  ipcMain.handle('app:openExternal', (_e, url: string) => shell.openExternal(url));
  ipcMain.handle('app:downloadAndInstallUpdate', async (_e, downloadUrl: string) => {
    try {
      if (!/^https:\/\/github\.com\//i.test(downloadUrl)) {
        return { ok: false, error: 'Invalid update URL.' };
      }
      sendToRenderer('app:updateProgress', { percent: 5, status: 'Connecting to GitHub...' });
      const res = await fetch(downloadUrl, { signal: AbortSignal.timeout(120000) });
      if (!res.ok || !res.body) {
        return { ok: false, error: `Download failed (HTTP ${res.status})` };
      }
      const total = Number(res.headers.get('content-length') || 0);
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          received += value.byteLength;
          const pct = total > 0 ? Math.min(95, Math.round((received / total) * 95)) : 50;
          sendToRenderer('app:updateProgress', { percent: pct, status: `Downloading (${Math.round(received / (1024 * 1024))} MB)...` });
        }
      }
      const buf = Buffer.concat(chunks.map((c) => Buffer.from(c)));
      if (buf.byteLength < 5 * 1024 * 1024) {
        return { ok: false, error: 'Downloaded installer looks incomplete.' };
      }
      const destPath = path.join(os.tmpdir(), `Andy-Setup-Update-${Date.now()}.exe`);
      await fs.writeFile(destPath, buf);
      sendToRenderer('app:updateProgress', { percent: 100, status: 'Installing & restarting...' });
      spawn(destPath, ['/S'], { detached: true, stdio: 'ignore' }).unref();
      setTimeout(() => {
        isQuitting = true;
        app.quit();
      }, 600);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
  ipcMain.handle('app:checkForUpdate', async () => {
    const currentVersion = app.getVersion();
    try {
      const res = await fetch('https://api.github.com/repos/prantosarker222/Andy/releases/latest', {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Andy-Desktop' },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) {
        return {
          hasUpdate: false,
          currentVersion,
          latestVersion: currentVersion,
          releaseUrl: 'https://github.com/prantosarker222/Andy/releases',
          error: `GitHub API HTTP ${res.status}`,
        };
      }
      const json = (await res.json()) as {
        tag_name?: string;
        html_url?: string;
        assets?: Array<{ name?: string; browser_download_url?: string }>;
      };
      const latestVersion = (json.tag_name || currentVersion).replace(/^v/i, '');
      const toNums = (v: string) => v.split('.').map((n) => parseInt(n, 10) || 0);
      const curParts = toNums(currentVersion);
      const latParts = toNums(latestVersion);
      let hasUpdate = false;
      for (let i = 0; i < 3; i++) {
        if ((latParts[i] || 0) > (curParts[i] || 0)) { hasUpdate = true; break; }
        if ((latParts[i] || 0) < (curParts[i] || 0)) break;
      }
      const setupAsset = (json.assets ?? []).find((a) => a.name === 'Andy-Setup.exe' || a.name === 'Andy.exe');
      return {
        hasUpdate,
        currentVersion,
        latestVersion,
        releaseUrl: json.html_url || 'https://github.com/prantosarker222/Andy/releases',
        downloadUrl: setupAsset?.browser_download_url,
      };
    } catch (err) {
      return {
        hasUpdate: false,
        currentVersion,
        latestVersion: currentVersion,
        releaseUrl: 'https://github.com/prantosarker222/Andy/releases',
        error: err instanceof Error ? err.message : String(err),
      };
    }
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

const isSmokeEnv = process.env.ANDY_SMOKE_TEST === '1' || process.env.ANDDY_SMOKE_TEST === '1';
if (!isSmokeEnv && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (!mainWindow.isVisible()) mainWindow.show();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
}

app.on('before-quit', () => {
  isQuitting = true;
});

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
  if (isQuitting || process.env.ANDY_SMOKE_TEST === '1' || process.env.ANDDY_SMOKE_TEST === '1') {
    app.quit();
  }
});
