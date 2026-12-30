import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  AgentMode,
  AnddyApi,
  AnddySettings,
  ApprovalDecision,
  ChatAttachment,
  ChatSession,
  ChatStreamEvent,
  EventTriggerKind,
  McpServerConfig,
  MemoryCategory,
  ModelProfile,
  OfflineWhisperModel,
} from '../shared/types';

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: Electron.IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api: AnddyApi = {
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    maximize: () => ipcRenderer.invoke('window:maximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
    setAlwaysOnTop: (flag) => ipcRenderer.invoke('window:setAlwaysOnTop', flag),
    onMaximizedChange: (cb) => subscribe<boolean>('window:maximized', cb),
  },
  dialog: {
    pickTextFile: () => ipcRenderer.invoke('dialog:pickTextFile'),
    readFileAttachment: (filePath: string) => ipcRenderer.invoke('dialog:readFileAttachment', filePath),
    getPathForFile: (file: File) => {
      try {
        return webUtils.getPathForFile(file);
      } catch {
        return '';
      }
    },
    pickFolder: () => ipcRenderer.invoke('dialog:pickFolder'),
    createSubfolder: (parentDir: string, folderName: string) =>
      ipcRenderer.invoke('dialog:createSubfolder', parentDir, folderName),
    exportMarkdown: (title, markdown) => ipcRenderer.invoke('dialog:exportMarkdown', title, markdown),
    exportJson: (title, jsonText) => ipcRenderer.invoke('dialog:exportJson', title, jsonText),
    exportPdf: (title, htmlOrMarkdown) => ipcRenderer.invoke('dialog:exportPdf', title, htmlOrMarkdown),
  },
  screen: {
    capture: () => ipcRenderer.invoke('screen:capture'),
    captureForSnip: () => ipcRenderer.invoke('screen:captureForSnip'),
    onCaptured: (cb) => subscribe<ChatAttachment>('screen:captured', cb),
    onSnipCaptured: (cb) => subscribe<ChatAttachment>('screen:snipCaptured', cb),
  },
  voice: {
    getOfflineStatus: () => ipcRenderer.invoke('voice:getOfflineStatus'),
    installOffline: (modelQuality?: OfflineWhisperModel) => ipcRenderer.invoke('voice:installOffline', modelQuality),
    synthesize: (
      text: string,
      opts?: { voice?: string; language?: 'bn' | 'en' | 'auto'; provider?: 'auto' | 'openai' | 'edge' | 'browser' },
    ) => ipcRenderer.invoke('voice:synthesize', text, opts),
  },
  mcp: {
    listTools: (server: McpServerConfig) => ipcRenderer.invoke('mcp:listTools', server),
  },
  git: {
    getStatus: () => ipcRenderer.invoke('git:getStatus'),
    syncRepo: (params) => ipcRenderer.invoke('git:syncRepo', params),
    sandboxStatus: () => ipcRenderer.invoke('git:sandboxStatus'),
    sandboxStart: (label?: string) => ipcRenderer.invoke('git:sandboxStart', label),
    sandboxMerge: () => ipcRenderer.invoke('git:sandboxMerge'),
    sandboxDiscard: () => ipcRenderer.invoke('git:sandboxDiscard'),
  },
  clipboard: {
    readText: () => ipcRenderer.invoke('clipboard:readText'),
    writeText: (text: string) => ipcRenderer.invoke('clipboard:writeText', text),
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    save: (settings: AnddySettings) => ipcRenderer.invoke('settings:save', settings),
  },
  llm: {
    testConnection: (profile: ModelProfile) => ipcRenderer.invoke('llm:testConnection', profile),
    listModels: (profile: ModelProfile) => ipcRenderer.invoke('llm:listModels', profile),
    syncModelPool: (profile: ModelProfile) => ipcRenderer.invoke('llm:syncModelPool', profile),
    syncAllModelPools: () => ipcRenderer.invoke('llm:syncAllModelPools'),
    testModelPool: (limit?: number, onlyUnknown?: boolean, providerOrigin?: string) =>
      ipcRenderer.invoke('llm:testModelPool', limit, onlyUnknown, providerOrigin),
    discoverLocal: () => ipcRenderer.invoke('llm:discoverLocal'),
    transcribeAudio: (params) => ipcRenderer.invoke('llm:transcribeAudio', params),
  },
  chats: {
    list: () => ipcRenderer.invoke('chats:list'),
    get: (id: string) => ipcRenderer.invoke('chats:get', id),
    create: (personaId?: string, modelProfileId?: string, title?: string, projectFolder?: string) =>
      ipcRenderer.invoke('chats:create', personaId, modelProfileId, title, projectFolder),
    save: (chat: ChatSession) => ipcRenderer.invoke('chats:save', chat),
    rename: (id: string, title: string) => ipcRenderer.invoke('chats:rename', id, title),
    togglePin: (id: string) => ipcRenderer.invoke('chats:togglePin', id),
    toggleArchive: (id: string) => ipcRenderer.invoke('chats:toggleArchive', id),
    delete: (id: string) => ipcRenderer.invoke('chats:delete', id),
    fork: (chatId: string, upToMessageId: string) => ipcRenderer.invoke('chats:fork', chatId, upToMessageId),
    search: (query: string, limit?: number) => ipcRenderer.invoke('chats:search', query, limit),
    backup: (chatId: string) => ipcRenderer.invoke('chats:backup', chatId),
    restore: () => ipcRenderer.invoke('chats:restore'),
  },
  trash: {
    list: () => ipcRenderer.invoke('trash:list'),
    restore: (trashId: string) => ipcRenderer.invoke('trash:restore', trashId),
    deletePermanent: (trashId: string) => ipcRenderer.invoke('trash:deletePermanent', trashId),
    empty: () => ipcRenderer.invoke('trash:empty'),
  },
  tasks: {
    list: () => ipcRenderer.invoke('tasks:list'),
    add: (title: string, dueHint?: string) => ipcRenderer.invoke('tasks:add', title, dueHint),
    toggle: (id: string) => ipcRenderer.invoke('tasks:toggle', id),
    delete: (id: string) => ipcRenderer.invoke('tasks:delete', id),
  },
  notes: {
    list: () => ipcRenderer.invoke('notes:list'),
    save: (note: { id?: string; title: string; content: string; tags?: string[] }) =>
      ipcRenderer.invoke('notes:save', note),
    delete: (id: string) => ipcRenderer.invoke('notes:delete', id),
  },
  skills: {
    list: () => ipcRenderer.invoke('skills:list'),
    save: (skill) => ipcRenderer.invoke('skills:save', skill),
    toggle: (id: string) => ipcRenderer.invoke('skills:toggle', id),
    delete: (id: string, force?: boolean) => ipcRenderer.invoke('skills:delete', id, force),
    importFromGitHub: (repoOrUrl: string, specificPath?: string) =>
      ipcRenderer.invoke('skills:importFromGitHub', repoOrUrl, specificPath),
    backupToGitHub: () => ipcRenderer.invoke('skills:backupToGitHub'),
    restoreFromGitHub: () => ipcRenderer.invoke('skills:restoreFromGitHub'),
    syncCatalog: (params?: { repoSlug?: string; force?: boolean }) =>
      ipcRenderer.invoke('skills:syncCatalog', params),
    searchCatalog: (query: string, limit?: number) =>
      ipcRenderer.invoke('skills:searchCatalog', query, limit),
    installFromCatalog: (slugOrPath: string) =>
      ipcRenderer.invoke('skills:installFromCatalog', slugOrPath),
    browseBuiltIn: (params?: { query?: string; category?: string; offset?: number; limit?: number }) =>
      ipcRenderer.invoke('skills:browseBuiltIn', params),
    readBuiltIn: (slug: string) => ipcRenderer.invoke('skills:readBuiltIn', slug),
  },
  brain: {
    listMemories: () => ipcRenderer.invoke('brain:listMemories'),
    addMemory: (category: MemoryCategory, content: string, tags?: string[]) =>
      ipcRenderer.invoke('brain:addMemory', category, content, tags),
    deleteMemory: (id: string) => ipcRenderer.invoke('brain:deleteMemory', id),
    reflectOnChat: (chatId: string) => ipcRenderer.invoke('brain:reflectOnChat', chatId),
  },
  monitors: {
    list: () => ipcRenderer.invoke('monitors:list'),
    add: (input: { name: string; url: string; intervalMinutes: number; keyword?: string }) =>
      ipcRenderer.invoke('monitors:add', input),
    toggle: (id: string) => ipcRenderer.invoke('monitors:toggle', id),
    checkNow: (id: string) => ipcRenderer.invoke('monitors:checkNow', id),
    delete: (id: string) => ipcRenderer.invoke('monitors:delete', id),
  },
  automations: {
    list: () => ipcRenderer.invoke('automations:list'),
    add: (input: {
      name: string;
      prompt: string;
      intervalMinutes: number;
      scheduleKind?: 'interval' | 'cron' | 'once';
      cronExpression?: string;
      runAt?: number;
    }) => ipcRenderer.invoke('automations:add', input),
    toggle: (id: string) => ipcRenderer.invoke('automations:toggle', id),
    runNow: (id: string) => ipcRenderer.invoke('automations:runNow', id),
    delete: (id: string) => ipcRenderer.invoke('automations:delete', id),
  },
  workspace: {
    listDir: (dirPath?: string) => ipcRenderer.invoke('workspace:listDir', dirPath),
    readFile: (filePath: string) => ipcRenderer.invoke('workspace:readFile', filePath),
    writeFile: (filePath: string, content: string) => ipcRenderer.invoke('workspace:writeFile', filePath, content),
    searchFiles: (query: string) => ipcRenderer.invoke('workspace:searchFiles', query),
    readProjectRules: () => ipcRenderer.invoke('workspace:readProjectRules'),
    saveProjectRules: (content: string) => ipcRenderer.invoke('workspace:saveProjectRules', content),
    runTerminal: (command: string) => ipcRenderer.invoke('workspace:runTerminal', command),
    killTerminal: () => ipcRenderer.invoke('workspace:killTerminal'),
    getTerminalCwd: () => ipcRenderer.invoke('workspace:getTerminalCwd'),
    onTerminalOutput: (cb) => subscribe<string>('terminal:output', cb),
    startShell: () => ipcRenderer.invoke('workspace:startShell'),
    writeShellInput: (data: string) => ipcRenderer.invoke('workspace:writeShellInput', data),
    interruptShell: () => ipcRenderer.invoke('workspace:interruptShell'),
    onShellData: (cb) => subscribe<string>('terminal:shellData', cb),
  },
  rag: {
    getStats: () => ipcRenderer.invoke('rag:getStats'),
    rebuild: () => ipcRenderer.invoke('rag:rebuild'),
    query: (q: string) => ipcRenderer.invoke('rag:query', q),
  },
  triggers: {
    list: () => ipcRenderer.invoke('triggers:list'),
    add: (input: { name: string; kind: EventTriggerKind; pattern?: string; prompt: string }) =>
      ipcRenderer.invoke('triggers:add', input),
    toggle: (id: string) => ipcRenderer.invoke('triggers:toggle', id),
    delete: (id: string) => ipcRenderer.invoke('triggers:delete', id),
  },
  telemetry: {
    getSummary: () => ipcRenderer.invoke('telemetry:getSummary'),
    clear: () => ipcRenderer.invoke('telemetry:clear'),
  },
  checkpoints: {
    list: () => ipcRenderer.invoke('checkpoints:list'),
    create: (label?: string) => ipcRenderer.invoke('checkpoints:create', label),
    restore: (id: string) => ipcRenderer.invoke('checkpoints:restore', id),
    delete: (id: string) => ipcRenderer.invoke('checkpoints:delete', id),
  },
  companion: {
    getStatus: () => ipcRenderer.invoke('companion:getStatus'),
    start: () => ipcRenderer.invoke('companion:start'),
    stop: () => ipcRenderer.invoke('companion:stop'),
  },
  telegram: {
    getStatus: () => ipcRenderer.invoke('telegram:getStatus'),
    start: (token?: string, chatId?: string) => ipcRenderer.invoke('telegram:start', token, chatId),
    stop: () => ipcRenderer.invoke('telegram:stop'),
    testSend: (message?: string) => ipcRenderer.invoke('telegram:testSend', message),
  },
  doctor: {
    check: () => ipcRenderer.invoke('doctor:check'),
    install: (id) => ipcRenderer.invoke('doctor:install', id),
  },
  workflows: {
    list: () => ipcRenderer.invoke('workflows:list'),
    save: (chain) => ipcRenderer.invoke('workflows:save', chain),
    toggle: (id: string) => ipcRenderer.invoke('workflows:toggle', id),
    runNow: (id: string) => ipcRenderer.invoke('workflows:runNow', id),
    delete: (id: string) => ipcRenderer.invoke('workflows:delete', id),
  },
  clipper: {
    clipUrl: (url: string, summarize?: boolean) => ipcRenderer.invoke('clipper:clipUrl', url, summarize),
  },
  templates: {
    list: () => ipcRenderer.invoke('templates:list'),
    save: (template) => ipcRenderer.invoke('templates:save', template),
    delete: (id: string) => ipcRenderer.invoke('templates:delete', id),
  },
  hud: {
    toggle: () => ipcRenderer.invoke('hud:toggle'),
    hide: () => ipcRenderer.invoke('hud:hide'),
    openMain: () => ipcRenderer.invoke('hud:openMain'),
  },
  recorder: {
    recordSession: (url: string) => ipcRenderer.invoke('recorder:recordSession', url),
  },
  bgTasks: {
    list: () => ipcRenderer.invoke('bgTasks:list'),
    start: (command: string, label?: string) => ipcRenderer.invoke('bgTasks:start', command, label),
    getOutput: (taskId: string) => ipcRenderer.invoke('bgTasks:getOutput', taskId),
    sendInput: (taskId: string, input: string) => ipcRenderer.invoke('bgTasks:sendInput', taskId, input),
    kill: (taskId: string) => ipcRenderer.invoke('bgTasks:kill', taskId),
    clearFinished: () => ipcRenderer.invoke('bgTasks:clearFinished'),
    onUpdated: (cb) => subscribe('bgTasks:updated', cb),
  },
  swarm: {
    getState: () => ipcRenderer.invoke('swarm:getState'),
    postMessage: (sender: string, text: string) => ipcRenderer.invoke('swarm:postMessage', sender, text),
    mergeWorker: (workerId: string) => ipcRenderer.invoke('swarm:mergeWorker', workerId),
    discardWorker: (workerId: string) => ipcRenderer.invoke('swarm:discardWorker', workerId),
    clear: () => ipcRenderer.invoke('swarm:clear'),
    onUpdated: (cb) => subscribe('swarm:updated', cb),
  },
  app: {
    getVersion: () => ipcRenderer.invoke('app:getVersion'),
    checkForUpdate: () => ipcRenderer.invoke('app:checkForUpdate'),
    getUpdateStatus: () => ipcRenderer.invoke('app:getUpdateStatus'),
    downloadAndInstallUpdate: (downloadUrl: string, expectedSha256?: string) =>
      ipcRenderer.invoke('app:downloadAndInstallUpdate', downloadUrl, expectedSha256),
    installDownloadedUpdate: () => ipcRenderer.invoke('app:installDownloadedUpdate'),
    onUpdateProgress: (cb) => subscribe<{ percent: number; status: string }>('app:updateProgress', cb),
    onUpdateStatus: (cb) => subscribe('app:updateStatus', cb),
    onOpenBrowserUrl: (cb) => subscribe<string>('browser:openUrl', cb),
    onVoiceToggle: (cb) => subscribe<void>('voice:toggle', cb),
    onContextOpen: (cb) => subscribe<{ path: string; kind: 'file' | 'directory' }>('app:contextOpen', cb),
    setContextMenuEnabled: (enabled: boolean) => ipcRenderer.invoke('app:setContextMenuEnabled', enabled),
    getContextMenuEnabled: () => ipcRenderer.invoke('app:getContextMenuEnabled'),
    openExternal: (url: string) => ipcRenderer.invoke('app:openExternal', url),
  },
  assistant: {
    send: (params: {
      chatId: string;
      prompt: string;
      personaId: string;
      modelProfileId: string;
      mode?: AgentMode;
      attachments?: ChatAttachment[];
    }) => ipcRenderer.invoke('assistant:send', params),
    regenerate: (chatId: string, personaId: string, modelProfileId: string) =>
      ipcRenderer.invoke('assistant:regenerate', chatId, personaId, modelProfileId),
    stop: (chatId: string) => ipcRenderer.invoke('assistant:stop', chatId),
    approveAction: (approvalId: string, decision: ApprovalDecision) =>
      ipcRenderer.invoke('assistant:approveAction', approvalId, decision),
    approvePlan: (chatId: string) => ipcRenderer.invoke('assistant:approvePlan', chatId),
    resume: (chatId: string) => ipcRenderer.invoke('assistant:resume', chatId),
    revertFileChange: (chatId: string, changeId: string) =>
      ipcRenderer.invoke('assistant:revertFileChange', chatId, changeId),
    undoTurn: (chatId: string, userMessageId?: string) =>
      ipcRenderer.invoke('assistant:undoTurn', chatId, userMessageId),
    compactChat: (chatId: string) => ipcRenderer.invoke('assistant:compactChat', chatId),
    continueInNewChat: (chatId: string) => ipcRenderer.invoke('assistant:continueInNewChat', chatId),
    onEvent: (cb) => subscribe<ChatStreamEvent>('assistant:event', cb),
  },
};

contextBridge.exposeInMainWorld('anddy', api);
