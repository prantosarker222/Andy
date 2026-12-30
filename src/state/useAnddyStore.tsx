import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type {
  AgentMode,
  AnddySettings,
  ApprovalDecision,
  ApprovalRequest,
  ArtifactItem,
  ChatAttachment,
  ChatSession,
  ChatSessionSummary,
  ChatWidthMode,
  EventTriggerKind,
  EventTriggerRule,
  FileChangeRecord,
  MemoryCategory,
  MemoryFact,
  ModelChainStepStatus,
  ModelPoolEntry,
  ModelProfile,
  NoteItem,
  PinnedSkillRef,
  PromptTemplate,
  ScheduledJob,
  SiteMonitor,
  SkillItem,
  TaskItem,
  ThinkingEffort,
  TrashItem,
  UndoTurnResult,
  WorkflowChain,
  WorkflowStep,
  WorkflowTriggerKind,
} from '../../shared/types';
import { applyStreamEventToChat } from './chatStreamReducer';
import {
  needsConversationSetup,
  validateNewConversationSetup,
} from '../utils/newChatValidation';

export type DrawerTab =
  | 'tasks'
  | 'notes'
  | 'files'
  | 'terminal'
  | 'remote'
  | 'git'
  | 'preview'
  | 'models'
  | 'skills'
  | 'brain'
  | 'monitor';

export type ConnectionState = 'checking' | 'connected' | 'error' | 'unconfigured';

export interface ModelConnectionStatus {
  state: ConnectionState;
  message: string;
  latencyMs?: number;
}

export interface SubagentBadge {
  id: string;
  role: string;
  status: 'running' | 'completed' | 'error';
  summary?: string;
  startedAt: number;
}

export interface QueuedPromptItem {
  id: string;
  chatId: string;
  prompt: string;
  attachments: ChatAttachment[];
}

interface AnddyContextValue {
  settings: AnddySettings | null;
  chats: ChatSessionSummary[];
  activeChat: ChatSession | null;
  tasks: TaskItem[];
  notes: NoteItem[];
  skills: SkillItem[];
  memories: MemoryFact[];
  monitors: SiteMonitor[];
  automations: ScheduledJob[];
  triggers: EventTriggerRule[];
  workflows: WorkflowChain[];
  templates: PromptTemplate[];
  trashItems: TrashItem[];
  subagents: SubagentBadge[];
  activeModelChain: ModelChainStepStatus[];
  snippingImage: ChatAttachment | null;
  setSnippingImage: (att: ChatAttachment | null) => void;
  captureSnipScreen: () => Promise<void>;
  isStreaming: boolean;
  streamingChatIds: Record<string, boolean>;
  unreadDoneChatIds: Record<string, boolean>;
  isReflecting: boolean;
  pendingApproval: ApprovalRequest | null;
  pendingApprovals: ApprovalRequest[];
  showSidebar: boolean;
  setShowSidebar: (v: boolean) => void;
  showDrawer: boolean;
  setShowDrawer: (v: boolean) => void;
  drawerTab: DrawerTab;
  setDrawerTab: (t: DrawerTab) => void;
  browserUrl: string;
  setBrowserUrl: (url: string) => void;
  openInBrowser: (url: string) => void;
  showSettings: boolean;
  setShowSettings: (v: boolean) => void;
  showCommandPalette: boolean;
  setShowCommandPalette: (v: boolean) => void;
  viewingArtifact: ArtifactItem | null;
  setViewingArtifact: (a: ArtifactItem | null) => void;
  viewingDiff: FileChangeRecord | null;
  setViewingDiff: (d: FileChangeRecord | null) => void;
  viewingFile: { filePath: string; content: string } | null;
  setViewingFile: (f: { filePath: string; content: string } | null) => void;
  attachments: ChatAttachment[];
  addAttachment: (att: ChatAttachment) => void;
  pickAttachment: () => Promise<void>;
  captureScreen: () => Promise<void>;
  removeAttachment: (idx: number) => void;
  connectionStatus: ModelConnectionStatus;
  recheckConnection: () => Promise<void>;

  createChat: () => Promise<void>;
  showNewChatModal: boolean;
  pendingNewChatPrompt: { prompt: string; attachments: ChatAttachment[] } | null;
  openNewChatSetup: (pending?: { prompt: string; attachments?: ChatAttachment[] }) => void;
  closeNewChatSetup: () => void;
  createConfiguredChat: (params: {
    folder: string;
    chatName: string;
    createSubfolder?: boolean;
  }) => Promise<{ ok: boolean; error?: string; chat?: ChatSession }>;
  selectChat: (id: string) => Promise<void>;
  renameChat: (id: string, title: string) => Promise<void>;
  togglePinChat: (id: string) => Promise<void>;
  toggleArchiveChat: (id: string) => Promise<void>;
  deleteChat: (id: string) => Promise<void>;
  refreshTrash: () => Promise<void>;
  restoreTrashItem: (trashId: string) => Promise<{ ok: boolean; error?: string }>;
  deleteTrashItemPermanent: (trashId: string) => Promise<void>;
  emptyTrash: () => Promise<void>;
  forkChat: (upToMessageId: string) => Promise<void>;
  searchAllChats: (
    query: string,
    limit?: number,
  ) => Promise<Array<{ chatId: string; title: string; role: string; updatedAt: number; snippet: string }>>;
  exportActiveChat: () => Promise<void>;
  exportActiveChatPdf: () => Promise<void>;
  backupChat: (chatId: string) => Promise<{
    ok: boolean;
    canceled?: boolean;
    filePath?: string;
    includedCount?: number;
    missingFiles?: string[];
    error?: string;
  }>;
  restoreChatBackup: () => Promise<{
    ok: boolean;
    canceled?: boolean;
    chat?: ChatSession;
    restoredFiles?: number;
    skippedFiles?: number;
    targetDir?: string;
    error?: string;
  }>;

  sendMessage: (prompt: string) => Promise<void>;
  queuedMessages: QueuedPromptItem[];
  enqueueMessage: (prompt: string) => void;
  removeQueuedMessage: (id: string) => void;
  clearQueue: () => void;
  regenerateLast: () => Promise<void>;
  stopStreaming: () => Promise<void>;
  approveAction: (approvalId: string, decision: ApprovalDecision) => Promise<void>;
  approvePlan: () => Promise<void>;
  resumeActiveChat: () => Promise<void>;
  revertFileChange: (changeId: string) => Promise<void>;
  undoTurn: (userMessageId?: string) => Promise<UndoTurnResult | null>;
  compactActiveChat: () => Promise<void>;
  continueInNewChat: () => Promise<void>;
  openFileViewer: (filePath: string) => Promise<void>;
  saveFileViewer: () => Promise<void>;
  attachFileFromViewer: () => void;

  addTask: (title: string, dueHint?: string) => Promise<void>;
  toggleTask: (id: string) => Promise<void>;
  deleteTask: (id: string) => Promise<void>;

  saveNote: (note: { id?: string; title: string; content: string; tags?: string[] }) => Promise<void>;
  deleteNote: (id: string) => Promise<void>;

  saveSkill: (skill: {
    id?: string;
    slug?: string;
    name: string;
    description: string;
    content: string;
  }) => Promise<void>;
  toggleSkill: (id: string) => Promise<void>;
  deleteSkill: (id: string, force?: boolean) => Promise<void>;
  importSkillsFromGitHub: (
    repoOrUrl: string,
    specificPath?: string,
  ) => Promise<{ imported: number; skills: SkillItem[]; message: string }>;
  backupSkillsToGitHub: () => Promise<{ ok: boolean; committedFiles: number; repoSlug?: string; message: string }>;
  restoreSkillsFromGitHub: () => Promise<{ ok: boolean; restoredCount: number; skills: SkillItem[]; message: string }>;
  syncSkillCatalog: (params?: { repoSlug?: string; force?: boolean }) => Promise<import('../../shared/types').SkillCatalogState>;
  searchSkillCatalog: (query: string, limit?: number) => Promise<import('../../shared/types').RemoteCatalogSkill[]>;
  installSkillFromCatalog: (slugOrPath: string) => Promise<{
    ok: boolean;
    skill?: SkillItem;
    alreadyExisted?: boolean;
    skills: SkillItem[];
    message: string;
  }>;
  togglePinSkillToChat: (skill: PinnedSkillRef) => Promise<{ pinned: boolean; limitReached?: boolean }>;
  unpinSkillFromChat: (slug: string) => Promise<void>;
  browseBuiltInSkills: (params?: {
    query?: string;
    category?: string;
    offset?: number;
    limit?: number;
  }) => Promise<{
    total: number;
    filteredTotal: number;
    categories: Array<{ id: string; count: number }>;
    items: import('../../shared/types').RemoteCatalogSkill[];
  }>;
  readBuiltInSkill: (slug: string) => Promise<{
    ok: boolean;
    skill?: {
      slug: string;
      name: string;
      description: string;
      category?: string;
      content: string;
      sourceUrl?: string;
    };
    error?: string;
  }>;

  addMemory: (category: MemoryCategory, content: string, tags?: string[]) => Promise<void>;
  deleteMemory: (id: string) => Promise<void>;
  reflectOnActiveChat: () => Promise<{ addedMemories: number; addedSkills: number }>;

  addMonitor: (input: { name: string; url: string; intervalMinutes: number; keyword?: string }) => Promise<void>;
  toggleMonitor: (id: string) => Promise<void>;
  checkMonitorNow: (id: string) => Promise<void>;
  deleteMonitor: (id: string) => Promise<void>;

  addAutomation: (input: {
    name: string;
    prompt: string;
    intervalMinutes: number;
    scheduleKind?: 'interval' | 'cron' | 'once';
    cronExpression?: string;
    runAt?: number;
  }) => Promise<void>;
  toggleAutomation: (id: string) => Promise<void>;
  runAutomationNow: (id: string) => Promise<void>;
  deleteAutomation: (id: string) => Promise<void>;

  addTrigger: (input: { name: string; kind: EventTriggerKind; pattern?: string; prompt: string }) => Promise<void>;
  toggleTrigger: (id: string) => Promise<void>;
  deleteTrigger: (id: string) => Promise<void>;

  saveWorkflow: (chain: {
    id?: string;
    name: string;
    enabled: boolean;
    trigger: { kind: WorkflowTriggerKind; value?: string };
    steps: WorkflowStep[];
  }) => Promise<void>;
  toggleWorkflow: (id: string) => Promise<void>;
  runWorkflowNow: (id: string) => Promise<void>;
  deleteWorkflow: (id: string) => Promise<void>;

  saveTemplate: (tpl: { id?: string; title: string; prompt: string; category?: string }) => Promise<void>;
  deleteTemplate: (id: string) => Promise<void>;

  saveSettings: (next: AnddySettings) => Promise<void>;
  setActiveModelProfile: (profileId: string) => Promise<void>;
  usePoolModel: (entry: ModelPoolEntry) => Promise<void>;
  syncAllModelPools: () => Promise<{ ok: boolean; count: number; syncedProviders?: number; error?: string }>;
  setActivePersona: (personaId: string) => Promise<void>;
  toggleAlwaysOnTop: () => Promise<void>;
  toggleAssistantTools: () => Promise<void>;
  toggleAutoApprove: () => Promise<void>;
  toggleAutoLearnBrain: () => Promise<void>;
  setThinkingEffort: (effort: ThinkingEffort) => Promise<void>;
  setAgentMode: (mode: AgentMode) => Promise<void>;
  setChatWidthMode: (widthMode: ChatWidthMode) => Promise<void>;
  toggleTheme: () => Promise<void>;
  pickWorkingDirectory: () => Promise<void>;
}

const AnddyContext = createContext<AnddyContextValue | null>(null);

export const AnddyProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [settings, setSettings] = useState<AnddySettings | null>(null);
  const [chats, setChats] = useState<ChatSessionSummary[]>([]);
  const [activeChat, setActiveChat] = useState<ChatSession | null>(null);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [skills, setSkills] = useState<SkillItem[]>([]);
  const [memories, setMemories] = useState<MemoryFact[]>([]);
  const [monitors, setMonitors] = useState<SiteMonitor[]>([]);
  const [automations, setAutomations] = useState<ScheduledJob[]>([]);
  const [triggers, setTriggers] = useState<EventTriggerRule[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowChain[]>([]);
  const [templates, setTemplates] = useState<PromptTemplate[]>([]);
  const [trashItems, setTrashItems] = useState<TrashItem[]>([]);
  const [subagents, setSubagents] = useState<SubagentBadge[]>([]);
  const [modelChainsByChat, setModelChainsByChat] = useState<Record<string, ModelChainStepStatus[]>>({});
  const [snippingImage, setSnippingImage] = useState<ChatAttachment | null>(null);
  const [streamingChatIds, setStreamingChatIds] = useState<Record<string, boolean>>({});
  const [unreadDoneChatIds, setUnreadDoneChatIds] = useState<Record<string, boolean>>({});
  const [isReflecting, setIsReflecting] = useState(false);
  const [pendingApprovals, setPendingApprovals] = useState<ApprovalRequest[]>([]);
  const liveChatsRef = useRef<Record<string, ChatSession>>({});
  const activeChatIdRef = useRef<string | null>(null);
  const [showSidebar, setShowSidebar] = useState(
    () => typeof window === 'undefined' || window.innerWidth > 768,
  );
  const [showDrawer, setShowDrawer] = useState(
    () => typeof window !== 'undefined' && window.innerWidth > 900,
  );
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('tasks');
  const [browserUrl, setBrowserUrl] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showNewChatModal, setShowNewChatModal] = useState(false);
  const [pendingNewChatPrompt, setPendingNewChatPrompt] = useState<{
    prompt: string;
    attachments: ChatAttachment[];
  } | null>(null);
  const [viewingArtifact, setViewingArtifact] = useState<ArtifactItem | null>(null);
  const [viewingDiff, setViewingDiff] = useState<FileChangeRecord | null>(null);
  const [viewingFile, setViewingFile] = useState<{ filePath: string; content: string } | null>(null);
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [queuedMessages, setQueuedMessages] = useState<QueuedPromptItem[]>([]);
  const [queuePausedByChat, setQueuePausedByChat] = useState<Record<string, boolean>>({});
  const [connectionStatus, setConnectionStatus] = useState<ModelConnectionStatus>({
    state: 'checking',
    message: 'Checking model connection...',
  });

  useEffect(() => {
    activeChatIdRef.current = activeChat?.id ?? null;
  }, [activeChat?.id]);

  const isStreaming = Boolean(activeChat && streamingChatIds[activeChat.id]);
  const activeModelChain = activeChat ? (modelChainsByChat[activeChat.id] ?? []) : [];
  const pendingApproval = activeChat
    ? (pendingApprovals.find((a) => a.chatId === activeChat.id) ?? null)
    : null;

  const checkProfileConnection = useCallback(async (profile?: ModelProfile) => {
    if (!profile) {
      setConnectionStatus({ state: 'unconfigured', message: 'No model profile selected.' });
      return;
    }
    const isLocal = profile.baseUrl.includes('localhost') || profile.baseUrl.includes('127.0.0.1');
    if (!profile.apiKey.trim() && !isLocal) {
      setConnectionStatus({
        state: 'unconfigured',
        message: `Missing API key for ${profile.name}. Click to open Settings.`,
      });
      return;
    }
    setConnectionStatus({ state: 'checking', message: `Connecting to ${profile.model}...` });
    try {
      const res = await window.anddy.llm.testConnection(profile);
      if (res.ok) {
        setConnectionStatus({
          state: 'connected',
          message: res.message,
          latencyMs: res.latencyMs,
        });
      } else {
        setConnectionStatus({
          state: 'error',
          message: res.message || `Failed to connect to ${profile.model}`,
          latencyMs: res.latencyMs,
        });
      }
    } catch (err) {
      setConnectionStatus({
        state: 'error',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }, []);

  const refreshChats = useCallback(async () => {
    setChats(await window.anddy.chats.list());
  }, []);

  const refreshTrash = useCallback(async () => {
    try {
      setTrashItems(await window.anddy.trash.list());
    } catch {
      setTrashItems([]);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      const [s, chatList, t, n, sk, mem, mon, autoJobs, trg, wfs, tpls, trash] = await Promise.all([
        window.anddy.settings.get(),
        window.anddy.chats.list(),
        window.anddy.tasks.list(),
        window.anddy.notes.list(),
        window.anddy.skills.list(),
        window.anddy.brain.listMemories(),
        window.anddy.monitors.list(),
        window.anddy.automations.list(),
        window.anddy.triggers.list(),
        window.anddy.workflows.list().catch(() => []),
        window.anddy.templates.list().catch(() => []),
        window.anddy.trash.list().catch(() => []),
      ]);
      setSettings(s);
      document.documentElement.dataset.theme = s.theme === 'light' ? 'light' : 'dark';
      document.title = s.assistantName?.trim() || 'Andy';
      setChats(chatList);
      setTasks(t);
      setNotes(n);
      setSkills(sk);
      setMemories(mem);
      setMonitors(mon);
      setAutomations(autoJobs);
      setTriggers(trg);
      setWorkflows(wfs);
      setTemplates(tpls);
      setTrashItems(trash);

      const activeProf = s.profiles.find((p) => p.id === s.activeProfileId) ?? s.profiles[0];
      void checkProfileConnection(activeProf);

      const nonArchived = chatList.filter((c) => !c.archived);
      if (nonArchived.length > 0) {
        const first = await window.anddy.chats.get(nonArchived[0].id);
        if (first) {
          setActiveChat(first);
          return;
        }
      }
      setActiveChat(null);
    })();
  }, []);

  useEffect(() => {
    const unsubScreen = window.anddy.screen.onCaptured((att) => {
      setAttachments((prev) => [...prev, att]);
    });
    const unsubSnip = window.anddy.screen.onSnipCaptured((att) => {
      setSnippingImage(att);
    });
    const unsubCtx = window.anddy.app.onContextOpen((payload) => {
      if (payload.kind === 'directory') {
        void (async () => {
          const cur = await window.anddy.settings.get();
          const saved = await window.anddy.settings.save({ ...cur, workingDirectory: payload.path });
          setSettings(saved);
        })();
      } else {
        setAttachments((prev) => [
          ...prev,
          {
            name: payload.path.split(/[\\/]/).pop() || 'file',
            content: `Right-clicked file path: ${payload.path}\nUse read_file or analyze_image on this path to inspect it.`,
            kind: 'text',
          },
        ]);
      }
    });
    const onShared = (ev: Event) => {
      const detail = (ev as CustomEvent<{ text?: string; imageDataUrl?: string; name?: string }>).detail;
      if (!detail) return;
      if (detail.imageDataUrl) {
        setAttachments((prev) => [
          ...prev,
          {
            name: detail.name || 'shared-image.png',
            content: '[Image shared]',
            kind: 'image',
            mimeType: 'image/png',
            dataUrl: detail.imageDataUrl,
          },
        ]);
      } else if (detail.text) {
        setAttachments((prev) => [
          ...prev,
          {
            name: detail.name || 'shared-text.txt',
            content: detail.text || '',
            kind: 'text',
          },
        ]);
      }
    };
    window.addEventListener('andy-shared-content', onShared);
    return () => {
      unsubScreen();
      unsubSnip();
      unsubCtx();
      window.removeEventListener('andy-shared-content', onShared);
    };
  }, []);

  const openInBrowser = useCallback(
    (rawUrl: string, forceInApp = false) => {
      const target = (rawUrl || '').trim();
      if (!target) return;
      if (!forceInApp && target !== 'about:blank' && settings?.linkOpenBehavior === 'external') {
        void window.anddy.app.openExternal(target);
        return;
      }
      const normalized =
        target === 'about:blank' || /^https?:\/\//i.test(target) ? target : `https://${target}`;
      setBrowserUrl(normalized);
      setDrawerTab('preview');
      setShowDrawer(true);
    },
    [settings?.linkOpenBehavior],
  );

  useEffect(() => {
    return window.anddy.app.onOpenBrowserUrl((url) => {
      openInBrowser(url, url === 'about:blank');
    });
  }, [openInBrowser]);

  useEffect(() => {
    return window.anddy.assistant.onEvent((event) => {
      if (event.type === 'approval_required') {
        setPendingApprovals((prev) => {
          const next = prev.filter((a) => a.approvalId !== event.request.approvalId);
          return [...next, event.request];
        });
        return;
      }
      if (event.type === 'tasks_updated') {
        setTasks(event.tasks);
        return;
      }
      if (event.type === 'notes_updated') {
        setNotes(event.notes);
        return;
      }
      if (event.type === 'skills_updated') {
        setSkills(event.skills);
        return;
      }
      if (event.type === 'memories_updated') {
        setMemories(event.memories);
        return;
      }
      if (event.type === 'monitors_updated') {
        setMonitors(event.monitors);
        return;
      }
      if (event.type === 'automations_updated') {
        setAutomations(event.jobs);
        return;
      }
      if (event.type === 'triggers_updated') {
        setTriggers(event.triggers);
        return;
      }
      if (event.type === 'workflows_updated') {
        setWorkflows(event.workflows);
        return;
      }
      if (event.type === 'model_chain_update') {
        setModelChainsByChat((prev) => ({ ...prev, [event.chatId]: event.steps }));
        return;
      }
      if (event.type === 'model_pool_updated') {
        setSettings((prev) => (prev ? { ...prev, modelPool: event.modelPool } : prev));
        return;
      }
      if (event.type === 'subagent_update') {
        setSubagents((prev) => {
          const idx = prev.findIndex((s) => s.id === event.subagent.id);
          if (idx === -1) return [event.subagent, ...prev].slice(0, 8);
          const next = [...prev];
          next[idx] = event.subagent;
          return next;
        });
        return;
      }

      if ('chatId' in event) {
        const cached = liveChatsRef.current[event.chatId];
        if (event.type === 'done') {
          delete liveChatsRef.current[event.chatId];
        } else if (cached) {
          liveChatsRef.current[event.chatId] = applyStreamEventToChat(cached, event);
        }
      }

      setActiveChat((prev) => {
        if (!prev || !('chatId' in event) || prev.id !== event.chatId) return prev;
        return applyStreamEventToChat(prev, event);
      });

      if (event.type === 'artifact_created' && activeChatIdRef.current === event.chatId) {
        setViewingArtifact(event.artifact);
      }
      if (event.type === 'done') {
        delete liveChatsRef.current[event.chatId];
        setStreamingChatIds((prev) => {
          if (!prev[event.chatId]) return prev;
          const next = { ...prev };
          delete next[event.chatId];
          return next;
        });
        setModelChainsByChat((prev) => {
          if (!(event.chatId in prev)) return prev;
          const next = { ...prev };
          delete next[event.chatId];
          return next;
        });
        setPendingApprovals((prev) => prev.filter((a) => a.chatId !== event.chatId));
        if (activeChatIdRef.current !== event.chatId) {
          setUnreadDoneChatIds((prev) => ({ ...prev, [event.chatId]: true }));
        }
        setConnectionStatus((prev) =>
          prev.state === 'connected'
            ? prev
            : { state: 'connected', message: 'Connected (last response succeeded).' },
        );
        void refreshChats();
      }
      if (event.type === 'error') {
        delete liveChatsRef.current[event.chatId];
        setStreamingChatIds((prev) => {
          if (!prev[event.chatId]) return prev;
          const next = { ...prev };
          delete next[event.chatId];
          return next;
        });
        setModelChainsByChat((prev) => {
          if (!(event.chatId in prev)) return prev;
          const next = { ...prev };
          delete next[event.chatId];
          return next;
        });
        setPendingApprovals((prev) => prev.filter((a) => a.chatId !== event.chatId));
        setQueuePausedByChat((prev) => ({ ...prev, [event.chatId]: true }));
        setConnectionStatus({ state: 'error', message: event.error });
        void refreshChats();
      }
    });
  }, [refreshChats]);

  const openNewChatSetup = useCallback(
    (pending?: { prompt: string; attachments?: ChatAttachment[] }) => {
      if (pending) {
        setPendingNewChatPrompt({
          prompt: pending.prompt,
          attachments: pending.attachments ?? [],
        });
      } else {
        setPendingNewChatPrompt(null);
      }
      setShowNewChatModal(true);
    },
    [],
  );

  const closeNewChatSetup = useCallback(() => {
    setShowNewChatModal(false);
    setPendingNewChatPrompt(null);
  }, []);

  const createChat = useCallback(async () => {
    openNewChatSetup();
  }, [openNewChatSetup]);

  const selectChat = useCallback(async (id: string) => {
    setUnreadDoneChatIds((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    const liveCached = liveChatsRef.current[id];
    if (liveCached) {
      setActiveChat(liveCached);
      return;
    }
    const c = await window.anddy.chats.get(id);
    if (c) setActiveChat(c);
  }, []);

  const renameChat = useCallback(
    async (id: string, title: string) => {
      const clean = title.trim();
      if (!clean) return;
      const updated = await window.anddy.chats.rename(id, clean);
      if (updated && activeChat?.id === id) setActiveChat(updated);
      await refreshChats();
    },
    [activeChat?.id, refreshChats],
  );

  const togglePinChat = useCallback(
    async (id: string) => {
      const updated = await window.anddy.chats.togglePin(id);
      if (updated && activeChat?.id === id) setActiveChat(updated);
      await refreshChats();
    },
    [activeChat?.id, refreshChats],
  );

  const toggleArchiveChat = useCallback(
    async (id: string) => {
      const updated = await window.anddy.chats.toggleArchive(id);
      const nextList = await window.anddy.chats.list();
      setChats(nextList);
      if (updated && activeChat?.id === id) {
        if (updated.archived) {
          const fallback = nextList.find((c) => !c.archived && c.id !== id);
          if (fallback) {
            const loaded = await window.anddy.chats.get(fallback.id);
            if (loaded) setActiveChat(loaded);
          } else {
            setActiveChat(null);
          }
        } else {
          setActiveChat(updated);
        }
      }
    },
    [activeChat?.id],
  );

  const restoreTrashItem = useCallback(
    async (trashId: string): Promise<{ ok: boolean; error?: string }> => {
      const res = await window.anddy.trash.restore(trashId);
      setTrashItems(res.items);
      if (!res.ok) return { ok: false, error: res.error };
      switch (res.kind) {
        case 'chat': {
          await refreshChats();
          if (res.restoredId) {
            const c = await window.anddy.chats.get(res.restoredId);
            if (c) setActiveChat(c);
          }
          break;
        }
        case 'task':
          setTasks(await window.anddy.tasks.list());
          break;
        case 'note':
          setNotes(await window.anddy.notes.list());
          break;
        case 'skill':
          setSkills(await window.anddy.skills.list());
          break;
        case 'memory':
          setMemories(await window.anddy.brain.listMemories());
          break;
        case 'monitor':
          setMonitors(await window.anddy.monitors.list());
          break;
        case 'automation':
          setAutomations(await window.anddy.automations.list());
          break;
        case 'trigger':
          setTriggers(await window.anddy.triggers.list());
          break;
        case 'workflow':
          setWorkflows(await window.anddy.workflows.list());
          break;
        case 'template':
          setTemplates(await window.anddy.templates.list());
          break;
      }
      return { ok: true };
    },
    [refreshChats],
  );

  const deleteTrashItemPermanent = useCallback(async (trashId: string) => {
    setTrashItems(await window.anddy.trash.deletePermanent(trashId));
  }, []);

  const emptyTrash = useCallback(async () => {
    setTrashItems(await window.anddy.trash.empty());
  }, []);

  const forkChat = useCallback(
    async (upToMessageId: string) => {
      if (!activeChat) return;
      const forked = await window.anddy.chats.fork(activeChat.id, upToMessageId);
      if (!forked) return;
      setActiveChat(forked);
      await refreshChats();
    },
    [activeChat, refreshChats],
  );

  const searchAllChats = useCallback(
    async (query: string, limit = 12) => window.anddy.chats.search(query, limit),
    [],
  );

  const deleteChat = useCallback(
    async (id: string) => {
      if (streamingChatIds[id]) {
        await window.anddy.assistant.stop(id).catch(() => {});
      }
      delete liveChatsRef.current[id];
      setStreamingChatIds((prev) => {
        if (!prev[id]) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setUnreadDoneChatIds((prev) => {
        if (!prev[id]) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setModelChainsByChat((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setPendingApprovals((prev) => prev.filter((a) => a.chatId !== id));
      setQueuePausedByChat((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      await window.anddy.chats.delete(id);
      void refreshTrash();
      const next = await window.anddy.chats.list();
      setChats(next);
      if (activeChat?.id === id) {
        const nextActive = next.find((c) => !c.archived);
        if (nextActive) {
          setActiveChat(await window.anddy.chats.get(nextActive.id));
        } else {
          setActiveChat(null);
        }
      }
    },
    [activeChat?.id, refreshTrash, streamingChatIds],
  );

  const exportActiveChat = useCallback(async () => {
    if (!activeChat) return;
    const label = settings?.assistantName?.trim() || 'Andy';
    const md = activeChat.messages
      .map((m) => `### ${m.role === 'user' ? 'You' : label}\n\n${m.content}`)
      .join('\n\n---\n\n');
    await window.anddy.dialog.exportMarkdown(activeChat.title, `# ${activeChat.title}\n\n${md}`);
  }, [activeChat, settings?.assistantName]);

  const exportActiveChatPdf = useCallback(async () => {
    if (!activeChat) return;
    const label = settings?.assistantName?.trim() || 'Andy';
    const md = activeChat.messages
      .map((m) => `### ${m.role === 'user' ? 'You' : label}\n\n${m.content}`)
      .join('\n\n---\n\n');
    await window.anddy.dialog.exportPdf(activeChat.title, `# ${activeChat.title}\n\n${md}`);
  }, [activeChat, settings?.assistantName]);

  const backupChat = useCallback(async (chatId: string) => {
    return window.anddy.chats.backup(chatId);
  }, []);

  const restoreChatBackup = useCallback(async () => {
    const res = await window.anddy.chats.restore();
    if (res.ok && res.chat) {
      setActiveChat(res.chat);
      await refreshChats();
    }
    return res;
  }, [refreshChats]);

  const pickAttachment = useCallback(async () => {
    const att = await window.anddy.dialog.pickTextFile();
    if (att) setAttachments((prev) => [...prev, att]);
  }, []);

  const captureScreen = useCallback(async () => {
    const att = await window.anddy.screen.capture();
    if (att) setAttachments((prev) => [...prev, att]);
  }, []);

  const captureSnipScreen = useCallback(async () => {
    const att = await window.anddy.screen.captureForSnip();
    if (att) setSnippingImage(att);
  }, []);

  const removeAttachment = useCallback((idx: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== idx));
  }, []);

  const dispatchPrompt = useCallback(
    async (prompt: string, atts: ChatAttachment[], explicitChat?: ChatSession) => {
      if (!settings) return;
      const targetChat =
        explicitChat ??
        activeChat ??
        (await window.anddy.chats.create(settings.activePersonaId, settings.activeProfileId));
      const optimisticChat: ChatSession = {
        ...targetChat,
        messages: [
          ...targetChat.messages,
          {
            id: `local_${Date.now()}`,
            role: 'user',
            content: prompt,
            attachments: atts,
            timestamp: Date.now(),
          },
        ],
      };

      liveChatsRef.current[targetChat.id] = optimisticChat;
      setQueuePausedByChat((prev) => {
        if (!prev[targetChat.id]) return prev;
        const next = { ...prev };
        delete next[targetChat.id];
        return next;
      });
      setModelChainsByChat((prev) => {
        if (!(targetChat.id in prev)) return prev;
        const next = { ...prev };
        delete next[targetChat.id];
        return next;
      });
      setUnreadDoneChatIds((prev) => {
        if (!prev[targetChat.id]) return prev;
        const next = { ...prev };
        delete next[targetChat.id];
        return next;
      });
      setStreamingChatIds((prev) => ({ ...prev, [targetChat.id]: true }));

      if (!activeChat || activeChatIdRef.current === targetChat.id) {
        setActiveChat(optimisticChat);
      }

      await window.anddy.assistant.send({
        chatId: targetChat.id,
        prompt,
        personaId: settings.activePersonaId,
        modelProfileId: settings.activeProfileId,
        mode: settings.agentMode,
        attachments: atts,
      });
    },
    [activeChat, settings],
  );

  const createConfiguredChat = useCallback(
    async (params: {
      folder: string;
      chatName: string;
      createSubfolder?: boolean;
    }): Promise<{ ok: boolean; error?: string; chat?: ChatSession }> => {
      if (!settings) {
        return { ok: false, error: 'Settings not loaded yet.' };
      }
      const check = validateNewConversationSetup({
        folder: params.folder,
        chatName: params.chatName,
      });
      if (!check.ok) {
        return { ok: false, error: check.folderError || check.nameError || 'Invalid setup.' };
      }

      let targetFolder = params.folder.trim();
      if (params.createSubfolder) {
        const sub = await window.anddy.dialog.createSubfolder(targetFolder, params.chatName.trim());
        if (!sub.ok || !sub.path) {
          return { ok: false, error: sub.error || 'Could not create subfolder.' };
        }
        targetFolder = sub.path;
      }

      let activeSettings = settings;
      const folderChanged =
        targetFolder.replace(/[\\/]+$/, '').toLowerCase() !==
        (settings.workingDirectory || '').trim().replace(/[\\/]+$/, '').toLowerCase();

      if (folderChanged) {
        activeSettings = await window.anddy.settings.save({
          ...settings,
          workingDirectory: targetFolder,
          projectDisplayName: '',
        });
        setSettings(activeSettings);
        const [t, n, sk, mem, mon, autoJobs, trg, wfs, trash] = await Promise.all([
          window.anddy.tasks.list(),
          window.anddy.notes.list(),
          window.anddy.skills.list(),
          window.anddy.brain.listMemories(),
          window.anddy.monitors.list(),
          window.anddy.automations.list(),
          window.anddy.triggers.list(),
          window.anddy.workflows.list().catch(() => []),
          window.anddy.trash.list().catch(() => []),
        ]);
        setTasks(t);
        setNotes(n);
        setSkills(sk);
        setMemories(mem);
        setMonitors(mon);
        setAutomations(autoJobs);
        setTriggers(trg);
        setWorkflows(wfs);
        setTrashItems(trash);
      }

      const created = await window.anddy.chats.create(
        activeSettings.activePersonaId,
        activeSettings.activeProfileId,
        params.chatName.trim(),
        targetFolder,
      );
      setActiveChat(created);
      setChats(await window.anddy.chats.list());
      const pending = pendingNewChatPrompt;
      setPendingNewChatPrompt(null);
      setShowNewChatModal(false);

      if (pending?.prompt) {
        setAttachments([]);
        void dispatchPrompt(pending.prompt, pending.attachments ?? [], created);
      }
      return { ok: true, chat: created };
    },
    [dispatchPrompt, pendingNewChatPrompt, settings],
  );

  const sendMessage = useCallback(
    async (prompt: string) => {
      if (!settings || (activeChat && streamingChatIds[activeChat.id])) return;
      if (
        needsConversationSetup({
          activeChat,
          workingDirectory: settings.workingDirectory,
        })
      ) {
        setPendingNewChatPrompt({ prompt, attachments });
        setShowNewChatModal(true);
        return;
      }
      const atts = attachments;
      setAttachments([]);
      await dispatchPrompt(prompt, atts);
    },
    [activeChat, attachments, dispatchPrompt, settings, streamingChatIds],
  );

  const enqueueMessage = useCallback(
    (prompt: string) => {
      if (!activeChat) return;
      const atts = attachments;
      setAttachments([]);
      setQueuePausedByChat((prev) => {
        if (!prev[activeChat.id]) return prev;
        const next = { ...prev };
        delete next[activeChat.id];
        return next;
      });
      setQueuedMessages((prev) => [
        ...prev,
        {
          id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          chatId: activeChat.id,
          prompt,
          attachments: atts,
        },
      ]);
    },
    [activeChat, attachments],
  );

  const removeQueuedMessage = useCallback((id: string) => {
    setQueuedMessages((prev) => prev.filter((q) => q.id !== id));
  }, []);

  const clearQueue = useCallback(() => {
    setQueuedMessages([]);
  }, []);

  useEffect(() => {
    if (!settings || queuedMessages.length === 0) return;
    const seenChatIds = new Set<string>();
    const readyItems: QueuedPromptItem[] = [];
    for (const item of queuedMessages) {
      if (seenChatIds.has(item.chatId)) continue;
      seenChatIds.add(item.chatId);
      if (streamingChatIds[item.chatId] || queuePausedByChat[item.chatId]) continue;
      readyItems.push(item);
    }
    if (readyItems.length === 0) return;
    const readyIds = new Set(readyItems.map((r) => r.id));
    setQueuedMessages((prev) => prev.filter((q) => !readyIds.has(q.id)));
    for (const item of readyItems) {
      if (activeChat && activeChat.id === item.chatId) {
        void dispatchPrompt(item.prompt, item.attachments, activeChat);
      } else {
        void window.anddy.chats.get(item.chatId).then((fetched) => {
          if (fetched) void dispatchPrompt(item.prompt, item.attachments, fetched);
        });
      }
    }
  }, [activeChat, dispatchPrompt, queuePausedByChat, queuedMessages, settings, streamingChatIds]);

  const regenerateLast = useCallback(async () => {
    if (!activeChat || !settings || streamingChatIds[activeChat.id]) return;
    liveChatsRef.current[activeChat.id] = activeChat;
    setStreamingChatIds((prev) => ({ ...prev, [activeChat.id]: true }));
    await window.anddy.assistant.regenerate(activeChat.id, settings.activePersonaId, settings.activeProfileId);
  }, [activeChat, settings, streamingChatIds]);

  const stopStreaming = useCallback(async () => {
    if (!activeChat) return;
    const targetId = activeChat.id;
    await window.anddy.assistant.stop(targetId);
    delete liveChatsRef.current[targetId];
    setStreamingChatIds((prev) => {
      if (!prev[targetId]) return prev;
      const next = { ...prev };
      delete next[targetId];
      return next;
    });
    setModelChainsByChat((prev) => {
      if (!(targetId in prev)) return prev;
      const next = { ...prev };
      delete next[targetId];
      return next;
    });
    setPendingApprovals((prev) => prev.filter((a) => a.chatId !== targetId));
  }, [activeChat]);

  const approveAction = useCallback(async (approvalId: string, decision: ApprovalDecision) => {
    setPendingApprovals((prev) => prev.filter((a) => a.approvalId !== approvalId));
    await window.anddy.assistant.approveAction(approvalId, decision);
  }, []);

  const approvePlan = useCallback(async () => {
    if (!activeChat) return;
    liveChatsRef.current[activeChat.id] = activeChat;
    setStreamingChatIds((prev) => ({ ...prev, [activeChat.id]: true }));
    await window.anddy.assistant.approvePlan(activeChat.id);
  }, [activeChat]);

  const resumeActiveChat = useCallback(async () => {
    if (!activeChat || streamingChatIds[activeChat.id]) return;
    liveChatsRef.current[activeChat.id] = activeChat;
    setQueuePausedByChat((prev) => {
      if (!prev[activeChat.id]) return prev;
      const next = { ...prev };
      delete next[activeChat.id];
      return next;
    });
    setStreamingChatIds((prev) => ({ ...prev, [activeChat.id]: true }));
    await window.anddy.assistant.resume(activeChat.id);
  }, [activeChat, streamingChatIds]);

  const revertFileChange = useCallback(
    async (changeId: string) => {
      if (!activeChat) return;
      const updated = await window.anddy.assistant.revertFileChange(activeChat.id, changeId);
      setActiveChat(updated);
    },
    [activeChat],
  );

  const undoTurn = useCallback(
    async (userMessageId?: string): Promise<UndoTurnResult | null> => {
      if (!activeChat || isStreaming) return null;
      const res = await window.anddy.assistant.undoTurn(activeChat.id, userMessageId);
      setActiveChat(res.chat);
      setAttachments(res.restoredAttachments);
      await refreshChats();
      return res;
    },
    [activeChat, isStreaming, refreshChats],
  );

  const compactActiveChat = useCallback(async () => {
    if (!activeChat) return;
    const updated = await window.anddy.assistant.compactChat(activeChat.id);
    setActiveChat(updated);
  }, [activeChat]);

  const continueInNewChat = useCallback(async () => {
    if (!activeChat || isStreaming) return;
    const nextChat = await window.anddy.assistant.continueInNewChat(activeChat.id);
    setActiveChat(nextChat);
    await refreshChats();
  }, [activeChat, isStreaming, refreshChats]);

  const openFileViewer = useCallback(async (filePath: string) => {
    const res = await window.anddy.workspace.readFile(filePath);
    if (!res.isBinary) {
      setViewingFile({ filePath, content: res.content });
    }
  }, []);

  const saveFileViewer = useCallback(async () => {
    if (!viewingFile) return;
    await window.anddy.workspace.writeFile(viewingFile.filePath, viewingFile.content);
  }, [viewingFile]);

  const addAttachment = useCallback((att: ChatAttachment) => {
    setAttachments((prev) => [...prev, att]);
  }, []);

  const attachFileFromViewer = useCallback(() => {
    if (!viewingFile) return;
    const name = viewingFile.filePath.split(/[\\/]/).pop() || viewingFile.filePath;
    setAttachments((prev) => [...prev, { name, content: viewingFile.content.slice(0, 24000) }]);
    setViewingFile(null);
  }, [viewingFile]);

  const addTask = useCallback(async (title: string, dueHint?: string) => {
    setTasks(await window.anddy.tasks.add(title, dueHint));
  }, []);

  const toggleTask = useCallback(async (id: string) => {
    setTasks(await window.anddy.tasks.toggle(id));
  }, []);

  const deleteTask = useCallback(async (id: string) => {
    setTasks(await window.anddy.tasks.delete(id));
    void refreshTrash();
  }, [refreshTrash]);

  const saveNote = useCallback(
    async (note: { id?: string; title: string; content: string; tags?: string[] }) => {
      setNotes(await window.anddy.notes.save(note));
    },
    [],
  );

  const deleteNote = useCallback(async (id: string) => {
    setNotes(await window.anddy.notes.delete(id));
    void refreshTrash();
  }, [refreshTrash]);

  const saveSkill = useCallback(
    async (skill: { id?: string; slug?: string; name: string; description: string; content: string }) => {
      setSkills(await window.anddy.skills.save(skill));
    },
    [],
  );

  const toggleSkill = useCallback(async (id: string) => {
    setSkills(await window.anddy.skills.toggle(id));
  }, []);

  const deleteSkill = useCallback(async (id: string, force = false) => {
    setSkills(await window.anddy.skills.delete(id, force));
    void refreshTrash();
  }, [refreshTrash]);

  const importSkillsFromGitHub = useCallback(async (repoOrUrl: string, specificPath?: string) => {
    const res = await window.anddy.skills.importFromGitHub(repoOrUrl, specificPath);
    setSkills(res.skills);
    return res;
  }, []);

  const backupSkillsToGitHub = useCallback(async () => {
    return window.anddy.skills.backupToGitHub();
  }, []);

  const restoreSkillsFromGitHub = useCallback(async () => {
    const res = await window.anddy.skills.restoreFromGitHub();
    if (res.ok) setSkills(res.skills);
    return res;
  }, []);

  const syncSkillCatalog = useCallback(async (params?: { repoSlug?: string; force?: boolean }) => {
    return window.anddy.skills.syncCatalog(params);
  }, []);

  const searchSkillCatalog = useCallback(async (query: string, limit = 12) => {
    return window.anddy.skills.searchCatalog(query, limit);
  }, []);

  const installSkillFromCatalog = useCallback(async (slugOrPath: string) => {
    const res = await window.anddy.skills.installFromCatalog(slugOrPath);
    if (res.ok) setSkills(res.skills);
    return res;
  }, []);

  const browseBuiltInSkills = useCallback(
    async (params?: { query?: string; category?: string; offset?: number; limit?: number }) => {
      return window.anddy.skills.browseBuiltIn(params);
    },
    [],
  );

  const readBuiltInSkill = useCallback(async (slug: string) => {
    return window.anddy.skills.readBuiltIn(slug);
  }, []);

  const togglePinSkillToChat = useCallback(
    async (skill: PinnedSkillRef): Promise<{ pinned: boolean; limitReached?: boolean }> => {
      let target = activeChat;
      if (!target) {
        target = await window.anddy.chats.create(settings?.activePersonaId, settings?.activeProfileId);
        await refreshChats();
      }
      const existing = target.pinnedSkills ?? [];
      const key = skill.slug.toLowerCase();
      const hasIt = existing.some((p) => p.slug.toLowerCase() === key);
      if (hasIt) {
        const nextChat: ChatSession = {
          ...target,
          pinnedSkills: existing.filter((p) => p.slug.toLowerCase() !== key),
        };
        const saved = await window.anddy.chats.save(nextChat);
        setActiveChat(saved);
        return { pinned: false };
      }
      if (existing.length >= 12) {
        return { pinned: false, limitReached: true };
      }
      const nextChat: ChatSession = {
        ...target,
        pinnedSkills: [
          ...existing,
          { slug: skill.slug, name: skill.name, category: skill.category },
        ],
      };
      const saved = await window.anddy.chats.save(nextChat);
      setActiveChat(saved);
      return { pinned: true };
    },
    [activeChat, refreshChats, settings?.activePersonaId, settings?.activeProfileId],
  );

  const unpinSkillFromChat = useCallback(
    async (slug: string) => {
      if (!activeChat) return;
      const key = slug.toLowerCase();
      const existing = activeChat.pinnedSkills ?? [];
      if (!existing.some((p) => p.slug.toLowerCase() === key)) return;
      const saved = await window.anddy.chats.save({
        ...activeChat,
        pinnedSkills: existing.filter((p) => p.slug.toLowerCase() !== key),
      });
      setActiveChat(saved);
    },
    [activeChat],
  );

  const addMemory = useCallback(async (category: MemoryCategory, content: string, tags?: string[]) => {
    setMemories(await window.anddy.brain.addMemory(category, content, tags));
  }, []);

  const deleteMemory = useCallback(async (id: string) => {
    setMemories(await window.anddy.brain.deleteMemory(id));
    void refreshTrash();
  }, [refreshTrash]);

  const reflectOnActiveChat = useCallback(async () => {
    if (!activeChat) return { addedMemories: 0, addedSkills: 0 };
    setIsReflecting(true);
    try {
      const res = await window.anddy.brain.reflectOnChat(activeChat.id);
      setMemories(await window.anddy.brain.listMemories());
      setSkills(await window.anddy.skills.list());
      return res;
    } finally {
      setIsReflecting(false);
    }
  }, [activeChat]);

  const addMonitor = useCallback(
    async (input: { name: string; url: string; intervalMinutes: number; keyword?: string }) => {
      setMonitors(await window.anddy.monitors.add(input));
    },
    [],
  );

  const toggleMonitor = useCallback(async (id: string) => {
    setMonitors(await window.anddy.monitors.toggle(id));
  }, []);

  const checkMonitorNow = useCallback(async (id: string) => {
    setMonitors(await window.anddy.monitors.checkNow(id));
  }, []);

  const deleteMonitor = useCallback(async (id: string) => {
    setMonitors(await window.anddy.monitors.delete(id));
    void refreshTrash();
  }, [refreshTrash]);

  const addAutomation = useCallback(
    async (input: {
      name: string;
      prompt: string;
      intervalMinutes: number;
      scheduleKind?: 'interval' | 'cron' | 'once';
      cronExpression?: string;
      runAt?: number;
    }) => {
      setAutomations(await window.anddy.automations.add(input));
    },
    [],
  );

  const toggleAutomation = useCallback(async (id: string) => {
    setAutomations(await window.anddy.automations.toggle(id));
  }, []);

  const runAutomationNow = useCallback(async (id: string) => {
    setAutomations(await window.anddy.automations.runNow(id));
  }, []);

  const deleteAutomation = useCallback(async (id: string) => {
    setAutomations(await window.anddy.automations.delete(id));
    void refreshTrash();
  }, [refreshTrash]);

  const addTrigger = useCallback(
    async (input: { name: string; kind: EventTriggerKind; pattern?: string; prompt: string }) => {
      setTriggers(await window.anddy.triggers.add(input));
    },
    [],
  );

  const toggleTrigger = useCallback(async (id: string) => {
    setTriggers(await window.anddy.triggers.toggle(id));
  }, []);

  const deleteTrigger = useCallback(async (id: string) => {
    setTriggers(await window.anddy.triggers.delete(id));
    void refreshTrash();
  }, [refreshTrash]);

  const saveWorkflow = useCallback(
    async (chain: {
      id?: string;
      name: string;
      enabled: boolean;
      trigger: { kind: WorkflowTriggerKind; value?: string };
      steps: WorkflowStep[];
    }) => {
      setWorkflows(await window.anddy.workflows.save(chain));
    },
    [],
  );

  const toggleWorkflow = useCallback(async (id: string) => {
    setWorkflows(await window.anddy.workflows.toggle(id));
  }, []);

  const runWorkflowNow = useCallback(async (id: string) => {
    setWorkflows(await window.anddy.workflows.runNow(id));
  }, []);

  const deleteWorkflow = useCallback(async (id: string) => {
    setWorkflows(await window.anddy.workflows.delete(id));
    void refreshTrash();
  }, [refreshTrash]);

  const saveTemplate = useCallback(async (tpl: { id?: string; title: string; prompt: string; category?: string }) => {
    setTemplates(await window.anddy.templates.save(tpl));
  }, []);

  const deleteTemplate = useCallback(async (id: string) => {
    setTemplates(await window.anddy.templates.delete(id));
    void refreshTrash();
  }, [refreshTrash]);

  const saveSettings = useCallback(
    async (next: AnddySettings) => {
      const saved = await window.anddy.settings.save(next);
      setSettings(saved);
      document.documentElement.dataset.theme = saved.theme === 'light' ? 'light' : 'dark';
      document.title = saved.assistantName?.trim() || 'Andy';
      const activeProf = saved.profiles.find((p) => p.id === saved.activeProfileId) ?? saved.profiles[0];
      void checkProfileConnection(activeProf);
    },
    [checkProfileConnection],
  );

  const setActiveModelProfile = useCallback(
    async (profileId: string) => {
      if (!settings) return;
      const saved = await window.anddy.settings.save({ ...settings, activeProfileId: profileId });
      setSettings(saved);
      const activeProf = saved.profiles.find((p) => p.id === saved.activeProfileId) ?? saved.profiles[0];
      void checkProfileConnection(activeProf);
    },
    [checkProfileConnection, settings],
  );

  const usePoolModel = useCallback(
    async (entry: ModelPoolEntry) => {
      if (!settings) return;
      const norm = (u: string) => (u || '').trim().toLowerCase().replace(/\/+$/, '');
      const existing = settings.profiles.find(
        (p) =>
          p.model.toLowerCase() === entry.id.toLowerCase() &&
          norm(p.baseUrl) === norm(entry.baseUrl),
      );
      if (existing) {
        await setActiveModelProfile(existing.id);
        return;
      }
      const source =
        settings.profiles.find((p) => p.id === entry.sourceProfileId && p.apiKey?.trim()) ??
        settings.profiles.find((p) => norm(p.baseUrl) === norm(entry.baseUrl) && p.apiKey?.trim()) ??
        settings.profiles.find(
          (p) =>
            p.baseUrl.toLowerCase().includes('nvidia.com') &&
            entry.baseUrl.toLowerCase().includes('nvidia.com') &&
            p.apiKey?.trim(),
        ) ??
        settings.profiles[0];
      const created: ModelProfile = {
        ...source,
        id: `pool_${entry.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48)}`,
        name: `${entry.id.split('/').pop() || entry.id} (${entry.role})`,
        protocol: entry.protocol,
        baseUrl: entry.baseUrl,
        model: entry.id,
        capability: entry.role === 'vision' ? 'vision' : entry.role === 'image' ? 'image' : 'text',
        extraBody:
          entry.role === 'reasoning' && entry.baseUrl.toLowerCase().includes('nvidia.com')
            ? source.extraBody
            : undefined,
      };
      const saved = await window.anddy.settings.save({
        ...settings,
        profiles: [...settings.profiles, created],
        activeProfileId: created.id,
      });
      setSettings(saved);
      void checkProfileConnection(created);
    },
    [checkProfileConnection, setActiveModelProfile, settings],
  );

  const syncAllModelPools = useCallback(async () => {
    try {
      const res = await window.anddy.llm.syncAllModelPools();
      const fresh = await window.anddy.settings.get();
      setSettings(fresh);
      return {
        ok: res.ok,
        count: res.entries?.length ?? fresh.modelPool?.length ?? 0,
        syncedProviders: res.syncedProviders,
        error: res.error,
      };
    } catch (err) {
      return {
        ok: false,
        count: settings?.modelPool?.length ?? 0,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [settings?.modelPool?.length]);

  const recheckConnection = useCallback(async () => {
    if (!settings) return;
    const activeProf = settings.profiles.find((p) => p.id === settings.activeProfileId) ?? settings.profiles[0];
    await checkProfileConnection(activeProf);
  }, [checkProfileConnection, settings]);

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
    const saved = await window.anddy.settings.save({ ...settings, alwaysOnTop: next });
    setSettings(saved);
  }, [settings]);

  const toggleAssistantTools = useCallback(async () => {
    if (!settings) return;
    setSettings(
      await window.anddy.settings.save({ ...settings, enableAssistantTools: !settings.enableAssistantTools }),
    );
  }, [settings]);

  const toggleAutoApprove = useCallback(async () => {
    if (!settings) return;
    setSettings(
      await window.anddy.settings.save({ ...settings, autoApproveActions: !settings.autoApproveActions }),
    );
  }, [settings]);

  const toggleAutoLearnBrain = useCallback(async () => {
    if (!settings) return;
    setSettings(await window.anddy.settings.save({ ...settings, autoLearnBrain: !settings.autoLearnBrain }));
  }, [settings]);

  const setThinkingEffort = useCallback(
    async (effort: ThinkingEffort) => {
      if (!settings) return;
      setSettings(await window.anddy.settings.save({ ...settings, thinkingEffort: effort }));
    },
    [settings],
  );

  const setAgentMode = useCallback(
    async (mode: AgentMode) => {
      if (!settings) return;
      setSettings(await window.anddy.settings.save({ ...settings, agentMode: mode }));
    },
    [settings],
  );

  const setChatWidthMode = useCallback(
    async (widthMode: ChatWidthMode) => {
      if (!settings) return;
      setSettings(await window.anddy.settings.save({ ...settings, chatWidthMode: widthMode }));
    },
    [settings],
  );

  const toggleTheme = useCallback(async () => {
    if (!settings) return;
    const nextTheme = settings.theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = nextTheme;
    setSettings(await window.anddy.settings.save({ ...settings, theme: nextTheme }));
  }, [settings]);

  useEffect(() => {
    const root = document.documentElement;
    const accent = settings?.accentColor?.trim() || '';
    if (/^#[0-9a-f]{6}$/i.test(accent)) {
      const r = Number.parseInt(accent.slice(1, 3), 16);
      const g = Number.parseInt(accent.slice(3, 5), 16);
      const b = Number.parseInt(accent.slice(5, 7), 16);
      root.style.setProperty('--teal', accent);
      root.style.setProperty('--teal-hover', accent);
      root.style.setProperty('--teal-soft', `rgba(${r}, ${g}, ${b}, 0.16)`);
    } else {
      root.style.removeProperty('--teal');
      root.style.removeProperty('--teal-hover');
      root.style.removeProperty('--teal-soft');
    }

    const fontPx = settings?.fontSizePx;
    if (typeof fontPx === 'number' && fontPx >= 12 && fontPx <= 17) {
      root.style.fontSize = `${fontPx}px`;
    } else {
      root.style.removeProperty('font-size');
    }

    const wp = settings?.chatWallpaper?.trim() || 'none';
    const presets: Record<string, string> = {
      none: 'radial-gradient(circle at 50% 0%, rgba(20, 184, 166, 0.06), transparent 45%)',
      aurora: 'radial-gradient(circle at 20% 10%, rgba(20, 184, 166, 0.18), transparent 42%), radial-gradient(circle at 80% 15%, rgba(167, 139, 250, 0.18), transparent 46%), radial-gradient(circle at 50% 100%, rgba(14, 165, 233, 0.12), transparent 55%)',
      midnight: 'linear-gradient(rgba(148,163,184,0.06) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,0.06) 1px, transparent 1px), radial-gradient(circle at 50% 0%, rgba(56,189,248,0.12), transparent 55%)',
      emerald: 'radial-gradient(circle at 15% 20%, rgba(34, 197, 94, 0.16), transparent 45%), radial-gradient(circle at 85% 80%, rgba(20, 184, 166, 0.14), transparent 50%)',
      sunset: 'radial-gradient(circle at 20% 15%, rgba(245, 158, 11, 0.15), transparent 45%), radial-gradient(circle at 80% 80%, rgba(236, 72, 153, 0.15), transparent 50%)',
    };
    if (wp in presets) {
      root.style.setProperty('--chat-wallpaper', presets[wp]);
    } else if (/^(data:image\/|https?:\/\/)/i.test(wp)) {
      const scrim =
        settings?.theme === 'light'
          ? 'linear-gradient(rgba(255,255,255,0.78), rgba(248,250,252,0.84))'
          : 'linear-gradient(rgba(9,9,11,0.72), rgba(9,9,11,0.78))';
      root.style.setProperty('--chat-wallpaper', `${scrim}, url("${wp.replace(/"/g, '\\"')}")`);
    } else {
      root.style.removeProperty('--chat-wallpaper');
    }
  }, [settings?.accentColor, settings?.chatWallpaper, settings?.fontSizePx, settings?.theme]);

  useEffect(() => {
    const onOnline = () => {
      if (isStreaming || !activeChat) return;
      const last = [...activeChat.messages].reverse().find((m) => m.role === 'assistant');
      const errText = last?.lastError || '';
      const isNet = /(fetch failed|network|offline|enotfound|econnreset|econnrefused|etimedout|timeout|timed out)/i.test(errText);
      if (last?.interrupted && isNet) {
        void resumeActiveChat();
      }
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [activeChat, isStreaming, resumeActiveChat]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowCommandPalette((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const pickWorkingDirectory = useCallback(async () => {
    if (!settings) return;
    const folder = await window.anddy.dialog.pickFolder();
    if (!folder) return;
    const saved = await window.anddy.settings.save({
      ...settings,
      workingDirectory: folder,
      projectDisplayName: '',
    });
    setSettings(saved);
    const [chatList, t, n, sk, mem, mon, autoJobs, trash] = await Promise.all([
      window.anddy.chats.list(),
      window.anddy.tasks.list(),
      window.anddy.notes.list(),
      window.anddy.skills.list(),
      window.anddy.brain.listMemories(),
      window.anddy.monitors.list(),
      window.anddy.automations.list(),
      window.anddy.trash.list().catch(() => []),
    ]);
    setChats(chatList);
    setTasks(t);
    setNotes(n);
    setSkills(sk);
    setMemories(mem);
    setMonitors(mon);
    setAutomations(autoJobs);
    setTrashItems(trash);
    const nonArchived = chatList.filter((c) => !c.archived);
    if (nonArchived.length > 0) {
      const first = await window.anddy.chats.get(nonArchived[0].id);
      if (first) {
        setActiveChat(first);
        return;
      }
    }
    setActiveChat(null);
    setChats(chatList);
  }, [settings]);

  return (
    <AnddyContext.Provider
      value={{
        settings,
        chats,
        activeChat,
        tasks,
        notes,
        skills,
        memories,
        monitors,
        automations,
        triggers,
        workflows,
        templates,
        trashItems,
        subagents,
        activeModelChain,
        snippingImage,
        setSnippingImage,
        captureSnipScreen,
        isStreaming,
        streamingChatIds,
        unreadDoneChatIds,
        isReflecting,
        pendingApproval,
        pendingApprovals,
        showSidebar,
        setShowSidebar,
        showDrawer,
        setShowDrawer,
        drawerTab,
        setDrawerTab,
        browserUrl,
        setBrowserUrl,
        openInBrowser,
        showSettings,
        setShowSettings,
        showCommandPalette,
        setShowCommandPalette,
        viewingArtifact,
        setViewingArtifact,
        viewingDiff,
        setViewingDiff,
        viewingFile,
        setViewingFile,
        attachments,
        addAttachment,
        pickAttachment,
        captureScreen,
        removeAttachment,
        connectionStatus,
        recheckConnection,
        createChat,
        showNewChatModal,
        pendingNewChatPrompt,
        openNewChatSetup,
        closeNewChatSetup,
        createConfiguredChat,
        selectChat,
        renameChat,
        togglePinChat,
        toggleArchiveChat,
        deleteChat,
        refreshTrash,
        restoreTrashItem,
        deleteTrashItemPermanent,
        emptyTrash,
        forkChat,
        searchAllChats,
        exportActiveChat,
        exportActiveChatPdf,
        backupChat,
        restoreChatBackup,
        sendMessage,
        queuedMessages,
        enqueueMessage,
        removeQueuedMessage,
        clearQueue,
        regenerateLast,
        stopStreaming,
        approveAction,
        approvePlan,
        resumeActiveChat,
        revertFileChange,
        undoTurn,
        compactActiveChat,
        continueInNewChat,
        openFileViewer,
        saveFileViewer,
        attachFileFromViewer,
        addTask,
        toggleTask,
        deleteTask,
        saveNote,
        deleteNote,
        saveSkill,
        toggleSkill,
        deleteSkill,
        importSkillsFromGitHub,
        backupSkillsToGitHub,
        restoreSkillsFromGitHub,
        syncSkillCatalog,
        searchSkillCatalog,
        installSkillFromCatalog,
        browseBuiltInSkills,
        readBuiltInSkill,
        togglePinSkillToChat,
        unpinSkillFromChat,
        addMemory,
        deleteMemory,
        reflectOnActiveChat,
        addMonitor,
        toggleMonitor,
        checkMonitorNow,
        deleteMonitor,
        addAutomation,
        toggleAutomation,
        runAutomationNow,
        deleteAutomation,
        addTrigger,
        toggleTrigger,
        deleteTrigger,
        saveWorkflow,
        toggleWorkflow,
        runWorkflowNow,
        deleteWorkflow,
        saveTemplate,
        deleteTemplate,
        saveSettings,
        setActiveModelProfile,
        usePoolModel,
        syncAllModelPools,
        setActivePersona,
        toggleAlwaysOnTop,
        toggleAssistantTools,
        toggleAutoApprove,
        toggleAutoLearnBrain,
        setThinkingEffort,
        setAgentMode,
        setChatWidthMode,
        toggleTheme,
        pickWorkingDirectory,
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
