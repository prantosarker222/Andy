import { contextBridge, ipcRenderer } from 'electron';
import type {
  AnddyApi,
  AnddySettings,
  ChatAttachment,
  ChatSession,
  ChatStreamEvent,
  ModelProfile,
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
    exportMarkdown: (title, markdown) => ipcRenderer.invoke('dialog:exportMarkdown', title, markdown),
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
  },
  chats: {
    list: () => ipcRenderer.invoke('chats:list'),
    get: (id: string) => ipcRenderer.invoke('chats:get', id),
    create: (personaId?: string, modelProfileId?: string) =>
      ipcRenderer.invoke('chats:create', personaId, modelProfileId),
    save: (chat: ChatSession) => ipcRenderer.invoke('chats:save', chat),
    togglePin: (id: string) => ipcRenderer.invoke('chats:togglePin', id),
    delete: (id: string) => ipcRenderer.invoke('chats:delete', id),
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
  assistant: {
    send: (params: {
      chatId: string;
      prompt: string;
      personaId: string;
      modelProfileId: string;
      attachments?: ChatAttachment[];
    }) => ipcRenderer.invoke('assistant:send', params),
    regenerate: (chatId: string, personaId: string, modelProfileId: string) =>
      ipcRenderer.invoke('assistant:regenerate', chatId, personaId, modelProfileId),
    stop: (chatId: string) => ipcRenderer.invoke('assistant:stop', chatId),
    onEvent: (cb) => subscribe<ChatStreamEvent>('assistant:event', cb),
  },
};

contextBridge.exposeInMainWorld('anddy', api);
