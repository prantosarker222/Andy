import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  safeStorage,
  Tray,
} from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AnddySettings, ChatAttachment, ChatSession, ModelProfile } from '../shared/types';
import { AssistantEngine } from './assistant/assistantEngine';
import { listModels, testConnection } from './llm/client';
import { AnddyStore } from './storage/store';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let store: AnddyStore;
let engine: AssistantEngine;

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
  const isSmokeTest = process.env.ANDDY_SMOKE_TEST === '1';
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
    backgroundColor: '#0a0d12',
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
      console.log('ANDDY_SMOKE_TEST_OK');
      app.quit();
    });
    mainWindow.webContents.once('did-fail-load', (_e, code, desc) => {
      console.error(`ANDDY_SMOKE_TEST_FAILED: ${code} ${desc}`);
      app.exit(1);
    });
  } else {
    try {
      tray = new Tray(createTrayIcon());
      tray.setToolTip('Anddy AI Assistant (Ctrl+Shift+Space)');
      tray.setContextMenu(
        Menu.buildFromTemplate([
          { label: 'Show / Hide Anddy', click: () => toggleWindowVisibility() },
          { type: 'separator' },
          { label: 'Quit Anddy', click: () => app.quit() },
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
      title: 'Attach File to Anddy',
      filters: [
        { name: 'Text & Code', extensions: ['txt', 'md', 'json', 'csv', 'log', 'ts', 'tsx', 'js', 'py'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const filePath = res.filePaths[0];
    const content = await fs.readFile(filePath, 'utf8');
    return {
      name: path.basename(filePath),
      content: content.slice(0, 24000),
    };
  });

  ipcMain.handle('dialog:exportMarkdown', async (_e, title: string, markdown: string) => {
    if (!mainWindow) return false;
    const safeName = title.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 40) || 'anddy-chat';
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

  ipcMain.handle(
    'assistant:send',
    (
      _e,
      params: {
        chatId: string;
        prompt: string;
        personaId: string;
        modelProfileId: string;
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
}

void app.whenReady().then(async () => {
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

  store = new AnddyStore(app.getPath('userData'), safeStorage);
  engine = new AssistantEngine({
    store,
    emit: (event) => sendToRenderer('assistant:event', event),
  });
  registerIpc();
  await createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
    }
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  engine?.stopAll();
  tray?.destroy();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
