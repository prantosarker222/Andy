import {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  safeStorage,
  screen,
  session,
  shell,
  Tray,
} from 'electron';
import QRCode from 'qrcode';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import type {
  AgentMode,
  AnddySettings,
  ApprovalDecision,
  ChatAttachment,
  ChatSession,
  EventTriggerKind,
  McpServerConfig,
  MemoryCategory,
  ModelProfile,
  OfflineWhisperModel,
  WorkflowChain,
  WorkspaceEntry,
} from '../shared/types';
import { AssistantEngine, runPowerShellCommand } from './assistant/assistantEngine';
import { AutomationSchedulerService } from './automation/schedulerService';
import { EventWatcherService } from './automation/watcherService';
import { WorkflowChainService } from './automation/workflowService';
import { recordInteractiveBrowserSession } from './browser/recorder';
import { WebBrowserController } from './browser/webAgent';
import { clipWebOrYouTubeUrl } from './browser/webClipper';
import { CompanionBridgeServer } from './companion/companionServer';
import { TelegramBotService } from './companion/telegramBot';
import { discardGitSandbox, getGitSandboxStatus, mergeGitSandbox, startGitSandbox } from './github/gitSandbox';
import { getGitWorkspaceStatus, syncWorkspaceToGitHub } from './github/gitSync';
import { importSkillsFromGitHub } from './github/githubInspector';
import { backupSkillsToGitHub, restoreSkillsFromGitHub } from './github/skillsBackup';
import {
  getBuiltInSkillBySlug,
  installSkillFromCatalog,
  listBuiltInSkillsPage,
  searchSkillCatalogEntries,
  syncRemoteSkillCatalog,
} from './github/skillCatalog';
import { listModels, testConnection } from './llm/client';
import { countPoolByRole, probeModelPoolHealth, syncAllConfiguredModelPools, syncModelPoolFromProfile } from './llm/modelPool';
import { discoverLocalModels } from './llm/localDiscovery';
import { getOfflineWhisperStatus, installOfflineWhisper } from './llm/offlineWhisper';
import { transcribeAudioWithApi, type VoiceLanguage } from './llm/speechToText';
import { synthesizeSpeech } from './llm/textToSpeech';
import { SiteMonitorService } from './monitor/siteMonitor';
import { extractDocumentText } from './parsers/docReader';
import { isMediaExtension, readMediaFile } from './parsers/mediaReader';
import { migrateLegacyLocalStateSync } from './storage/legacyMigration';
import { exportChatBackup, restoreChatBackup } from './storage/chatBackup';
import { AnddyStore } from './storage/store';
import { InteractiveShellManager } from './terminal/interactiveShell';
import { BackgroundTaskManager } from './terminal/backgroundTaskManager';
import { SwarmManager } from './swarm/swarmManager';
import { checkSystemDoctor, installDoctorTool } from './system/doctor';
import { AutoUpdaterService } from './system/autoUpdater';
import { searchProjectText } from './workspace/projectSearch';

const execFileAsync = promisify(execFile);

// Migrate legacy `%APPDATA%/anddy/Local State` BEFORE `app.whenReady()` so Chromium
// OSCrypt initializes with the key that encrypted pre-rename API keys.
migrateLegacyLocalStateSync(app.getPath('userData'));

let mainWindow: BrowserWindow | null = null;
let hudWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let terminalCwd = '';
let terminalController: AbortController | null = null;
let store: AnddyStore;
let engine: AssistantEngine;
let browserController: WebBrowserController;
let monitorService: SiteMonitorService;
let schedulerService: AutomationSchedulerService;
let watcherService: EventWatcherService;
let interactiveShell: InteractiveShellManager;
let bgTaskManager: BackgroundTaskManager;
let swarmManager: SwarmManager;
let companionServer: CompanionBridgeServer;
let telegramBot: TelegramBotService;
let workflowService: WorkflowChainService;
let autoUpdater: AutoUpdaterService;
let pendingContextArg: { path: string; kind: 'file' | 'directory' } | null = null;

async function extractContextArgFromArgv(argv: string[]): Promise<{ path: string; kind: 'file' | 'directory' } | null> {
  const idx = argv.findIndex((a) => a === '--context-path');
  const candidate = idx !== -1 ? argv[idx + 1] : undefined;
  if (!candidate || candidate.startsWith('--')) return null;
  try {
    const st = await fs.stat(candidate);
    return { path: path.resolve(candidate), kind: st.isDirectory() ? 'directory' : 'file' };
  } catch {
    return null;
  }
}

async function getWindowsContextMenuStatus(): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  try {
    await execFileAsync('reg.exe', ['query', 'HKCU\\Software\\Classes\\*\\shell\\AskAndy'], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

async function setWindowsContextMenuEnabled(
  enabled: boolean,
  assistantLabel = 'Andy',
): Promise<{ ok: boolean; enabled: boolean; error?: string }> {
  if (process.platform !== 'win32') {
    return { ok: false, enabled: false, error: 'Windows only.' };
  }
  const keys = [
    'HKCU\\Software\\Classes\\*\\shell\\AskAndy',
    'HKCU\\Software\\Classes\\Directory\\shell\\AskAndy',
    'HKCU\\Software\\Classes\\Directory\\Background\\shell\\AskAndy',
  ];
  try {
    if (!enabled) {
      for (const k of keys) {
        await execFileAsync('reg.exe', ['delete', k, '/f'], { timeout: 3000 }).catch(() => {});
      }
      return { ok: true, enabled: false };
    }
    const exePath = process.execPath;
    for (const k of keys) {
      const argVar = k.includes('Background') ? '%V' : '%1';
      await execFileAsync('reg.exe', ['add', k, '/ve', '/d', `Ask ${assistantLabel}`, '/f'], { timeout: 3000 });
      await execFileAsync('reg.exe', ['add', k, '/v', 'Icon', '/d', `${exePath},0`, '/f'], { timeout: 3000 });
      await execFileAsync(
        'reg.exe',
        ['add', `${k}\\command`, '/ve', '/d', `"${exePath}" --context-path "${argVar}"`, '/f'],
        { timeout: 3000 },
      );
    }
    return { ok: true, enabled: true };
  } catch (err) {
    return { ok: false, enabled: await getWindowsContextMenuStatus(), error: err instanceof Error ? err.message : String(err) };
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function markdownToPrintableHtml(title: string, content: string): string {
  const isHtml = /^\s*<(?:!doctype|html|div|h1|body)/i.test(content);
  if (isHtml) return content;

  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const htmlLines: string[] = [];
  let inCode = false;
  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      if (!inCode) {
        inCode = true;
        htmlLines.push('<pre><code>');
      } else {
        inCode = false;
        htmlLines.push('</code></pre>');
      }
      continue;
    }
    if (inCode) {
      htmlLines.push(escapeHtml(line) + '\n');
      continue;
    }
    if (line.startsWith('### ')) {
      htmlLines.push(`<h3>${escapeHtml(line.slice(4))}</h3>`);
    } else if (line.startsWith('## ')) {
      htmlLines.push(`<h2>${escapeHtml(line.slice(3))}</h2>`);
    } else if (line.startsWith('# ')) {
      htmlLines.push(`<h1>${escapeHtml(line.slice(2))}</h1>`);
    } else if (/^\s*[-*]\s+/.test(line)) {
      htmlLines.push(`<p style="margin:3px 0 3px 16px;">• ${escapeHtml(line.replace(/^\s*[-*]\s+/, ''))}</p>`);
    } else if (!line.trim()) {
      htmlLines.push('<div style="height:8px;"></div>');
    } else {
      htmlLines.push(`<p>${escapeHtml(line)}</p>`);
    }
  }
  if (inCode) htmlLines.push('</code></pre>');

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: 'Segoe UI', Arial, sans-serif; color: #18181b; background: #ffffff; margin: 32px; line-height: 1.55; font-size: 13px; }
  h1 { font-size: 20px; border-bottom: 1px solid #e4e4e7; padding-bottom: 8px; margin-bottom: 16px; }
  h2 { font-size: 16px; margin-top: 20px; color: #09090b; }
  h3 { font-size: 14px; margin-top: 14px; color: #27272a; }
  p { margin: 6px 0; white-space: pre-wrap; }
  pre { background: #f4f4f5; border: 1px solid #e4e4e7; border-radius: 8px; padding: 12px; overflow-x: auto; font-family: Consolas, monospace; font-size: 11.5px; white-space: pre-wrap; }
</style>
</head>
<body>
${htmlLines.join('\n')}
</body>
</html>`;
}

async function capturePrimaryScreen(): Promise<ChatAttachment | null> {
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: 1600, height: 900 },
  });
  if (!sources || sources.length === 0) return null;
  const img = sources[0].thumbnail;
  if (img.isEmpty()) return null;
  const dataUrl = img.toDataURL();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return {
    name: `screenshot-${stamp}.png`,
    content: '[Screen Capture attached]',
    kind: 'image',
    mimeType: 'image/png',
    dataUrl,
  };
}

function sendToRenderer(channel: string, payload: unknown) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
  if (hudWindow && !hudWindow.isDestroyed()) {
    hudWindow.webContents.send(channel, payload);
  }
  if (channel === 'assistant:event' && companionServer) {
    companionServer.broadcastEvent(payload as never);
  }
  if (
    channel === 'assistant:event' &&
    telegramBot &&
    payload &&
    typeof payload === 'object' &&
    (payload as { type?: string }).type === 'approval_required'
  ) {
    const req = (payload as { request?: Parameters<TelegramBotService['notifyApproval']>[0] }).request;
    if (req) void telegramBot.notifyApproval(req);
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
  for (const candidate of [
    path.join(__dirname, '../build/icon.ico'),
    path.join(__dirname, '../build/icon.png'),
  ]) {
    try {
      if (fsSync.existsSync(candidate)) {
        const img = nativeImage.createFromPath(candidate);
        if (!img.isEmpty()) return img;
      }
    } catch {
      // Fallback to procedural icon below
    }
  }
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

function applyTrayBranding(label: string) {
  if (!tray) return;
  tray.setToolTip(`${label} AI Assistant (Running in Background)`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: `Show ${label}`,
        click: () => {
          if (!mainWindow || mainWindow.isDestroyed()) return;
          mainWindow.show();
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.focus();
        },
      },
      {
        label: 'Quick Spotlight HUD (Ctrl+Shift+H)',
        click: () => void toggleHudWindow(),
      },
      { label: 'Hide to Tray', click: () => mainWindow?.hide() },
      { type: 'separator' },
      {
        label: `Exit ${label}`,
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]),
  );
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

async function createHudWindow(): Promise<BrowserWindow> {
  if (hudWindow && !hudWindow.isDestroyed()) return hudWindow;
  const workArea = screen.getPrimaryDisplay().workArea;
  const width = 680;
  const height = 430;
  const x = Math.round(workArea.x + (workArea.width - width) / 2);
  const y = Math.round(workArea.y + 72);

  hudWindow = new BrowserWindow({
    width,
    height,
    x,
    y,
    show: false,
    frame: false,
    transparent: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    backgroundColor: '#09090b',
    icon: createTrayIcon(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  hudWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      hudWindow?.hide();
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    await hudWindow.loadURL(`${devUrl}?hud=1`);
  } else {
    await hudWindow.loadFile(path.join(__dirname, '../dist/index.html'), { search: 'hud=1' });
  }
  return hudWindow;
}

async function toggleHudWindow() {
  const win = await createHudWindow();
  if (win.isVisible()) {
    win.hide();
  } else {
    win.show();
    win.focus();
  }
}

async function createWindow() {
  const isSmokeTest = process.env.ANDY_SMOKE_TEST === '1' || process.env.ANDDY_SMOKE_TEST === '1';
  const startInTray = process.argv.includes('--tray');
  const settings = await store.getSettings();

  mainWindow = new BrowserWindow({
    width: 1200,
    height: 780,
    minWidth: 720,
    minHeight: 500,
    show: !isSmokeTest && !startInTray,
    icon: createTrayIcon(),
    alwaysOnTop: isSmokeTest ? false : settings.alwaysOnTop,
    frame: false,
    backgroundColor: '#09090b',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true,
    },
  });

  // Security guard for embedded In-App Chromium Browser (<webview>)
  mainWindow.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    webPreferences.webSecurity = true;
    webPreferences.allowRunningInsecureContent = false;
    params.partition = 'persist:andy-browser';
    if (params.src && !/^(https?:\/\/|about:blank)/i.test(params.src)) {
      event.preventDefault();
    }
  });

  // Route clicked external links & popups into the In-App Browser (instead of spawning bare Electron windows)
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      sendToRenderer('browser:openUrl', url);
    }
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    const isOwnApp =
      url.startsWith('file://') ||
      (devUrl && url.startsWith(devUrl));
    if (!isOwnApp && /^https?:\/\//i.test(url)) {
      event.preventDefault();
      sendToRenderer('browser:openUrl', url);
    }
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
      setTimeout(() => app.exit(0), 150);
    });
    mainWindow.webContents.once('did-fail-load', (_e, code, desc) => {
      console.error(`ANDY_SMOKE_TEST_FAILED: ${code} ${desc}`);
      app.exit(1);
    });
  } else {
    try {
      const initialLabel = settings.assistantName?.trim() || 'Andy';
      mainWindow.setTitle(initialLabel);
      tray = new Tray(createTrayIcon());
      applyTrayBranding(initialLabel);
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
      globalShortcut.register('CommandOrControl+Shift+H', () => void toggleHudWindow());
      try {
        globalShortcut.register('Alt+Space', () => void toggleHudWindow());
      } catch {
        // Alt+Space is reserved on some Windows setups; Ctrl+Shift+H remains primary HUD hotkey
      }
      globalShortcut.register('CommandOrControl+Shift+M', () => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        mainWindow.show();
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
        sendToRenderer('voice:toggle', true);
      });
      globalShortcut.register('CommandOrControl+Shift+S', async () => {
        try {
          const att = await capturePrimaryScreen();
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.show();
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.focus();
            if (att) sendToRenderer('screen:captured', att);
          }
        } catch {
          // Ignore capture failure
        }
      });
      globalShortcut.register('CommandOrControl+Shift+A', async () => {
        try {
          const att = await capturePrimaryScreen();
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.show();
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.focus();
            if (att) sendToRenderer('screen:snipCaptured', att);
          }
        } catch {
          // Ignore capture failure
        }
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

  const readAttachmentFromFilePath = async (filePath: string): Promise<ChatAttachment | null> => {
    const cleanPath = String(filePath ?? '').trim();
    if (!cleanPath) return null;
    const stat = await fs.stat(cleanPath);
    if (!stat.isFile()) return null;
    const ext = path.extname(cleanPath).toLowerCase();
    const imageMimeMap: Record<string, string> = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.bmp': 'image/bmp',
    };
    if (imageMimeMap[ext]) {
      if (stat.size > 15 * 1024 * 1024) {
        return {
          name: path.basename(cleanPath),
          content: `[Image too large to attach (${(stat.size / (1024 * 1024)).toFixed(1)} MB > 15 MB limit): ${cleanPath}]`,
          kind: 'text' as const,
        };
      }
      const buf = await fs.readFile(cleanPath);
      const mimeType = imageMimeMap[ext];
      return {
        name: path.basename(cleanPath),
        content: '[Image attached]',
        kind: 'image' as const,
        mimeType,
        dataUrl: `data:${mimeType};base64,${buf.toString('base64')}`,
      };
    }
    if (ext === '.pdf' || ext === '.docx' || ext === '.pptx' || ext === '.xlsx' || ext === '.csv' || ext === '.tsv') {
      const extracted = await extractDocumentText(cleanPath);
      return {
        name: path.basename(cleanPath),
        content: extracted.text.slice(0, 32000) || '[Empty document]',
        kind: 'text' as const,
      };
    }
    if (isMediaExtension(ext)) {
      const s = await store.getSettings();
      const media = await readMediaFile(cleanPath, s, app.getPath('userData'));
      return {
        name: path.basename(cleanPath),
        content: media.text.slice(0, 32000) || '[Empty media]',
        kind: 'text' as const,
      };
    }
    if (stat.size > 5 * 1024 * 1024) {
      return {
        name: path.basename(cleanPath),
        content: `[File too large to attach as text (${(stat.size / (1024 * 1024)).toFixed(1)} MB) — ask Andy to inspect it via path: ${cleanPath}]`,
        kind: 'text' as const,
      };
    }
    const buf = await fs.readFile(cleanPath);
    if (buf.subarray(0, 4096).includes(0)) {
      return {
        name: path.basename(cleanPath),
        content: `[Binary file attached by path: ${cleanPath} (${stat.size} bytes) — use tools to inspect if needed]`,
        kind: 'text' as const,
      };
    }
    const content = buf.toString('utf8');
    return {
      name: path.basename(cleanPath),
      content: content.slice(0, 24000),
      kind: 'text' as const,
    };
  };

  ipcMain.handle('dialog:readFileAttachment', async (_e, filePath: string) => {
    try {
      return await readAttachmentFromFilePath(filePath);
    } catch {
      return null;
    }
  });

  ipcMain.handle('dialog:pickTextFile', async () => {
    if (!mainWindow) return null;
    const s = await store.getSettings();
    const label = s.assistantName?.trim() || 'Andy';
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      title: `Attach Image, Document, or File to ${label}`,
      filters: [
        {
          name: 'Supported Files',
          extensions: [
            'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp',
            'pdf', 'docx', 'pptx', 'xlsx', 'csv', 'tsv',
            'mp3', 'wav', 'm4a', 'ogg', 'flac', 'mp4', 'webm', 'mov', 'mkv', 'avi',
            'txt', 'md', 'json', 'log', 'ts', 'tsx', 'js', 'py',
          ],
        },
        { name: 'Documents & Spreadsheets', extensions: ['pdf', 'docx', 'pptx', 'xlsx', 'csv', 'tsv'] },
        { name: 'Audio & Video', extensions: ['mp3', 'wav', 'm4a', 'ogg', 'flac', 'mp4', 'webm', 'mov', 'mkv', 'avi'] },
        { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] },
        { name: 'Text & Code', extensions: ['txt', 'md', 'json', 'csv', 'tsv', 'log', 'ts', 'tsx', 'js', 'py'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return readAttachmentFromFilePath(res.filePaths[0]);
  });

  ipcMain.handle('dialog:pickFolder', async () => {
    if (!mainWindow) return null;
    const s = await store.getSettings();
    const label = s.assistantName?.trim() || 'Andy';
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory', 'createDirectory'],
      title: `Select Working Folder for ${label}`,
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle(
    'dialog:createSubfolder',
    async (_e, parentDir: string, folderName: string) => {
      try {
        const parentTrim = (parentDir ?? '').trim();
        if (!parentTrim) {
          return { ok: false, error: 'Parent folder is required.' };
        }
        const resolvedParent = path.resolve(parentTrim);
        const stat = await fs.stat(resolvedParent);
        if (!stat.isDirectory()) {
          return { ok: false, error: 'Selected parent path is not a folder.' };
        }
        const safeName = (folderName ?? '')
          .trim()
          .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
          .replace(/\s+/g, ' ')
          .replace(/^\.+|\.+$/g, '')
          .replace(/^[\s-]+|[\s-]+$/g, '')
          .slice(0, 64);
        if (!safeName) {
          return { ok: false, error: 'Invalid subfolder name.' };
        }
        const target = path.join(resolvedParent, safeName);
        await fs.mkdir(target, { recursive: true });
        return { ok: true, path: target };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
  );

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

  ipcMain.handle('dialog:exportJson', async (_e, title: string, jsonText: string) => {
    if (!mainWindow) return false;
    const safeName = title.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 40) || 'settings-backup';
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Export Settings Backup (JSON)',
      defaultPath: `${safeName}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePath) return false;
    await fs.writeFile(res.filePath, jsonText, 'utf8');
    return true;
  });

  ipcMain.handle('dialog:exportPdf', async (_e, title: string, htmlOrMarkdown: string) => {
    if (!mainWindow) return { ok: false, error: 'Window unavailable.' };
    const safeName = title.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 40) || 'andy-export';
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Export as PDF',
      defaultPath: `${safeName}.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (res.canceled || !res.filePath) return { ok: false };

    let hiddenWin: BrowserWindow | null = null;
    try {
      hiddenWin = new BrowserWindow({
        show: false,
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
        },
      });
      const html = markdownToPrintableHtml(title, htmlOrMarkdown);
      await hiddenWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      const pdfBuf = await hiddenWin.webContents.printToPDF({
        printBackground: true,
        margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 },
      });
      await fs.writeFile(res.filePath, pdfBuf);
      return { ok: true, filePath: res.filePath };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      if (hiddenWin && !hiddenWin.isDestroyed()) hiddenWin.close();
    }
  });

  ipcMain.handle('screen:capture', async () => capturePrimaryScreen());
  ipcMain.handle('screen:captureForSnip', async () => capturePrimaryScreen());

  ipcMain.handle('voice:getOfflineStatus', () => getOfflineWhisperStatus(app.getPath('userData')));
  ipcMain.handle('voice:installOffline', async (_e, modelQuality?: OfflineWhisperModel) => {
    const s = await store.getSettings();
    const chosen: OfflineWhisperModel =
      modelQuality === 'small-q5' || modelQuality === 'base'
        ? modelQuality
        : s.offlineWhisperModel ?? 'small-q5';
    return installOfflineWhisper(
      app.getPath('userData'),
      (status, percent) =>
        sendToRenderer('app:updateProgress', { percent: typeof percent === 'number' ? percent : 50, status }),
      chosen,
    );
  });
  ipcMain.handle(
    'voice:synthesize',
    async (
      _e,
      text: string,
      opts?: { voice?: string; language?: 'bn' | 'en' | 'auto'; provider?: 'auto' | 'openai' | 'edge' | 'browser' },
    ) => {
      const s = await store.getSettings();
      return synthesizeSpeech({ text, settings: s, voice: opts?.voice, provider: opts?.provider });
    },
  );

  ipcMain.handle('mcp:listTools', async (_e, server: McpServerConfig) => {
    try {
      const tools = await engine.getMcpManager().listServerTools(server);
      return {
        ok: true,
        tools: tools.map((t) => ({
          serverId: t.serverId,
          serverName: t.serverName,
          name: t.originalName,
          qualifiedName: t.qualifiedName,
          description: t.description,
        })),
      };
    } catch (err) {
      return {
        ok: false,
        tools: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  ipcMain.handle('git:getStatus', async () => {
    const s = await store.getSettings();
    return getGitWorkspaceStatus({
      workingDirectory: s.workingDirectory,
      repoSlug: s.githubRepo,
      hasPat: Boolean(s.githubPat?.trim()),
    });
  });

  ipcMain.handle(
    'git:syncRepo',
    async (_e, params: { repoSlug: string; pat?: string; commitMessage: string }) => {
      const s = await store.getSettings();
      const patToUse = (params.pat ?? '').trim() || (s.githubPat ?? '').trim();
      const slugToUse = (params.repoSlug ?? '').trim() || (s.githubRepo ?? '').trim();
      if (patToUse !== (s.githubPat ?? '') || slugToUse !== (s.githubRepo ?? '')) {
        await store.saveSettings({
          ...s,
          githubRepo: slugToUse,
          githubPat: patToUse,
        });
      }
      return syncWorkspaceToGitHub({
        workingDirectory: s.workingDirectory,
        repoSlug: slugToUse,
        pat: patToUse,
        commitMessage: params.commitMessage,
      });
    },
  );
  ipcMain.handle('git:sandboxStatus', async () => {
    const s = await store.getSettings();
    return getGitSandboxStatus(s.workingDirectory);
  });
  ipcMain.handle('git:sandboxStart', async (_e, label?: string) => {
    const s = await store.getSettings();
    return startGitSandbox(s.workingDirectory, label);
  });
  ipcMain.handle('git:sandboxMerge', async () => {
    const s = await store.getSettings();
    return mergeGitSandbox(s.workingDirectory);
  });
  ipcMain.handle('git:sandboxDiscard', async () => {
    const s = await store.getSettings();
    return discardGitSandbox(s.workingDirectory);
  });

  ipcMain.handle('clipboard:readText', () => clipboard.readText());
  ipcMain.handle('clipboard:writeText', (_e, text: string) => {
    clipboard.writeText(text ?? '');
  });

  ipcMain.handle('settings:get', () => store.getSettings());
  ipcMain.handle('settings:save', async (_e, s: AnddySettings) => {
    try {
      app.setLoginItemSettings({
        openAtLogin: Boolean(s.launchOnStartup),
        args: ['--tray'],
      });
    } catch {
      // Ignore if OS policy blocks login item updates
    }
    const saved = await store.saveSettings(s);
    const label = saved.assistantName?.trim() || 'Andy';
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setTitle(label);
      mainWindow.setAlwaysOnTop(Boolean(saved.alwaysOnTop));
    }
    applyTrayBranding(label);
    void watcherService?.refreshWatchers();
    autoUpdater?.syncPrefs({ autoInstallOnQuit: saved.autoInstallOnQuit ?? true });
    return saved;
  });
  ipcMain.handle('llm:testConnection', (_e, profile: ModelProfile) => testConnection(profile));
  ipcMain.handle('llm:listModels', (_e, profile: ModelProfile) => listModels(profile));
  ipcMain.handle('llm:syncModelPool', async (_e, profile: ModelProfile) => {
    const s = await store.getSettings();
    const res = await syncModelPoolFromProfile(profile, s.modelPool ?? []);
    if (!res.ok) return res;
    const sameBase = profile.baseUrl.trim().toLowerCase().replace(/\/+$/, '');
    const others = (s.modelPool ?? []).filter(
      (e) => e.baseUrl.trim().toLowerCase().replace(/\/+$/, '') !== sameBase,
    );
    const merged = [...others, ...res.entries];
    const cleanKey = (profile.apiKey || '').trim();
    const updatedProfiles = cleanKey
      ? s.profiles.map((p) =>
          p.id === profile.id
            ? {
                ...p,
                apiKey: cleanKey,
                baseUrl: profile.baseUrl,
                protocol: profile.protocol,
              }
            : p,
        )
      : s.profiles;
    await store.saveSettings({
      ...s,
      profiles: updatedProfiles,
      modelPool: merged,
      modelPoolSyncedAt: Date.now(),
    });
    return { ok: true, entries: merged, counts: countPoolByRole(merged) };
  });
  ipcMain.handle('llm:syncAllModelPools', async () => {
    const s = await store.getSettings();
    const res = await syncAllConfiguredModelPools(s.profiles, s.modelPool ?? []);
    if (res.ok && res.entries.length > 0) {
      await store.saveSettings({
        ...s,
        modelPool: res.entries,
        modelPoolSyncedAt: Date.now(),
      });
      return {
        ok: true,
        entries: res.entries,
        counts: res.counts,
        syncedProviders: res.syncedProviders,
        errors: res.errors,
      };
    }
    return {
      ok: false,
      entries: s.modelPool ?? [],
      counts: countPoolByRole(s.modelPool ?? []),
      syncedProviders: 0,
      error: res.errors.join('; ') || 'No configured API keys found.',
      errors: res.errors,
    };
  });
  ipcMain.handle('llm:testModelPool', async (_e, limit?: number, onlyUnknown?: boolean, providerOrigin?: string) => {
    const s = await store.getSettings();
    const entries = s.modelPool ?? [];
    if (entries.length === 0) {
      return { ok: false, entries: [], liveCount: 0, checkedCount: 0, error: 'Model pool is empty. Click Sync Pool first.' };
    }
    const res = await probeModelPoolHealth({
      entries,
      allProfiles: s.profiles,
      limit,
      onlyUnknown,
      providerOrigin,
    });
    await store.saveSettings({ ...s, modelPool: res.entries });
    return { ok: true, ...res };
  });
  ipcMain.handle('llm:discoverLocal', () => discoverLocalModels());
  ipcMain.handle(
    'llm:transcribeAudio',
    async (_e, params: { audioBase64: string; mimeType: string; language: VoiceLanguage }) => {
      try {
        const s = await store.getSettings();
        const activeProfile = s.profiles.find((p) => p.id === s.activeProfileId) ?? s.profiles[0];
        return await transcribeAudioWithApi({
          audioBase64: params.audioBase64,
          mimeType: params.mimeType,
          language: params.language,
          activeProfile,
          allProfiles: s.profiles,
          userDataDir: app.getPath('userData'),
        });
      } catch (err) {
        return {
          ok: false,
          text: '',
          needsOfflineInstall: true,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
  );

  ipcMain.handle('chats:list', () => store.listChats());
  ipcMain.handle('chats:get', (_e, id: string) => store.getChat(id));
  ipcMain.handle(
    'chats:create',
    (_e, personaId?: string, modelProfileId?: string, title?: string, projectFolder?: string) =>
      store.createChat(personaId, modelProfileId, title, projectFolder),
  );
  ipcMain.handle('chats:save', (_e, chat: ChatSession) => store.saveChat(chat));
  ipcMain.handle('chats:rename', (_e, id: string, title: string) => store.renameChat(id, title));
  ipcMain.handle('chats:togglePin', (_e, id: string) => store.toggleChatPin(id));
  ipcMain.handle('chats:toggleArchive', (_e, id: string) => store.toggleChatArchive(id));
  ipcMain.handle('chats:delete', (_e, id: string) => store.deleteChat(id));
  ipcMain.handle('trash:list', () => store.listTrash());
  ipcMain.handle('trash:restore', (_e, trashId: string) => store.restoreTrashItem(trashId));
  ipcMain.handle('trash:deletePermanent', (_e, trashId: string) => store.deleteTrashItemPermanent(trashId));
  ipcMain.handle('trash:empty', () => store.emptyTrash());
  ipcMain.handle('chats:fork', (_e, chatId: string, upToMessageId: string) =>
    store.forkChat(chatId, upToMessageId),
  );
  ipcMain.handle('chats:search', (_e, query: string, limit?: number) =>
    store.searchPastChats(query, undefined, limit ?? 12),
  );
  ipcMain.handle('chats:backup', async (_e, chatId: string) => {
    const chat = await store.getChat(chatId);
    if (!chat) return { ok: false, error: 'Chat not found.' };
    const safeTitle = (chat.title || 'chat').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 50) || 'chat';
    const saveRes = await dialog.showSaveDialog(mainWindow!, {
      title: 'Backup Chat (.andy-backup.zip)',
      defaultPath: `${safeTitle}.andy-backup.zip`,
      filters: [{ name: 'Andy Chat Backup', extensions: ['zip'] }],
    });
    if (saveRes.canceled || !saveRes.filePath) {
      return { ok: false, canceled: true };
    }
    const outputPath = saveRes.filePath.toLowerCase().endsWith('.zip')
      ? saveRes.filePath
      : `${saveRes.filePath}.andy-backup.zip`;
    const s = await store.getSettings();
    return exportChatBackup({
      chat,
      workingDirectory: s.workingDirectory,
      outputPath,
      appVersion: app.getVersion(),
    });
  });
  ipcMain.handle('chats:restore', async () => {
    const openRes = await dialog.showOpenDialog(mainWindow!, {
      title: 'Select Andy Chat Backup (.andy-backup.zip)',
      properties: ['openFile'],
      filters: [{ name: 'Andy Chat Backup', extensions: ['zip'] }],
    });
    if (openRes.canceled || openRes.filePaths.length === 0) {
      return { ok: false, canceled: true };
    }
    const zipPath = openRes.filePaths[0];
    const s = await store.getSettings();
    const folderRes = await dialog.showOpenDialog(mainWindow!, {
      title: 'Choose Folder to Restore Backup Files Into',
      defaultPath: s.workingDirectory,
      properties: ['openDirectory', 'createDirectory'],
    });
    const targetDir =
      !folderRes.canceled && folderRes.filePaths.length > 0
        ? folderRes.filePaths[0]
        : s.workingDirectory;
    return restoreChatBackup({
      zipPath,
      targetDir,
      store,
    });
  });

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
    async (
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
        locked?: boolean;
        fromCatalog?: boolean;
      },
    ) => {
      const saved = await store.saveSkill(skill);
      const s = await store.getSettings().catch(() => null);
      if (s?.autoBackupSkillsToGitHub && s.githubPat?.trim()) {
        void backupSkillsToGitHub({ store }).catch(() => {});
      }
      return saved;
    },
  );
  ipcMain.handle('skills:toggle', (_e, id: string) => store.toggleSkill(id));
  ipcMain.handle('skills:delete', (_e, id: string, force?: boolean) => store.deleteSkill(id, Boolean(force)));
  ipcMain.handle('skills:syncCatalog', (_e, params?: { repoSlug?: string; force?: boolean }) =>
    syncRemoteSkillCatalog({ store, repoSlug: params?.repoSlug, force: params?.force }),
  );
  ipcMain.handle('skills:searchCatalog', async (_e, query: string, limit = 12) => {
    const catalog = await syncRemoteSkillCatalog({ store, force: false });
    const installed = await store.listSkills();
    const installedSlugs = new Set(installed.map((s) => s.slug.toLowerCase()));
    return searchSkillCatalogEntries(query, catalog.entries, installedSlugs, limit);
  });
  ipcMain.handle('skills:installFromCatalog', (_e, slugOrPath: string) =>
    installSkillFromCatalog({ store, slugOrPath }),
  );
  ipcMain.handle(
    'skills:browseBuiltIn',
    (_e, params?: { query?: string; category?: string; offset?: number; limit?: number }) =>
      listBuiltInSkillsPage(params ?? {}),
  );
  ipcMain.handle('skills:readBuiltIn', async (_e, slug: string) => {
    const skill = await getBuiltInSkillBySlug(slug);
    if (!skill) return { ok: false, error: `Built-in skill not found: ${slug}` };
    return { ok: true, skill };
  });
  ipcMain.handle('skills:importFromGitHub', async (_e, repoOrUrl: string, specificPath?: string) => {
    const s = await store.getSettings();
    const res = await importSkillsFromGitHub(repoOrUrl, store, specificPath, s.githubPat);
    if (res.imported > 0 && s.autoBackupSkillsToGitHub && s.githubPat?.trim()) {
      const bk = await backupSkillsToGitHub({ store }).catch((err) => ({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      }));
      return { ...res, message: `${res.message} • Backup: ${bk.message}` };
    }
    return res;
  });
  ipcMain.handle('skills:backupToGitHub', () => backupSkillsToGitHub({ store }));
  ipcMain.handle('skills:restoreFromGitHub', () => restoreSkillsFromGitHub({ store }));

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
  ipcMain.handle(
    'automations:add',
    (
      _e,
      input: {
        name: string;
        prompt: string;
        intervalMinutes: number;
        scheduleKind?: 'interval' | 'cron' | 'once';
        cronExpression?: string;
        runAt?: number;
      },
    ) => schedulerService.addAutomation(input),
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

  ipcMain.handle('workspace:searchFiles', async (_e, query: string) => {
    const s = await store.getSettings();
    return searchProjectText(s.workingDirectory, query);
  });
  ipcMain.handle('workspace:readProjectRules', () => store.readProjectRules());
  ipcMain.handle('workspace:saveProjectRules', (_e, content: string) => store.saveProjectRules(content));

  ipcMain.handle('checkpoints:list', () => store.listCheckpoints());
  ipcMain.handle('checkpoints:create', (_e, label?: string) => store.createCheckpoint(label));
  ipcMain.handle('checkpoints:restore', (_e, id: string) => store.restoreCheckpoint(id));
  ipcMain.handle('checkpoints:delete', (_e, id: string) => store.deleteCheckpoint(id));

  const formatCompanionStatus = async () => {
    const info = companionServer.getInfo();
    const qrDataUrl = info.running ? await QRCode.toDataURL(info.pairingPayload).catch(() => undefined) : undefined;
    return { ...info, qrDataUrl };
  };
  ipcMain.handle('companion:getStatus', () => formatCompanionStatus());
  ipcMain.handle('companion:start', async () => {
    await companionServer.start(47910);
    const s = await store.getSettings();
    await store.saveSettings({ ...s, companionEnabled: true });
    return formatCompanionStatus();
  });
  ipcMain.handle('companion:stop', async () => {
    companionServer.stop();
    const s = await store.getSettings();
    await store.saveSettings({ ...s, companionEnabled: false });
    return formatCompanionStatus();
  });

  ipcMain.handle('telegram:getStatus', () => telegramBot.getStatus());
  ipcMain.handle('telegram:start', async (_e, token?: string, chatId?: string) => {
    const s = await store.getSettings();
    const nextToken = (token ?? s.telegramBotToken ?? '').trim();
    const nextChatId = (chatId ?? s.telegramChatId ?? '').trim();
    const status = await telegramBot.start(nextToken, nextChatId);
    await store.saveSettings({
      ...s,
      telegramBotToken: nextToken,
      telegramChatId: nextChatId,
      telegramEnabled: status.running,
    });
    return status;
  });
  ipcMain.handle('telegram:stop', async () => {
    telegramBot.stop();
    const s = await store.getSettings();
    await store.saveSettings({ ...s, telegramEnabled: false });
    return telegramBot.getStatus();
  });
  ipcMain.handle('telegram:testSend', async (_e, message?: string) => {
    const s = await store.getSettings();
    const label = s.assistantName?.trim() || 'Andy';
    return telegramBot.sendMessage(message || `Test notification from ${label} Desktop.`);
  });

  ipcMain.handle('doctor:check', () => checkSystemDoctor(store, app.getPath('userData')));
  ipcMain.handle('doctor:install', (_e, id: Parameters<typeof installDoctorTool>[0]) =>
    installDoctorTool(id, store, app.getPath('userData'), (status, percent) =>
      sendToRenderer('app:updateProgress', { percent: typeof percent === 'number' ? percent : 50, status }),
    ),
  );

  ipcMain.handle('workflows:list', () => store.listWorkflows());
  ipcMain.handle('workflows:save', async (_e, chain: Omit<WorkflowChain, 'id' | 'createdAt'> & { id?: string }) => {
    const list = await store.upsertWorkflow(chain);
    await workflowService.startAll();
    void watcherService?.refreshWatchers();
    sendToRenderer('assistant:event', { type: 'workflows_updated', workflows: list });
    return list;
  });
  ipcMain.handle('workflows:toggle', async (_e, id: string) => {
    const list = await store.toggleWorkflow(id);
    await workflowService.startAll();
    void watcherService?.refreshWatchers();
    sendToRenderer('assistant:event', { type: 'workflows_updated', workflows: list });
    return list;
  });
  ipcMain.handle('workflows:runNow', (_e, id: string) => workflowService.runChain(id, 'Manual run'));
  ipcMain.handle('workflows:delete', async (_e, id: string) => {
    const list = await store.deleteWorkflow(id);
    await workflowService.startAll();
    void watcherService?.refreshWatchers();
    sendToRenderer('assistant:event', { type: 'workflows_updated', workflows: list });
    return list;
  });

  ipcMain.handle('clipper:clipUrl', async (_e, url: string, summarize?: boolean) => {
    const s = await store.getSettings();
    const activeProfile = s.profiles.find((p) => p.id === s.activeProfileId) ?? s.profiles[0];
    return clipWebOrYouTubeUrl(url, { summarize, profile: activeProfile });
  });

  ipcMain.handle('templates:list', () => store.listPromptTemplates());
  ipcMain.handle(
    'templates:save',
    (_e, template: { id?: string; title: string; prompt: string; category?: string }) =>
      store.savePromptTemplate(template),
  );
  ipcMain.handle('templates:delete', (_e, id: string) => store.deletePromptTemplate(id));

  ipcMain.handle('hud:toggle', () => toggleHudWindow());
  ipcMain.handle('hud:hide', () => hudWindow?.hide());
  ipcMain.handle('hud:openMain', () => {
    hudWindow?.hide();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  ipcMain.handle('recorder:recordSession', (_e, url: string) => recordInteractiveBrowserSession(url));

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
    const idleTimeoutMs = Math.max(30, Math.min(1800, s.commandTimeoutSec ?? 180)) * 1000;
    try {
      const res = await runPowerShellCommand(
        command,
        terminalCwd,
        activeCtrl.signal,
        (chunk) => sendToRenderer('terminal:output', chunk),
        idleTimeoutMs,
        10000,
        {
          adoptToBackground: (proc, initialOutput, startedAt) =>
            bgTaskManager.adopt({
              proc,
              command,
              cwd: terminalCwd,
              initialOutput,
              startedAt,
            }),
        },
      );
      return { ...res, cwd: terminalCwd };
    } finally {
      if (terminalController === activeCtrl) terminalController = null;
    }
  });

  ipcMain.handle('workspace:startShell', async () => {
    const s = await store.getSettings();
    return interactiveShell.start(terminalCwd || s.workingDirectory);
  });
  ipcMain.handle('workspace:writeShellInput', (_e, data: string) => interactiveShell.write(data));
  ipcMain.handle('workspace:interruptShell', () => interactiveShell.interrupt());

  ipcMain.handle('bgTasks:list', () => bgTaskManager.list());
  ipcMain.handle('bgTasks:start', async (_e, command: string, label?: string) => {
    const s = await store.getSettings();
    return bgTaskManager.start(command, terminalCwd || s.workingDirectory, label);
  });
  ipcMain.handle('bgTasks:getOutput', (_e, taskId: string) => bgTaskManager.getOutput(taskId));
  ipcMain.handle('bgTasks:sendInput', (_e, taskId: string, input: string) =>
    bgTaskManager.sendInput(taskId, input),
  );
  ipcMain.handle('bgTasks:kill', (_e, taskId: string) => bgTaskManager.kill(taskId));
  ipcMain.handle('bgTasks:clearFinished', () => bgTaskManager.clearFinished());

  ipcMain.handle('swarm:getState', () => swarmManager.getState());
  ipcMain.handle('swarm:postMessage', (_e, sender: string, text: string) =>
    swarmManager.postMessage(sender, text),
  );
  ipcMain.handle('swarm:mergeWorker', async (_e, workerId: string) => {
    const s = await store.getSettings();
    return swarmManager.mergeWorker(workerId, s.workingDirectory);
  });
  ipcMain.handle('swarm:discardWorker', async (_e, workerId: string) => {
    const s = await store.getSettings();
    return swarmManager.discardWorker(workerId, s.workingDirectory);
  });
  ipcMain.handle('swarm:clear', () => swarmManager.clear());

  ipcMain.handle('rag:getStats', () => engine.getRagKb().getStats(store));
  ipcMain.handle('rag:rebuild', () => engine.getRagKb().rebuild(store));
  ipcMain.handle('rag:query', (_e, q: string) => engine.getRagKb().query(store, q));

  ipcMain.handle('triggers:list', () => store.listTriggers());
  ipcMain.handle(
    'triggers:add',
    async (_e, input: { name: string; kind: EventTriggerKind; pattern?: string; prompt: string }) => {
      const list = await store.addTrigger(input);
      void watcherService.refreshWatchers();
      return list;
    },
  );
  ipcMain.handle('triggers:toggle', async (_e, id: string) => {
    const list = await store.toggleTrigger(id);
    void watcherService.refreshWatchers();
    return list;
  });
  ipcMain.handle('triggers:delete', async (_e, id: string) => {
    const list = await store.deleteTrigger(id);
    void watcherService.refreshWatchers();
    return list;
  });

  ipcMain.handle('telemetry:getSummary', () => store.getTelemetrySummary());
  ipcMain.handle('telemetry:clear', () => store.clearTelemetry());

  ipcMain.handle('app:getContextMenuEnabled', () => getWindowsContextMenuStatus());
  ipcMain.handle('app:setContextMenuEnabled', async (_e, enabled: boolean) => {
    const s = await store.getSettings();
    const res = await setWindowsContextMenuEnabled(enabled, s.assistantName?.trim() || 'Andy');
    await store.saveSettings({ ...s, contextMenuRegistered: res.enabled });
    return res;
  });

  ipcMain.handle('app:getVersion', () => app.getVersion());
  ipcMain.handle('app:openExternal', (_e, url: string) => shell.openExternal(url));
  ipcMain.handle('app:getUpdateStatus', () => autoUpdater.getStatus());
  ipcMain.handle('app:checkForUpdate', () => autoUpdater.checkForUpdate({ autoDownload: false }));
  ipcMain.handle('app:downloadAndInstallUpdate', async (_e, downloadUrl: string, expectedSha256?: string) => {
    const dl = await autoUpdater.downloadUpdate(downloadUrl, expectedSha256);
    if (!dl.ok) return { ok: false, error: dl.error };
    return autoUpdater.installDownloadedAndRestart();
  });
  ipcMain.handle('app:installDownloadedUpdate', () => autoUpdater.installDownloadedAndRestart());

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
  ipcMain.handle('assistant:resume', (_e, chatId: string) => {
    void engine.resume(chatId);
  });
  ipcMain.handle('assistant:revertFileChange', (_e, chatId: string, changeId: string) =>
    engine.revertFileChange(chatId, changeId),
  );
  ipcMain.handle('assistant:undoTurn', (_e, chatId: string, userMessageId?: string) =>
    engine.undoTurn(chatId, userMessageId),
  );
  ipcMain.handle('assistant:compactChat', (_e, chatId: string) => engine.compactChat(chatId));
  ipcMain.handle('assistant:continueInNewChat', (_e, chatId: string) => engine.continueInNewChat(chatId));
}

const isSmokeEnv = process.env.ANDY_SMOKE_TEST === '1' || process.env.ANDDY_SMOKE_TEST === '1';
if (!isSmokeEnv && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (!mainWindow.isVisible()) mainWindow.show();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    void extractContextArgFromArgv(argv).then((ctx) => {
      if (ctx) sendToRenderer('app:contextOpen', ctx);
    });
  });
}

app.on('before-quit', () => {
  isQuitting = true;
  autoUpdater?.installOnQuitIfReady();
});

void app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'media' || permission === 'clipboard-read');
  });
  app.on('web-contents-created', (_event, contents) => {
    if (contents.getType() === 'webview') {
      browserController?.attachSidebarWebContents(contents);
      contents.setWindowOpenHandler(({ url }) => {
        if (/^https?:\/\//i.test(url)) {
          void contents.loadURL(url).catch(() => {});
        }
        return { action: 'deny' };
      });
    }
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
  await store.ensureUpgradeSafetySnapshot(app.getVersion()).catch(() => {});
  // Warm the remote GitHub skill catalog cache in the background so chat auto-discovery works immediately
  void store
    .getSettings()
    .then((s) => {
      if (s.autoInstallCatalogSkills ?? true) {
        return syncRemoteSkillCatalog({ store, force: false });
      }
      return undefined;
    })
    .catch(() => {});
  // Background standby model-pool auto-sync (keeps all configured API-key providers connected & ready)
  void store
    .getSettings()
    .then(async (s) => {
      const norm = (u: string) => (u || '').trim().toLowerCase().replace(/\/+$/, '');
      const poolBases = new Set((s.modelPool ?? []).map((e) => norm(e.baseUrl)));
      const missingProvider = s.profiles.some(
        (p) =>
          Boolean(p.apiKey?.trim()) &&
          p.capability !== 'image' &&
          p.capability !== 'video' &&
          !norm(p.baseUrl).includes('/v1/genai') &&
          !poolBases.has(norm(p.baseUrl)),
      );
      const poolStale =
        (s.modelPool?.length ?? 0) === 0 ||
        !s.modelPoolSyncedAt ||
        Date.now() - s.modelPoolSyncedAt > 12 * 60 * 60 * 1000 ||
        missingProvider;
      if (!poolStale) return;
      const synced = await syncAllConfiguredModelPools(s.profiles, s.modelPool ?? []);
      if (synced.ok && synced.entries.length > 0) {
        const latest = await store.getSettings();
        await store.saveSettings({
          ...latest,
          modelPool: synced.entries,
          modelPoolSyncedAt: Date.now(),
        });
      }
    })
    .catch(() => {});
  browserController = new WebBrowserController(userDataDir, {
    onEnsureSidebarOpen: (url) => sendToRenderer('browser:openUrl', url || 'https://duckduckgo.com'),
  });
  bgTaskManager = new BackgroundTaskManager(
    (tasks) => {
      sendToRenderer('bgTasks:updated', tasks);
    },
    (task) => {
      try {
        if (Notification.isSupported()) {
          const statusWord = task.status === 'completed' ? 'completed' : `failed (exit ${task.exitCode ?? -1})`;
          new Notification({
            title: `Andy — Background task ${statusWord}`,
            body: task.label || task.command.slice(0, 80),
          }).show();
        }
      } catch {
        // Ignore if OS blocks toast notification
      }
    },
  );
  swarmManager = new SwarmManager((state) => {
    sendToRenderer('swarm:updated', state);
  });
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
    (mon) => {
      void watcherService?.onMonitorDown(mon);
      void workflowService?.onMonitorDown(mon.name, mon.url);
    },
  );
  engine = new AssistantEngine({
    store,
    emit: (event) => sendToRenderer('assistant:event', event),
    browserController,
    bgTaskManager,
    swarmManager,
    monitorService,
    userDataDir: app.getPath('userData'),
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
  interactiveShell = new InteractiveShellManager((chunk) => sendToRenderer('terminal:shellData', chunk));
  watcherService = new EventWatcherService({
    store,
    emit: (event) => sendToRenderer('assistant:event', event),
    runPrompt: (rule, context) =>
      engine.runAutomatedPrompt(
        `[Trigger: ${rule.name} (${rule.kind})]\nContext:\n${context}\n\nInstruction:\n${rule.prompt}`,
      ),
    readClipboard: () => clipboard.readText(),
    onFileChange: (relPath) => {
      void workflowService?.onFileChange(relPath);
    },
  });
  const companionTokenFile = path.join(userDataDir, 'andy', 'companion-token');
  let persistedCompanionToken = '';
  try {
    persistedCompanionToken = (await fs.readFile(companionTokenFile, 'utf8')).trim();
  } catch {
    persistedCompanionToken = '';
  }
  if (!persistedCompanionToken) {
    persistedCompanionToken = crypto.randomBytes(12).toString('hex');
    await fs.mkdir(path.dirname(companionTokenFile), { recursive: true }).catch(() => {});
    await fs.writeFile(companionTokenFile, persistedCompanionToken, 'utf8').catch(() => {});
  }
  companionServer = new CompanionBridgeServer({
    store,
    engine,
    token: persistedCompanionToken,
    onRunCommand: async (command) => {
      const s = await store.getSettings();
      if (!terminalCwd) terminalCwd = s.workingDirectory;
      const ctrl = new AbortController();
      const res = await runPowerShellCommand(
        command,
        terminalCwd,
        ctrl.signal,
        (chunk) => sendToRenderer('terminal:output', chunk),
        120000,
        10000,
      );
      return { ...res, cwd: terminalCwd };
    },
  });
  telegramBot = new TelegramBotService({
    store,
    runPrompt: (prompt) => engine.runAutomatedPrompt(prompt),
    getStatusSummary: async () => {
      const [s, tasks] = await Promise.all([store.getSettings(), store.listTasks()]);
      const openTasks = tasks.filter((t) => !t.completed).length;
      const activeProf = s.profiles.find((p) => p.id === s.activeProfileId);
      return [
        `${s.assistantName || 'Andy'} v${app.getVersion()}`,
        `Project: ${s.workingDirectory}`,
        `Model: ${activeProf?.name || 'N/A'} (${activeProf?.model || 'N/A'})`,
        `Open tasks: ${openTasks}`,
        `Mode: ${s.agentMode}`,
      ].join('\n');
    },
    captureScreenshot: async () => {
      const shot = await capturePrimaryScreen();
      if (!shot?.dataUrl) return null;
      return { mimeType: shot.mimeType || 'image/png', dataUrl: shot.dataUrl };
    },
    resolveApproval: (approvalId, decision) => engine.resolveApproval(approvalId, decision),
  });
  workflowService = new WorkflowChainService({
    store,
    emit: (event) => sendToRenderer('assistant:event', event),
    runPrompt: (prompt) => engine.runAutomatedPrompt(prompt),
    notifyDesktop: (title, body) => {
      try {
        if (Notification.isSupported()) new Notification({ title, body }).show();
      } catch {
        // Ignore if OS blocks notification
      }
    },
    notifyTelegram: async (message) => {
      if (telegramBot?.getStatus().running) {
        await telegramBot.sendMessage(message).catch(() => {});
      }
    },
  });
  autoUpdater = new AutoUpdaterService({
    currentVersion: app.getVersion(),
    appExePath: process.execPath,
    isPackaged: app.isPackaged,
    getPrefs: async () => {
      const s = await store.getSettings();
      return {
        autoUpdateEnabled: s.autoUpdateEnabled ?? true,
        autoInstallOnQuit: s.autoInstallOnQuit ?? true,
        assistantName: s.assistantName?.trim() || 'Andy',
        githubPat: s.githubPat?.trim() || undefined,
      };
    },
    onStatus: (status) => sendToRenderer('app:updateStatus', status),
    onProgress: (progress) => sendToRenderer('app:updateProgress', progress),
    onNotify: (title, body) => {
      try {
        if (Notification.isSupported()) new Notification({ title, body }).show();
      } catch {
        // Ignore if OS blocks notification
      }
    },
    onLaunchInstaller: (installerPath) => shell.openPath(installerPath),
    onQuitForUpdate: () => {
      isQuitting = true;
      app.quit();
    },
  });
  pendingContextArg = await extractContextArgFromArgv(process.argv);
  registerIpc();
  await createWindow();
  if (pendingContextArg && mainWindow && !mainWindow.isDestroyed()) {
    const payload = pendingContextArg;
    mainWindow.webContents.once('did-finish-load', () => sendToRenderer('app:contextOpen', payload));
  }
  if (process.env.ANDY_SMOKE_TEST !== '1' && process.env.ANDDY_SMOKE_TEST !== '1') {
    void monitorService.startAll();
    void schedulerService.startAll();
    void workflowService.startAll();
    void watcherService.refreshWatchers();
    autoUpdater.startScheduler();
    void store.getSettings().then((s) => {
      if (s.companionEnabled) void companionServer.start(47910).catch(() => {});
      if (s.telegramEnabled && s.telegramBotToken?.trim()) {
        void telegramBot.start(s.telegramBotToken, s.telegramChatId).catch(() => {});
      }
    });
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
  workflowService?.stopAll();
  autoUpdater?.stopScheduler();
  watcherService?.stopAll();
  interactiveShell?.dispose();
  bgTaskManager?.dispose();
  companionServer?.stop();
  telegramBot?.stop();
  browserController?.dispose();
  if (hudWindow && !hudWindow.isDestroyed()) hudWindow.destroy();
  tray?.destroy();
});

app.on('window-all-closed', () => {
  if (isQuitting || process.env.ANDY_SMOKE_TEST === '1' || process.env.ANDDY_SMOKE_TEST === '1') {
    app.quit();
  }
});
