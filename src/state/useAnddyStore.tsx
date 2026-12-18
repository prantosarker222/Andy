import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type {
  AnddySettings,
  ChatAttachment,
  ChatSession,
  ChatSessionSummary,
  NoteItem,
  TaskItem,
} from '../../shared/types';

interface AnddyContextValue {
  settings: AnddySettings | null;
  chats: ChatSessionSummary[];
  activeChat: ChatSession | null;
  tasks: TaskItem[];
  notes: NoteItem[];
  isStreaming: boolean;
  showDrawer: boolean;
  setShowDrawer: (v: boolean) => void;
  drawerTab: 'tasks' | 'notes';
  setDrawerTab: (t: 'tasks' | 'notes') => void;
  showSettings: boolean;
  setShowSettings: (v: boolean) => void;
  attachments: ChatAttachment[];
  pickAttachment: () => Promise<void>;
  removeAttachment: (idx: number) => void;

  createChat: () => Promise<void>;
  selectChat: (id: string) => Promise<void>;
  togglePinChat: (id: string) => Promise<void>;
  deleteChat: (id: string) => Promise<void>;
  exportActiveChat: () => Promise<void>;

  sendMessage: (prompt: string) => Promise<void>;
  regenerateLast: () => Promise<void>;
  stopStreaming: () => Promise<void>;

  addTask: (title: string, dueHint?: string) => Promise<void>;
  toggleTask: (id: string) => Promise<void>;
  deleteTask: (id: string) => Promise<void>;

  saveNote: (note: { id?: string; title: string; content: string; tags?: string[] }) => Promise<void>;
  deleteNote: (id: string) => Promise<void>;

  saveSettings: (next: AnddySettings) => Promise<void>;
  setActiveModelProfile: (profileId: string) => Promise<void>;
  setActivePersona: (personaId: string) => Promise<void>;
  toggleAlwaysOnTop: () => Promise<void>;
  toggleAssistantTools: () => Promise<void>;
}

const AnddyContext = createContext<AnddyContextValue | null>(null);

export const AnddyProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [settings, setSettings] = useState<AnddySettings | null>(null);
  const [chats, setChats] = useState<ChatSessionSummary[]>([]);
  const [activeChat, setActiveChat] = useState<ChatSession | null>(null);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [showDrawer, setShowDrawer] = useState(true);
  const [drawerTab, setDrawerTab] = useState<'tasks' | 'notes'>('tasks');
  const [showSettings, setShowSettings] = useState(false);
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);

  const refreshChats = useCallback(async () => {
    setChats(await window.anddy.chats.list());
  }, []);

  useEffect(() => {
    void (async () => {
      const [s, chatList, t, n] = await Promise.all([
        window.anddy.settings.get(),
        window.anddy.chats.list(),
        window.anddy.tasks.list(),
        window.anddy.notes.list(),
      ]);
      setSettings(s);
      setChats(chatList);
      setTasks(t);
      setNotes(n);

      if (chatList.length > 0) {
        const first = await window.anddy.chats.get(chatList[0].id);
        if (first) {
          setActiveChat(first);
          return;
        }
      }
      const created = await window.anddy.chats.create(s.activePersonaId, s.activeProfileId);
      setActiveChat(created);
      setChats(await window.anddy.chats.list());
    })();
  }, []);

  useEffect(() => {
    return window.anddy.assistant.onEvent((event) => {
      if (event.type === 'tasks_updated') {
        setTasks(event.tasks);
        return;
      }
      if (event.type === 'notes_updated') {
        setNotes(event.notes);
        return;
      }

      setActiveChat((prev) => {
        if (!prev || prev.id !== event.chatId) return prev;

        switch (event.type) {
          case 'text_delta': {
            const msgs = [...prev.messages];
            const idx = msgs.findIndex((m) => m.id === event.messageId);
            if (idx === -1) {
              msgs.push({
                id: event.messageId,
                role: 'assistant',
                content: event.delta,
                toolActivities: [],
                timestamp: Date.now(),
              });
            } else {
              msgs[idx] = { ...msgs[idx], content: msgs[idx].content + event.delta };
            }
            return { ...prev, messages: msgs };
          }
          case 'thinking_delta': {
            const msgs = [...prev.messages];
            const idx = msgs.findIndex((m) => m.id === event.messageId);
            if (idx === -1) {
              msgs.push({
                id: event.messageId,
                role: 'assistant',
                content: '',
                thinking: event.delta,
                toolActivities: [],
                timestamp: Date.now(),
              });
            } else {
              msgs[idx] = { ...msgs[idx], thinking: (msgs[idx].thinking || '') + event.delta };
            }
            return { ...prev, messages: msgs };
          }
          case 'tool_start':
          case 'tool_result': {
            const msgs = [...prev.messages];
            const idx = msgs.findIndex((m) => m.id === event.messageId);
            if (idx === -1) {
              msgs.push({
                id: event.messageId,
                role: 'assistant',
                content: '',
                toolActivities: [event.tool],
                timestamp: Date.now(),
              });
              return { ...prev, messages: msgs };
            }
            const cur = msgs[idx];
            const list = [...(cur.toolActivities ?? [])];
            const tIdx = list.findIndex((t) => t.id === event.tool.id);
            if (tIdx === -1) list.push(event.tool);
            else list[tIdx] = event.tool;
            msgs[idx] = { ...cur, toolActivities: list };
            return { ...prev, messages: msgs };
          }
          case 'done':
            return event.chat;
          case 'error':
            return {
              ...prev,
              messages: [
                ...prev.messages,
                {
                  id: `err_${Date.now()}`,
                  role: 'assistant',
                  content: `**Error:** ${event.error}`,
                  timestamp: Date.now(),
                },
              ],
            };
          default:
            return prev;
        }
      });

      if (event.type === 'done' || event.type === 'error') {
        setIsStreaming(false);
        void refreshChats();
      }
    });
  }, [refreshChats]);

  const createChat = useCallback(async () => {
    const created = await window.anddy.chats.create(settings?.activePersonaId, settings?.activeProfileId);
    setActiveChat(created);
    await refreshChats();
  }, [refreshChats, settings?.activePersonaId, settings?.activeProfileId]);

  const selectChat = useCallback(async (id: string) => {
    const c = await window.anddy.chats.get(id);
    if (c) setActiveChat(c);
  }, []);

  const togglePinChat = useCallback(
    async (id: string) => {
      const updated = await window.anddy.chats.togglePin(id);
      if (updated && activeChat?.id === id) setActiveChat(updated);
      await refreshChats();
    },
    [activeChat?.id, refreshChats],
  );

  const deleteChat = useCallback(
    async (id: string) => {
      await window.anddy.chats.delete(id);
      const next = await window.anddy.chats.list();
      setChats(next);
      if (activeChat?.id === id) {
        if (next.length > 0) {
          setActiveChat(await window.anddy.chats.get(next[0].id));
        } else {
          await createChat();
        }
      }
    },
    [activeChat?.id, createChat],
  );

  const exportActiveChat = useCallback(async () => {
    if (!activeChat) return;
    const md = activeChat.messages
      .map((m) => `### ${m.role === 'user' ? 'You' : 'Anddy'}\n\n${m.content}`)
      .join('\n\n---\n\n');
    await window.anddy.dialog.exportMarkdown(activeChat.title, `# ${activeChat.title}\n\n${md}`);
  }, [activeChat]);

  const pickAttachment = useCallback(async () => {
    const att = await window.anddy.dialog.pickTextFile();
    if (att) setAttachments((prev) => [...prev, att]);
  }, []);

  const removeAttachment = useCallback((idx: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== idx));
  }, []);

  const sendMessage = useCallback(
    async (prompt: string) => {
      if (!settings || isStreaming) return;
      const targetChat =
        activeChat ?? (await window.anddy.chats.create(settings.activePersonaId, settings.activeProfileId));
      if (!activeChat) setActiveChat(targetChat);

      const atts = attachments;
      setAttachments([]);
      setIsStreaming(true);

      setActiveChat((prev) =>
        prev
          ? {
              ...prev,
              messages: [
                ...prev.messages,
                {
                  id: `local_${Date.now()}`,
                  role: 'user',
                  content: prompt,
                  attachments: atts,
                  timestamp: Date.now(),
                },
              ],
            }
          : prev,
      );

      await window.anddy.assistant.send({
        chatId: targetChat.id,
        prompt,
        personaId: settings.activePersonaId,
        modelProfileId: settings.activeProfileId,
        attachments: atts,
      });
    },
    [activeChat, attachments, isStreaming, settings],
  );

  const regenerateLast = useCallback(async () => {
    if (!activeChat || !settings || isStreaming) return;
    setIsStreaming(true);
    await window.anddy.assistant.regenerate(activeChat.id, settings.activePersonaId, settings.activeProfileId);
  }, [activeChat, isStreaming, settings]);

  const stopStreaming = useCallback(async () => {
    if (!activeChat) return;
    await window.anddy.assistant.stop(activeChat.id);
    setIsStreaming(false);
  }, [activeChat]);

  const addTask = useCallback(async (title: string, dueHint?: string) => {
    setTasks(await window.anddy.tasks.add(title, dueHint));
  }, []);

  const toggleTask = useCallback(async (id: string) => {
    setTasks(await window.anddy.tasks.toggle(id));
  }, []);

  const deleteTask = useCallback(async (id: string) => {
    setTasks(await window.anddy.tasks.delete(id));
  }, []);

  const saveNote = useCallback(
    async (note: { id?: string; title: string; content: string; tags?: string[] }) => {
      setNotes(await window.anddy.notes.save(note));
    },
    [],
  );

  const deleteNote = useCallback(async (id: string) => {
    setNotes(await window.anddy.notes.delete(id));
  }, []);

  const saveSettings = useCallback(async (next: AnddySettings) => {
    const saved = await window.anddy.settings.save(next);
    setSettings(saved);
  }, []);

  const setActiveModelProfile = useCallback(
    async (profileId: string) => {
      if (!settings) return;
      setSettings(await window.anddy.settings.save({ ...settings, activeProfileId: profileId }));
    },
    [settings],
  );

  const setActivePersona = useCallback(
    async (personaId: string) => {
      if (!settings) return;
      setSettings(await window.anddy.settings.save({ ...settings, activePersonaId: personaId }));
    },
    [settings],
  );

  const toggleAlwaysOnTop = useCallback(async () => {
    if (!settings) return;
    const next = await window.anddy.window.setAlwaysOnTop(!settings.alwaysOnTop);
    setSettings({ ...settings, alwaysOnTop: next });
  }, [settings]);

  const toggleAssistantTools = useCallback(async () => {
    if (!settings) return;
    setSettings(
      await window.anddy.settings.save({ ...settings, enableAssistantTools: !settings.enableAssistantTools }),
    );
  }, [settings]);

  return (
    <AnddyContext.Provider
      value={{
        settings,
        chats,
        activeChat,
        tasks,
        notes,
        isStreaming,
        showDrawer,
        setShowDrawer,
        drawerTab,
        setDrawerTab,
        showSettings,
        setShowSettings,
        attachments,
        pickAttachment,
        removeAttachment,
        createChat,
        selectChat,
        togglePinChat,
        deleteChat,
        exportActiveChat,
        sendMessage,
        regenerateLast,
        stopStreaming,
        addTask,
        toggleTask,
        deleteTask,
        saveNote,
        deleteNote,
        saveSettings,
        setActiveModelProfile,
        setActivePersona,
        toggleAlwaysOnTop,
        toggleAssistantTools,
      }}
    >
      {children}
    </AnddyContext.Provider>
  );
};

export function useAnddyStore() {
  const ctx = useContext(AnddyContext);
  if (!ctx) throw new Error('useAnddyStore must be used inside AnddyProvider');
  return ctx;
}
