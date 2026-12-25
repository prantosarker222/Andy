import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowUp,
  Brain,
  CheckCircle2,
  CheckSquare,
  Clock,
  CloudDownload,
  CloudUpload,
  Cpu,
  Download,
  File,
  FileText,
  Folder,
  GitBranch,
  GitCompare,
  Globe,
  Loader2,
  Pin,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  Smartphone,
  Sparkles,
  Square,
  StickyNote,
  Terminal,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type {
  BackgroundTaskInfo,
  EventTriggerKind,
  GitSandboxStatus,
  GitWorkspaceStatus,
  RemoteCatalogSkill,
  MemoryCategory,
  ModelRole,
  ProjectSearchMatch,
  RagHit,
  RagIndexStats,
  SwarmState,
  TelemetrySummaryItem,
  WorkflowStep,
  WorkflowStepKind,
  WorkflowTriggerKind,
  WorkspaceCheckpointSummary,
  WorkspaceEntry,
} from '../../shared/types';
import { DrawerTab, useAnddyStore } from '../state/useAnddyStore';
import { InAppBrowserPane } from './InAppBrowserPane';
import { RemoteCompanionPanel } from './RemoteCompanionPanel';
import { XtermTerminalPanel } from './XtermTerminalPanel';

export const AssistantDrawer: React.FC<{ width?: number; isOverlay?: boolean }> = ({
  width = 360,
  isOverlay = false,
}) => {
  const {
    settings,
    activeChat,
    subagents,
    showDrawer,
    setShowDrawer,
    drawerTab,
    setDrawerTab,
    browserUrl,
    setBrowserUrl,
    tasks,
    addTask,
    toggleTask,
    deleteTask,
    notes,
    saveNote,
    deleteNote,
    skills,
    saveSkill,
    toggleSkill,
    deleteSkill,
    importSkillsFromGitHub,
    backupSkillsToGitHub,
    restoreSkillsFromGitHub,
    syncSkillCatalog,
    browseBuiltInSkills,
    readBuiltInSkill,
    togglePinSkillToChat,
    memories,
    addMemory,
    deleteMemory,
    reflectOnActiveChat,
    isReflecting,
    toggleAutoLearnBrain,
    monitors,
    addMonitor,
    toggleMonitor,
    checkMonitorNow,
    deleteMonitor,
    automations,
    addAutomation,
    toggleAutomation,
    runAutomationNow,
    deleteAutomation,
    triggers,
    addTrigger,
    toggleTrigger,
    deleteTrigger,
    workflows,
    saveWorkflow,
    toggleWorkflow,
    runWorkflowNow,
    deleteWorkflow,
    openFileViewer,
    setViewingArtifact,
    setViewingDiff,
    revertFileChange,
    usePoolModel,
    saveSettings,
    sendMessage,
  } = useAnddyStore();

  const [taskInput, setTaskInput] = useState('');
  const [noteQuery, setNoteQuery] = useState('');
  const [editingNote, setEditingNote] = useState<{ id?: string; title: string; content: string } | null>(null);
  const [clipUrl, setClipUrl] = useState('');
  const [clipSummarize, setClipSummarize] = useState(true);
  const [clipping, setClipping] = useState(false);
  const [clipMsg, setClipMsg] = useState('');

  // Files state
  const [currentDir, setCurrentDir] = useState('');
  const [dirEntries, setDirEntries] = useState<WorkspaceEntry[]>([]);

  // Terminal state
  const [termMode, setTermMode] = useState<'pty' | 'quick' | 'bg'>('pty');
  const [termCmd, setTermCmd] = useState('');
  const [termCwd, setTermCwd] = useState('');
  const [termRunning, setTermRunning] = useState(false);
  const [termLive, setTermLive] = useState('');
  const [termLogs, setTermLogs] = useState<Array<{ cmd: string; exitCode: number; output: string }>>([]);
  const [bgTasks, setBgTasks] = useState<BackgroundTaskInfo[]>([]);
  const [bgCmd, setBgCmd] = useState('');
  const [bgLabel, setBgLabel] = useState('');
  const [bgExpandedId, setBgExpandedId] = useState<string | null>(null);
  const [bgInputs, setBgInputs] = useState<Record<string, string>>({});

  // RAG & Event Triggers state
  const [ragStats, setRagStats] = useState<RagIndexStats | null>(null);
  const [ragIndexing, setRagIndexing] = useState(false);
  const [ragQuery, setRagQuery] = useState('');
  const [ragHits, setRagHits] = useState<RagHit[]>([]);
  const [trgName, setTrgName] = useState('');
  const [trgKind, setTrgKind] = useState<EventTriggerKind>('file_change');
  const [trgPattern, setTrgPattern] = useState('.ts');
  const [trgPrompt, setTrgPrompt] = useState('');

  useEffect(() => {
    void window.anddy.rag.getStats().then(setRagStats).catch(() => {});
  }, []);

  useEffect(() => {
    void window.anddy.workspace.getTerminalCwd().then(setTermCwd).catch(() => {});
    const unsubTerm = window.anddy.workspace.onTerminalOutput((chunk) => {
      setTermLive((prev) => (prev + chunk).slice(-16000));
    });
    void window.anddy.bgTasks.list().then(setBgTasks).catch(() => {});
    const unsubBg = window.anddy.bgTasks.onUpdated((list) => {
      setBgTasks(list);
    });
    void window.anddy.swarm.getState().then(setSwarmState).catch(() => {});
    const unsubSwarm = window.anddy.swarm.onUpdated((st) => {
      setSwarmState(st);
    });
    return () => {
      unsubTerm();
      unsubBg();
      unsubSwarm();
    };
  }, []);

  // Skills state (Curated built-in pack + Custom/GitHub skills)
  const [ghUrl, setGhUrl] = useState('');
  const [showGhImport, setShowGhImport] = useState(false);
  const [importingGh, setImportingGh] = useState(false);
  const [syncingSkillsGh, setSyncingSkillsGh] = useState<'backup' | 'restore' | null>(null);
  const [skillQuery, setSkillQuery] = useState('');
  const [skillCategory, setSkillCategory] = useState<string>('all');
  const [builtInTotal, setBuiltInTotal] = useState<number>(0);
  const [builtInFilteredTotal, setBuiltInFilteredTotal] = useState<number>(0);
  const [builtInCategories, setBuiltInCategories] = useState<Array<{ id: string; count: number }>>([]);
  const [builtInItems, setBuiltInItems] = useState<RemoteCatalogSkill[]>([]);
  const [loadingBuiltIn, setLoadingBuiltIn] = useState(false);
  const [syncingCatalog, setSyncingCatalog] = useState(false);
  const [previewSkill, setPreviewSkill] = useState<{
    slug: string;
    name: string;
    description: string;
    category?: string;
    content: string;
  } | null>(null);
  const [skillMsg, setSkillMsg] = useState('');

  const loadBuiltInPage = async (opts: { query?: string; category?: string; offset?: number; append?: boolean } = {}) => {
    setLoadingBuiltIn(true);
    try {
      const q = opts.query ?? skillQuery;
      const cat = opts.category ?? skillCategory;
      const offset = opts.offset ?? 0;
      const page = await browseBuiltInSkills({ query: q, category: cat, offset, limit: 50 });
      setBuiltInTotal(page.total);
      setBuiltInFilteredTotal(page.filteredTotal);
      setBuiltInCategories(page.categories);
      setBuiltInItems((prev) => (opts.append ? [...prev, ...page.items] : page.items));
    } catch {
      if (!opts.append) setBuiltInItems([]);
    } finally {
      setLoadingBuiltIn(false);
    }
  };

  // Immediately hydrate curated built-in skills whenever the Skills tab opens or filters change
  useEffect(() => {
    if (drawerTab !== 'skills') return;
    const timer = setTimeout(() => {
      void loadBuiltInPage({ query: skillQuery, category: skillCategory, offset: 0, append: false });
    }, skillQuery ? 120 : 0);
    return () => clearTimeout(timer);
  }, [drawerTab, skillQuery, skillCategory]);
  const [editingSkill, setEditingSkill] = useState<{
    id?: string;
    name: string;
    description: string;
    content: string;
  } | null>(null);

  // Brain state
  const [memCategory, setMemCategory] = useState<MemoryCategory>('preference');
  const [memInput, setMemInput] = useState('');
  const [memSearch, setMemSearch] = useState('');
  const [reflectMsg, setReflectMsg] = useState('');
  const [projectRulesMd, setProjectRulesMd] = useState('');
  const [projectRulesExists, setProjectRulesExists] = useState(false);
  const [savingRules, setSavingRules] = useState(false);
  const [rulesMsg, setRulesMsg] = useState('');

  // Visual Automation Chain state
  const [wfName, setWfName] = useState('');
  const [wfTriggerKind, setWfTriggerKind] = useState<WorkflowTriggerKind>('manual');
  const [wfTriggerVal, setWfTriggerVal] = useState('');
  const [wfStep1Kind, setWfStep1Kind] = useState<WorkflowStepKind>('check_site');
  const [wfStep1Val, setWfStep1Val] = useState('');
  const [wfStep2Kind, setWfStep2Kind] = useState<WorkflowStepKind>('notify_desktop');
  const [wfStep2Val, setWfStep2Val] = useState('');

  // Monitor & Automation state
  const [monName, setMonName] = useState('');
  const [monUrl, setMonUrl] = useState('');
  const [monInterval, setMonInterval] = useState('5');
  const [monKeyword, setMonKeyword] = useState('');
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [autoName, setAutoName] = useState('');
  const [autoPrompt, setAutoPrompt] = useState('');
  const [autoInterval, setAutoInterval] = useState('60');
  const [autoKind, setAutoKind] = useState<'interval' | 'cron' | 'once'>('interval');
  const [autoCron, setAutoCron] = useState('0 9 * * *');
  const [autoRunAt, setAutoRunAt] = useState('');
  const [autoError, setAutoError] = useState('');

  // Git, Checkpoints, File Search & Recorder state
  const [gitStatus, setGitStatus] = useState<GitWorkspaceStatus | null>(null);
  const [gitLoading, setGitLoading] = useState(false);
  const [gitRepoSlug, setGitRepoSlug] = useState('prantosarker222/Andy');
  const [gitPat, setGitPat] = useState('');
  const assistantName = settings?.assistantName?.trim() || 'Andy';
  const [gitCommitMsg, setGitCommitMsg] = useState('Sync workspace');
  const [gitSyncing, setGitSyncing] = useState(false);
  const [gitMsg, setGitMsg] = useState<string>('');
  const [sandboxStatus, setSandboxStatus] = useState<GitSandboxStatus | null>(null);
  const [sandboxBusy, setSandboxBusy] = useState(false);
  const [swarmState, setSwarmState] = useState<SwarmState>({ workers: [], messages: [] });
  const [swarmPost, setSwarmPost] = useState('');
  const [swarmBusyId, setSwarmBusyId] = useState<string | null>(null);
  const [checkpoints, setCheckpoints] = useState<WorkspaceCheckpointSummary[]>([]);
  const [ckptLabel, setCkptLabel] = useState('');
  const [fileSearchQ, setFileSearchQ] = useState('');
  const [fileMatches, setFileMatches] = useState<ProjectSearchMatch[]>([]);
  const [searchingFiles, setSearchingFiles] = useState(false);

  // Connected Models & Capabilities state
  const [poolRoleFilter, setPoolRoleFilter] = useState<'all' | ModelRole>('all');
  const [poolSearch, setPoolSearch] = useState('');
  const [syncingPoolSide, setSyncingPoolSide] = useState(false);
  const [testingPoolSide, setTestingPoolSide] = useState(false);
  const [poolSideMsg, setPoolSideMsg] = useState('');
  const [poolTelemetry, setPoolTelemetry] = useState<TelemetrySummaryItem[]>([]);

  const refreshFiles = async (dir = currentDir) => {
    const entries = await window.anddy.workspace.listDir(dir || undefined);
    setDirEntries(entries);
  };

  const refreshGit = async () => {
    setGitLoading(true);
    try {
      const [st, sb, cks] = await Promise.all([
        window.anddy.git.getStatus(),
        window.anddy.git.sandboxStatus().catch(() => null),
        window.anddy.checkpoints.list(),
      ]);
      setGitStatus(st);
      setSandboxStatus(sb);
      setCheckpoints(cks);
      if (st.repoSlug) setGitRepoSlug(st.repoSlug);
    } finally {
      setGitLoading(false);
    }
  };

  useEffect(() => {
    if (showDrawer && drawerTab === 'files') {
      void refreshFiles(currentDir);
    }
    if (showDrawer && drawerTab === 'git') {
      void refreshGit();
    }
    if (showDrawer && drawerTab === 'models') {
      void window.anddy.telemetry.getSummary().then(setPoolTelemetry).catch(() => {});
    }
    if (showDrawer && drawerTab === 'brain') {
      void window.anddy.workspace
        .readProjectRules()
        .then((r) => {
          setProjectRulesExists(r.exists);
          setProjectRulesMd(r.content);
        })
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showDrawer, drawerTab, currentDir, settings?.workingDirectory]);

  if (!showDrawer) return null;

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskInput.trim()) return;
    await addTask(taskInput.trim());
    setTaskInput('');
  };

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingNote) return;
    await saveNote(editingNote);
    setEditingNote(null);
  };

  const handleImportGh = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ghUrl.trim() || importingGh) return;
    setImportingGh(true);
    setSkillMsg('');
    try {
      const res = await importSkillsFromGitHub(ghUrl.trim());
      setSkillMsg(res.message);
      if (res.imported > 0) setGhUrl('');
    } catch (err) {
      setSkillMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setImportingGh(false);
    }
  };

  const handleBackupSkillsGh = async () => {
    if (syncingSkillsGh) return;
    setSyncingSkillsGh('backup');
    setSkillMsg('');
    try {
      const res = await backupSkillsToGitHub();
      setSkillMsg(res.message);
    } catch (err) {
      setSkillMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncingSkillsGh(null);
    }
  };

  const handleRestoreSkillsGh = async () => {
    if (syncingSkillsGh) return;
    setSyncingSkillsGh('restore');
    setSkillMsg('');
    try {
      const res = await restoreSkillsFromGitHub();
      setSkillMsg(res.message);
    } catch (err) {
      setSkillMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncingSkillsGh(null);
    }
  };

  const handleSyncCatalog = async () => {
    if (syncingCatalog) return;
    setSyncingCatalog(true);
    setSkillMsg('');
    try {
      const st = await syncSkillCatalog({ force: true });
      await loadBuiltInPage({ query: skillQuery, category: skillCategory, offset: 0, append: false });
      setSkillMsg(
        st.error
          ? `Using built-in pack (${builtInTotal || st.totalCount} ready).`
          : `Synced ${st.totalCount} skill(s) from ${st.repoSlug}.`,
      );
    } catch (err) {
      setSkillMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncingCatalog(false);
    }
  };

  const pinnedSlugs = new Set((activeChat?.pinnedSkills ?? []).map((p) => p.slug.toLowerCase()));

  const handleTogglePinSkill = async (skill: { slug: string; name: string; category?: string }) => {
    const res = await togglePinSkillToChat(skill);
    if (res.limitReached) {
      setSkillMsg('Max 12 skills can be pinned per chat.');
    } else if (res.pinned) {
      setSkillMsg(`Pinned "${skill.name}" to current chat.`);
    } else {
      setSkillMsg(`Unpinned "${skill.name}" from chat.`);
    }
  };

  const handleOpenBuiltInPreview = async (slug: string) => {
    const res = await readBuiltInSkill(slug);
    if (res.ok && res.skill) {
      setPreviewSkill(res.skill);
    } else {
      setSkillMsg(res.error || `Could not open skill: ${slug}`);
    }
  };

  const handleSaveSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSkill || !editingSkill.name.trim()) return;
    await saveSkill(editingSkill);
    setEditingSkill(null);
  };

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memInput.trim()) return;
    await addMemory(memCategory, memInput.trim());
    setMemInput('');
  };

  const handleReflect = async () => {
    setReflectMsg('');
    try {
      const res = await reflectOnActiveChat();
      setReflectMsg(`Learned ${res.addedMemories} memory fact(s) and ${res.addedSkills} skill(s).`);
    } catch (err) {
      setReflectMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleAddMonitor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!monUrl.trim()) return;
    await addMonitor({
      name: monName.trim() || monUrl.trim(),
      url: monUrl.trim(),
      intervalMinutes: Math.max(1, Number(monInterval) || 5),
      keyword: monKeyword.trim() || undefined,
    });
    setMonName('');
    setMonUrl('');
    setMonKeyword('');
  };

  const handleAddAutomation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!autoPrompt.trim()) return;
    setAutoError('');
    try {
      if (autoKind === 'once') {
        const parsedMs = autoRunAt ? new Date(autoRunAt).getTime() : Date.now() + 10 * 60 * 1000;
        if (!Number.isFinite(parsedMs)) {
          setAutoError('Please pick a valid date & time.');
          return;
        }
        await addAutomation({
          name: autoName.trim() || 'One-Shot Timer',
          prompt: autoPrompt.trim(),
          intervalMinutes: 1,
          scheduleKind: 'once',
          runAt: parsedMs,
        });
      } else if (autoKind === 'cron') {
        await addAutomation({
          name: autoName.trim() || 'Cron Task',
          prompt: autoPrompt.trim(),
          intervalMinutes: 60,
          scheduleKind: 'cron',
          cronExpression: autoCron.trim(),
        });
      } else {
        await addAutomation({
          name: autoName.trim() || 'Recurring Task',
          prompt: autoPrompt.trim(),
          intervalMinutes: Math.max(1, Number(autoInterval) || 60),
          scheduleKind: 'interval',
        });
      }
      setAutoName('');
      setAutoPrompt('');
    } catch (err) {
      setAutoError(err instanceof Error ? err.message : String(err));
    }
  };

  const tabs: Array<{ id: DrawerTab; label: string; icon: React.ReactNode; count?: number }> = [
    { id: 'tasks', label: 'Tasks', icon: <CheckSquare size={12} />, count: tasks.filter((t) => !t.completed).length },
    { id: 'notes', label: 'Notes', icon: <StickyNote size={12} />, count: notes.length },
    { id: 'files', label: 'Files', icon: <Folder size={12} /> },
    { id: 'terminal', label: 'Term', icon: <Terminal size={12} /> },
    { id: 'remote', label: 'Remote', icon: <Smartphone size={12} /> },
    { id: 'git', label: 'Git', icon: <GitBranch size={12} /> },
    { id: 'preview', label: 'Browser', icon: <Globe size={12} /> },
    { id: 'models', label: 'Models', icon: <Cpu size={12} />, count: (settings?.modelPool?.length ?? 0) || (settings?.profiles.length ?? 0) },
    { id: 'skills', label: 'Skills', icon: <Zap size={12} />, count: skills.length },
    { id: 'brain', label: 'Brain', icon: <Brain size={12} />, count: memories.length },
    { id: 'monitor', label: 'Watch', icon: <Activity size={12} />, count: monitors.length + automations.length + triggers.length },
  ];

  const filteredNotes = notes.filter((n) => {
    const q = noteQuery.trim().toLowerCase();
    return !q || n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q);
  });

  const filteredMemories = memories.filter((m) => {
    const q = memSearch.trim().toLowerCase();
    return !q || m.content.toLowerCase().includes(q) || m.category.toLowerCase().includes(q);
  });

  const artifacts = activeChat?.artifacts ?? [];
  const fileChanges = activeChat?.fileChanges ?? [];

  return (
    <aside className={`assistant-drawer ${isOverlay ? 'overlay' : ''}`} style={{ width }}>
      <div className="drawer-tabs">
        <div className="drawer-tabs-list">
          {tabs.map((t) => (
            <button
              key={t.id}
              className={`drawer-tab ${drawerTab === t.id ? 'active' : ''}`}
              onClick={() => setDrawerTab(t.id)}
              title={t.label}
            >
              {t.icon}
              <span>{t.label}</span>
              {typeof t.count === 'number' && t.count > 0 && <span className="drawer-count">{t.count}</span>}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="icon-btn"
          style={{ flexShrink: 0, alignSelf: 'flex-start' }}
          title="Close Assistant panel"
          aria-label="Close Assistant panel"
          onClick={() => setShowDrawer(false)}
        >
          <X size={14} />
        </button>
      </div>

      {subagents.length > 0 && (
        <div className="subagent-strip" title="Active & recent subagents">
          {subagents.map((sa) => (
            <span
              key={sa.id}
              className={`subagent-chip ${sa.status}`}
              title={`${sa.role} (${sa.status})${sa.summary ? `\n${sa.summary}` : ''}`}
            >
              {sa.status === 'running' ? (
                <Loader2 size={11} className="spin" />
              ) : sa.status === 'completed' ? (
                <CheckCircle2 size={11} color="var(--success)" />
              ) : (
                <Zap size={11} color="var(--danger)" />
              )}
              <span>{sa.role}</span>
            </span>
          ))}
        </div>
      )}

      {drawerTab === 'tasks' && (
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          <form
            onSubmit={handleAddTask}
            style={{ padding: 10, display: 'flex', gap: 6, borderBottom: '1px solid var(--border-subtle)' }}
          >
            <input
              className="input"
              style={{ flex: 1 }}
              placeholder="Add a task..."
              value={taskInput}
              onChange={(e) => setTaskInput(e.target.value)}
            />
            <button type="submit" className="btn btn-primary btn-sm" style={{ height: 32 }}>
              <Plus size={14} />
            </button>
          </form>

          <div style={{ flex: 1, overflowY: 'auto', padding: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {tasks.length === 0 && (
              <div style={{ padding: 12, color: 'var(--text-muted)', fontSize: 12.5 }}>
                No tasks yet. Add one above or ask {assistantName} to manage tasks for you.
              </div>
            )}
            {tasks.map((t) => (
              <div
                key={t.id}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 8,
                  padding: '7px 8px',
                  borderRadius: 8,
                  background: 'var(--bg-elevated)',
                }}
              >
                <button
                  className="icon-btn"
                  style={{ width: 20, height: 20, marginTop: 1 }}
                  onClick={() => void toggleTask(t.id)}
                >
                  {t.completed ? (
                    <CheckSquare size={15} color="var(--success)" />
                  ) : (
                    <Square size={15} color="var(--text-muted)" />
                  )}
                </button>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: 12.5,
                      textDecoration: t.completed ? 'line-through' : 'none',
                      color: t.completed ? 'var(--text-muted)' : 'var(--text-primary)',
                    }}
                  >
                    {t.title}
                  </div>
                  {t.dueHint && <div style={{ fontSize: 11, color: 'var(--teal)' }}>{t.dueHint}</div>}
                </div>
                <button className="icon-btn" onClick={() => void deleteTask(t.id)}>
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {drawerTab === 'notes' && (
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!clipUrl.trim() || clipping) return;
              setClipping(true);
              setClipMsg('');
              try {
                const res = await window.anddy.clipper.clipUrl(clipUrl.trim(), clipSummarize);
                if (!res.ok) {
                  setClipMsg(res.error || 'Clip failed.');
                } else {
                  const body = [
                    `Source: ${res.url}`,
                    res.summary ? `## Summary\n${res.summary}` : '',
                    `## Content\n${res.content}`,
                  ]
                    .filter(Boolean)
                    .join('\n\n');
                  await saveNote({
                    title: `${res.sourceType === 'youtube' ? '[YT]' : '[Web]'} ${res.title}`.slice(0, 80),
                    content: body,
                    tags: [res.sourceType, 'clipped'],
                  });
                  setClipUrl('');
                  setClipMsg(`Saved "${res.title}" to Notes.`);
                }
              } catch (err) {
                setClipMsg(err instanceof Error ? err.message : String(err));
              } finally {
                setClipping(false);
              }
            }}
            style={{
              padding: '8px 10px',
              borderBottom: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: 5,
            }}
          >
            <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)' }}>
              YouTube / Webpage 1-Click Clip
            </div>
            <div style={{ display: 'flex', gap: 5 }}>
              <input
                className="input"
                style={{ flex: 1, height: 28, fontSize: 11.5 }}
                placeholder="Paste webpage or YouTube URL..."
                value={clipUrl}
                onChange={(e) => setClipUrl(e.target.value)}
              />
              <button type="submit" className="btn btn-primary btn-sm" style={{ height: 28 }} disabled={clipping}>
                {clipping ? <Loader2 size={12} className="spin" /> : 'Clip'}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                style={{ height: 28 }}
                disabled={clipping || !clipUrl.trim()}
                title="Clip and send straight to chat"
                onClick={async () => {
                  if (!clipUrl.trim() || clipping) return;
                  setClipping(true);
                  setClipMsg('');
                  try {
                    const res = await window.anddy.clipper.clipUrl(clipUrl.trim(), clipSummarize);
                    if (!res.ok) {
                      setClipMsg(res.error || 'Clip failed.');
                    } else {
                      const prompt = `Here is clipped content from ${res.url} (${res.title}):\n\n${res.summary ? `Summary:\n${res.summary}\n\n` : ''}${res.content.slice(0, 8000)}\n\nPlease help me analyze or answer questions about it.`;
                      setClipUrl('');
                      setClipMsg('Sent to chat.');
                      void sendMessage(prompt);
                    }
                  } catch (err) {
                    setClipMsg(err instanceof Error ? err.message : String(err));
                  } finally {
                    setClipping(false);
                  }
                }}
              >
                Ask
              </button>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 10.5, color: 'var(--text-muted)' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                <input type="checkbox" checked={clipSummarize} onChange={(e) => setClipSummarize(e.target.checked)} />
                Auto-summarize with AI
              </label>
              {clipMsg && <span style={{ color: 'var(--teal)' }}>{clipMsg}</span>}
            </div>
          </form>

          <div style={{ padding: 10, display: 'flex', gap: 6, borderBottom: '1px solid var(--border-subtle)' }}>
            <div style={{ position: 'relative', flex: 1, display: 'flex', alignItems: 'center' }}>
              <Search size={13} color="var(--text-muted)" style={{ position: 'absolute', left: 9 }} />
              <input
                className="input"
                style={{ width: '100%', paddingLeft: 28 }}
                placeholder="Search notes..."
                value={noteQuery}
                onChange={(e) => setNoteQuery(e.target.value)}
              />
            </div>
            <button
              className="btn btn-primary btn-sm"
              style={{ height: 32 }}
              onClick={() => setEditingNote({ title: '', content: '' })}
            >
              <Plus size={14} />
            </button>
          </div>

          <div style={{ flex: 1, overflowY: 'auto', padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {editingNote && (
              <form
                onSubmit={handleSaveNote}
                style={{
                  padding: 10,
                  borderRadius: 10,
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--teal)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <input
                  className="input"
                  placeholder="Note title"
                  value={editingNote.title}
                  onChange={(e) => setEditingNote({ ...editingNote, title: e.target.value })}
                  autoFocus
                />
                <textarea
                  className="input"
                  style={{ height: 96, padding: 8, resize: 'vertical' }}
                  placeholder="Note content..."
                  value={editingNote.content}
                  onChange={(e) => setEditingNote({ ...editingNote, content: e.target.value })}
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                  <button type="button" className="btn btn-sm" onClick={() => setEditingNote(null)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary btn-sm">
                    Save Note
                  </button>
                </div>
              </form>
            )}

            {filteredNotes.length === 0 && !editingNote && (
              <div style={{ padding: 10, color: 'var(--text-muted)', fontSize: 12.5 }}>
                No notes yet. Click + or ask {assistantName} to save notes from chat.
              </div>
            )}

            {filteredNotes.map((n) => (
              <div
                key={n.id}
                className="drawer-card"
                onClick={() => setEditingNote({ id: n.id, title: n.title, content: n.content })}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                  <span style={{ fontWeight: 600, fontSize: 12.5 }}>{n.title}</span>
                  <button
                    className="icon-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      void deleteNote(n.id);
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
                <div
                  style={{
                    fontSize: 12,
                    color: 'var(--text-secondary)',
                    display: '-webkit-box',
                    WebkitLineClamp: 3,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                  }}
                >
                  {n.content}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {drawerTab === 'files' && (
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          <div
            style={{
              padding: '8px 10px',
              borderBottom: '1px solid var(--border-subtle)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 6,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
              {currentDir && (
                <button
                  className="icon-btn"
                  title="Up folder"
                  onClick={() => {
                    const parts = currentDir.split(/[\\/]/).filter(Boolean);
                    parts.pop();
                    setCurrentDir(parts.join('/'));
                  }}
                >
                  <ArrowUp size={13} />
                </button>
              )}
              <span
                style={{
                  fontSize: 11.5,
                  color: 'var(--text-secondary)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
                title={settings?.workingDirectory}
              >
                {currentDir || settings?.workingDirectory || 'Workspace'}
              </span>
            </div>
            <button className="icon-btn" title="Refresh" onClick={() => void refreshFiles()}>
              <RefreshCw size={13} />
            </button>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!fileSearchQ.trim()) { setFileMatches([]); return; }
              setSearchingFiles(true);
              try {
                setFileMatches(await window.anddy.workspace.searchFiles(fileSearchQ.trim()));
              } finally {
                setSearchingFiles(false);
              }
            }}
            style={{ padding: '6px 10px', borderBottom: '1px solid var(--border-subtle)', display: 'flex', gap: 5 }}
          >
            <input
              className="input"
              style={{ flex: 1, height: 26, fontSize: 11.5 }}
              placeholder="Search text across project files..."
              value={fileSearchQ}
              onChange={(e) => {
                setFileSearchQ(e.target.value);
                if (!e.target.value.trim()) setFileMatches([]);
              }}
            />
            <button type="submit" className="btn btn-sm" style={{ height: 26 }} disabled={searchingFiles}>
              {searchingFiles ? <Loader2 size={11} className="spin" /> : <Search size={11} />}
            </button>
          </form>

          <div style={{ flex: 1, overflowY: 'auto', padding: 8, display: 'flex', flexDirection: 'column', gap: 3 }}>
            {fileMatches.length > 0 && (
              <div style={{ marginBottom: 8, paddingBottom: 8, borderBottom: '1px solid var(--border-subtle)' }}>
                <div style={{ fontSize: 10.5, color: 'var(--teal)', marginBottom: 4 }}>
                  SEARCH MATCHES ({fileMatches.length})
                </div>
                {fileMatches.map((m, idx) => (
                  <div
                    key={`${m.filePath}-${m.line}-${idx}`}
                    className="chat-row"
                    style={{ padding: '4px 6px', flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}
                    onClick={() => void openFileViewer(m.filePath)}
                  >
                    <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--teal)' }}>
                      {m.relativePath}:{m.line}
                    </span>
                    <span style={{ fontSize: 10.5, color: 'var(--text-secondary)', wordBreak: 'break-all' }}>
                      {m.preview}
                    </span>
                  </div>
                ))}
              </div>
            )}
            {dirEntries.map((ent) => (
              <div
                key={ent.fullPath}
                className="chat-row"
                style={{ padding: '5px 8px' }}
                onClick={() => {
                  if (ent.type === 'directory') setCurrentDir(ent.relativePath);
                  else void openFileViewer(ent.fullPath);
                }}
              >
                {ent.type === 'directory' ? (
                  <Folder size={13} color="var(--teal)" />
                ) : (
                  <File size={13} color="var(--text-muted)" />
                )}
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ent.name}</span>
              </div>
            ))}

            {(artifacts.length > 0 || fileChanges.length > 0) && (
              <div style={{ borderTop: '1px solid var(--border-subtle)', marginTop: 10, paddingTop: 8 }}>
                {artifacts.length > 0 && (
                  <>
                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)', padding: '2px 4px', textTransform: 'uppercase' }}>
                      Artifacts ({artifacts.length})
                    </div>
                    {artifacts.map((art) => (
                      <div key={art.id} className="chat-row" onClick={() => setViewingArtifact(art)}>
                        <FileText size={13} color="var(--violet)" />
                        <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {art.title}
                        </span>
                        <span className="badge">{art.kind}</span>
                      </div>
                    ))}
                  </>
                )}

                {fileChanges.length > 0 && (
                  <>
                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)', padding: '6px 4px 2px', textTransform: 'uppercase' }}>
                      Session Changes ({fileChanges.length})
                    </div>
                    {fileChanges.map((chg) => (
                      <div key={chg.id} className="chat-row" onClick={() => setViewingDiff(chg)}>
                        <GitCompare size={13} color="var(--teal)" />
                        <span
                          style={{
                            flex: 1,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            textDecoration: chg.reverted ? 'line-through' : 'none',
                          }}
                        >
                          {chg.filePath.split(/[\\/]/).pop()}
                        </span>
                        <span style={{ fontSize: 10.5, color: 'var(--success)' }}>+{chg.additions}</span>
                        {!chg.reverted && (
                          <button
                            className="icon-btn"
                            title="Revert"
                            onClick={(e) => {
                              e.stopPropagation();
                              void revertFileChange(chg.id);
                            }}
                          >
                            <RotateCcw size={11} />
                          </button>
                        )}
                      </div>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {drawerTab === 'skills' && (
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          {/* Compact header banner + search + categories */}
          <div
            style={{
              padding: 10,
              borderBottom: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: 7,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                <span
                  className="badge"
                  style={{
                    background: 'rgba(45, 212, 191, 0.14)',
                    color: 'var(--teal)',
                    borderColor: 'rgba(45, 212, 191, 0.35)',
                    fontWeight: 600,
                    fontSize: 10.5,
                  }}
                >
                  <CheckCircle2 size={10} style={{ marginRight: 3 }} />
                  {builtInTotal > 0 ? `${builtInTotal.toLocaleString()} Built-in Active` : 'Built-in Skills Active'}
                </span>
                <span className="badge" style={{ fontSize: 10.5 }}>
                  {skills.length} Custom
                </span>
                {pinnedSlugs.size > 0 && (
                  <span
                    className="badge"
                    style={{
                      fontSize: 10.5,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 3,
                      color: 'var(--violet)',
                      borderColor: 'rgba(139, 92, 246, 0.45)',
                      background: 'rgba(139, 92, 246, 0.14)',
                    }}
                  >
                    <Pin size={9} /> {pinnedSlugs.size} Pinned
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  style={{ height: 24, fontSize: 10.5, padding: '0 7px' }}
                  title="Create custom skill"
                  onClick={() => {
                    setPreviewSkill(null);
                    setEditingSkill({ name: '', description: '', content: '' });
                  }}
                >
                  <Plus size={11} /> New
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${showGhImport ? 'active' : ''}`}
                  style={{ height: 24, fontSize: 10.5, padding: '0 7px' }}
                  title="Import extra skills from any GitHub URL"
                  onClick={() => setShowGhImport((v) => !v)}
                >
                  <Download size={11} />
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ height: 24, fontSize: 10.5, padding: '0 7px' }}
                  disabled={syncingCatalog}
                  title="Refresh built-in/remote skill pack"
                  onClick={() => void handleSyncCatalog()}
                >
                  {syncingCatalog ? <Loader2 size={11} className="spin" /> : <RefreshCw size={11} />}
                </button>
              </div>
            </div>

            {showGhImport && (
              <form onSubmit={handleImportGh} style={{ display: 'flex', gap: 5 }}>
                <input
                  className="input"
                  style={{ flex: 1, height: 28, fontSize: 11.5 }}
                  placeholder="Extra GitHub repo / SKILL.md URL..."
                  value={ghUrl}
                  onChange={(e) => setGhUrl(e.target.value)}
                />
                <button type="submit" className="btn btn-primary btn-sm" style={{ height: 28 }} disabled={importingGh}>
                  {importingGh ? <Loader2 size={12} className="spin" /> : 'Import'}
                </button>
              </form>
            )}

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ height: 22, fontSize: 10.5, padding: '0 7px' }}
                  disabled={Boolean(syncingSkillsGh)}
                  title={`Backup custom skills to GitHub (andy-skills-backup/)`}
                  onClick={() => void handleBackupSkillsGh()}
                >
                  {syncingSkillsGh === 'backup' ? <Loader2 size={10} className="spin" /> : <CloudUpload size={10} />}
                  <span style={{ marginLeft: 3 }}>Backup</span>
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ height: 22, fontSize: 10.5, padding: '0 7px' }}
                  disabled={Boolean(syncingSkillsGh)}
                  title="Restore custom skills from GitHub"
                  onClick={() => void handleRestoreSkillsGh()}
                >
                  {syncingSkillsGh === 'restore' ? <Loader2 size={10} className="spin" /> : <CloudDownload size={10} />}
                  <span style={{ marginLeft: 3 }}>Restore</span>
                </button>
              </div>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                  fontSize: 10.5,
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                }}
                title="Let Andy automatically read & apply matching built-in skills during chat"
              >
                <input
                  type="checkbox"
                  checked={settings?.autoInstallCatalogSkills ?? true}
                  onChange={(e) => {
                    if (!settings) return;
                    void saveSettings({ ...settings, autoInstallCatalogSkills: e.target.checked });
                  }}
                />
                Auto in chat
              </label>
            </div>

            <div style={{ position: 'relative' }}>
              <Search
                size={12}
                color="var(--text-muted)"
                style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}
              />
              <input
                className="input"
                style={{ width: '100%', height: 30, fontSize: 11.5, paddingLeft: 26, paddingRight: skillQuery ? 24 : 8 }}
                placeholder={
                  builtInTotal > 0
                    ? `Search ${builtInTotal.toLocaleString()} curated built-in & custom skills (বাংলা / English)...`
                    : 'Search built-in & custom skills (বাংলা / English)...'
                }
                value={skillQuery}
                onChange={(e) => setSkillQuery(e.target.value)}
              />
              {skillQuery && (
                <button
                  type="button"
                  className="icon-btn"
                  style={{ position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)' }}
                  onClick={() => setSkillQuery('')}
                >
                  <X size={11} />
                </button>
              )}
            </div>

            <div style={{ display: 'flex', gap: 4, overflowX: 'auto', paddingBottom: 2 }}>
              <button
                type="button"
                className={`thinking-chip ${skillCategory === 'all' ? 'active-teal' : ''}`}
                style={{ whiteSpace: 'nowrap', fontSize: 10.5, height: 22, padding: '0 7px' }}
                onClick={() => setSkillCategory('all')}
              >
                All ({(builtInTotal + skills.length).toLocaleString()})
              </button>
              <button
                type="button"
                className={`thinking-chip ${skillCategory === 'custom' ? 'active-teal' : ''}`}
                style={{ whiteSpace: 'nowrap', fontSize: 10.5, height: 22, padding: '0 7px' }}
                onClick={() => setSkillCategory('custom')}
              >
                My Custom ({skills.length})
              </button>
              {builtInCategories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  className={`thinking-chip ${skillCategory === cat.id ? 'active-teal' : ''}`}
                  style={{ whiteSpace: 'nowrap', fontSize: 10.5, height: 22, padding: '0 7px' }}
                  onClick={() => setSkillCategory(cat.id)}
                >
                  {cat.id} ({cat.count})
                </button>
              ))}
            </div>

            {skillMsg && <div style={{ fontSize: 11, color: 'var(--teal)' }}>{skillMsg}</div>}
          </div>

          <div style={{ flex: 1, overflowY: 'auto', padding: 10, display: 'flex', flexDirection: 'column', gap: 7 }}>
            {editingSkill && (
              <form
                onSubmit={handleSaveSkill}
                style={{
                  padding: 10,
                  borderRadius: 10,
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--teal)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <input
                  className="input"
                  placeholder="Skill name"
                  value={editingSkill.name}
                  onChange={(e) => setEditingSkill({ ...editingSkill, name: e.target.value })}
                  autoFocus
                />
                <input
                  className="input"
                  placeholder="Short description"
                  value={editingSkill.description}
                  onChange={(e) => setEditingSkill({ ...editingSkill, description: e.target.value })}
                />
                <textarea
                  className="input"
                  style={{ height: 110, padding: 8, resize: 'vertical' }}
                  placeholder="SKILL.md instructions..."
                  value={editingSkill.content}
                  onChange={(e) => setEditingSkill({ ...editingSkill, content: e.target.value })}
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                  <button type="button" className="btn btn-sm" onClick={() => setEditingSkill(null)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary btn-sm">
                    Save Skill
                  </button>
                </div>
              </form>
            )}

            {previewSkill && (
              <div
                style={{
                  padding: 10,
                  borderRadius: 10,
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--teal)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 12.5 }}>{previewSkill.name}</div>
                    <div style={{ fontSize: 10.5, color: 'var(--teal)' }}>
                      Built-in · Ready offline {previewSkill.category ? `· ${previewSkill.category}` : ''}
                    </div>
                  </div>
                  <button type="button" className="icon-btn" onClick={() => setPreviewSkill(null)}>
                    <X size={13} />
                  </button>
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{previewSkill.description}</div>
                <pre
                  style={{
                    margin: 0,
                    padding: 8,
                    borderRadius: 7,
                    background: '#05070c',
                    color: 'var(--text-primary)',
                    fontSize: 10.5,
                    lineHeight: 1.45,
                    maxHeight: 220,
                    overflow: 'auto',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    fontFamily: 'var(--font-mono)',
                  }}
                >
                  {previewSkill.content}
                </pre>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${pinnedSlugs.has(previewSkill.slug.toLowerCase()) ? 'active' : ''}`}
                    style={
                      pinnedSlugs.has(previewSkill.slug.toLowerCase())
                        ? { borderColor: 'var(--violet)', color: 'var(--violet)', background: 'rgba(139,92,246,0.14)' }
                        : undefined
                    }
                    onClick={() =>
                      void handleTogglePinSkill({
                        slug: previewSkill.slug,
                        name: previewSkill.name,
                        category: previewSkill.category,
                      })
                    }
                  >
                    <Pin size={11} />
                    {pinnedSlugs.has(previewSkill.slug.toLowerCase()) ? 'Unpin from Chat' : 'Pin to Chat'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      setEditingSkill({
                        name: previewSkill.name,
                        description: previewSkill.description,
                        content: previewSkill.content,
                      });
                      setPreviewSkill(null);
                    }}
                  >
                    Customize Copy
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => setPreviewSkill(null)}>
                    Close
                  </button>
                </div>
              </div>
            )}

            {/* User custom skills (shown on All & My Custom tabs when matching search) */}
            {(skillCategory === 'all' || skillCategory === 'custom') &&
              skills
                .filter((sk) => {
                  const q = skillQuery.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    sk.name.toLowerCase().includes(q) ||
                    sk.slug.toLowerCase().includes(q) ||
                    sk.description.toLowerCase().includes(q)
                  );
                })
                .map((sk) => (
                  <div
                    key={sk.id}
                    className="drawer-card"
                    onClick={() => {
                      setPreviewSkill(null);
                      setEditingSkill({
                        id: sk.id,
                        name: sk.name,
                        description: sk.description,
                        content: sk.content,
                      });
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                        <input
                          type="checkbox"
                          checked={sk.enabled}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => void toggleSkill(sk.id)}
                        />
                        <span
                          style={{
                            fontWeight: 600,
                            fontSize: 12.5,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {sk.name}
                        </span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        {sk.locked && (
                          <span
                            className="badge"
                            title="Permanent skill (protected from deletion & updates)"
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 2, color: 'var(--teal)' }}
                          >
                            <Shield size={9} /> Permanent
                          </span>
                        )}
                        {sk.autoLearned ? <span className="badge">Learned</span> : <span className="badge">Custom</span>}
                        <button
                          type="button"
                          className="icon-btn"
                          title={pinnedSlugs.has(sk.slug.toLowerCase()) ? 'Unpin from this chat' : 'Pin to this chat'}
                          style={pinnedSlugs.has(sk.slug.toLowerCase()) ? { color: 'var(--violet)' } : undefined}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleTogglePinSkill({ slug: sk.slug, name: sk.name });
                          }}
                        >
                          <Pin size={12} />
                        </button>
                        <button
                          className="icon-btn"
                          title={sk.locked ? 'Permanent skill — click to force remove' : 'Delete skill'}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (sk.locked && !window.confirm(`"${sk.name}" is marked Permanent. Remove it from this PC?`)) {
                              return;
                            }
                            void deleteSkill(sk.id, Boolean(sk.locked));
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>{sk.description}</div>
                  </div>
                ))}

            {skillCategory === 'custom' && skills.length === 0 && !editingSkill && (
              <div style={{ padding: 10, color: 'var(--text-muted)', fontSize: 12 }}>
                No custom skills added yet. All <strong>{builtInTotal.toLocaleString()}</strong> built-in skills are already active under <strong>All</strong>!
              </div>
            )}

            {/* Curated built-in skills directly visible & ready offline */}
            {skillCategory !== 'custom' && (
              <>
                {builtInItems.map((item) => (
                  <div
                    key={item.slug}
                    className="drawer-card"
                    style={{ cursor: 'pointer' }}
                    onClick={() => void handleOpenBuiltInPreview(item.slug)}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <span
                        style={{
                          fontWeight: 600,
                          fontSize: 12.2,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          minWidth: 0,
                          flex: 1,
                        }}
                        title={item.name}
                      >
                        {item.name}
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{
                            height: 20,
                            fontSize: 9.5,
                            padding: '0 6px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 3,
                            borderColor: pinnedSlugs.has(item.slug.toLowerCase()) ? 'var(--violet)' : undefined,
                            color: pinnedSlugs.has(item.slug.toLowerCase()) ? 'var(--violet)' : undefined,
                            background: pinnedSlugs.has(item.slug.toLowerCase()) ? 'rgba(139,92,246,0.14)' : undefined,
                          }}
                          title={pinnedSlugs.has(item.slug.toLowerCase()) ? 'Unpin from current chat' : 'Pin skill to current chat'}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleTogglePinSkill({
                              slug: item.slug,
                              name: item.name,
                              category: item.category,
                            });
                          }}
                        >
                          <Pin size={9} />
                          {pinnedSlugs.has(item.slug.toLowerCase()) ? 'Pinned' : 'Pin'}
                        </button>
                        <span
                          className="badge"
                          style={{
                            fontSize: 9.5,
                            color: 'var(--teal)',
                            borderColor: 'rgba(45, 212, 191, 0.3)',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          Built-in • Ready
                        </span>
                      </div>
                    </div>
                    <div
                      style={{
                        fontSize: 11,
                        color: 'var(--text-secondary)',
                        marginTop: 3,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        display: '-webkit-box',
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: 'vertical',
                      }}
                    >
                      {item.description}
                    </div>
                    {item.category && (
                      <div style={{ fontSize: 9.5, color: 'var(--text-muted)', marginTop: 4 }}>
                        {item.category}
                      </div>
                    )}
                  </div>
                ))}

                {loadingBuiltIn && builtInItems.length === 0 && (
                  <div style={{ padding: 12, textAlign: 'center', color: 'var(--text-muted)', fontSize: 12 }}>
                    <Loader2 size={14} className="spin" /> Loading built-in skills...
                  </div>
                )}

                {!loadingBuiltIn && builtInItems.length === 0 && (
                  <div style={{ padding: 10, color: 'var(--text-muted)', fontSize: 12 }}>
                    No matching skills found for "{skillQuery}".
                  </div>
                )}

                {builtInItems.length < builtInFilteredTotal && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ width: '100%', marginTop: 2 }}
                    disabled={loadingBuiltIn}
                    onClick={() =>
                      void loadBuiltInPage({
                        query: skillQuery,
                        category: skillCategory,
                        offset: builtInItems.length,
                        append: true,
                      })
                    }
                  >
                    {loadingBuiltIn ? <Loader2 size={12} className="spin" /> : null}
                    Load 50 more (showing {builtInItems.length.toLocaleString()} of {builtInFilteredTotal.toLocaleString()})
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {drawerTab === 'brain' && (
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          <div
            style={{
              padding: 10,
              borderBottom: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <button
                className={`pill-btn ${settings?.autoLearnBrain ? 'active' : ''}`}
                onClick={() => void toggleAutoLearnBrain()}
                title="Automatically learn facts and skills like Hermes Agent"
              >
                <Sparkles size={12} /> Auto-Learn {settings?.autoLearnBrain ? 'ON' : 'OFF'}
              </button>
              <button
                className="btn btn-primary btn-sm"
                disabled={isReflecting}
                onClick={() => void handleReflect()}
                title="Distill reusable memories and skills from current chat"
              >
                {isReflecting ? <Loader2 size={12} className="spin" /> : <Brain size={12} />} Learn from Chat
              </button>
            </div>
            {reflectMsg && <div style={{ fontSize: 11.5, color: 'var(--teal)' }}>{reflectMsg}</div>}

            <div
              style={{
                padding: 8,
                borderRadius: 8,
                background: 'var(--bg-elevated)',
                border: '1px solid var(--border-subtle)',
                display: 'flex',
                flexDirection: 'column',
                gap: 5,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <span style={{ fontSize: 11, fontWeight: 600 }}>
                  Project ANDY.md {projectRulesExists ? '(Loaded)' : '(Not created)'}
                </span>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  style={{ height: 22, fontSize: 10.5 }}
                  disabled={savingRules}
                  onClick={async () => {
                    setSavingRules(true);
                    setRulesMsg('');
                    try {
                      const content =
                        projectRulesMd.trim() ||
                        '# Project Rules (ANDY.md)\n\n- Framework:\n- Test command:\n- Preferred style:\n- Do not touch:\n';
                      await window.anddy.workspace.saveProjectRules(content);
                      setProjectRulesMd(content);
                      setProjectRulesExists(true);
                      setRulesMsg('Saved ANDY.md');
                    } catch (err) {
                      setRulesMsg(err instanceof Error ? err.message : String(err));
                    } finally {
                      setSavingRules(false);
                    }
                  }}
                >
                  {savingRules ? <Loader2 size={11} className="spin" /> : 'Save ANDY.md'}
                </button>
              </div>
              <textarea
                className="input"
                style={{ height: 74, fontSize: 11, padding: 6, fontFamily: 'var(--font-mono)', resize: 'vertical' }}
                placeholder="Write project-specific instructions, build commands, ignored folders..."
                value={projectRulesMd}
                onChange={(e) => setProjectRulesMd(e.target.value)}
              />
              {rulesMsg && <div style={{ fontSize: 10.5, color: 'var(--teal)' }}>{rulesMsg}</div>}
            </div>

            <form onSubmit={handleAddMemory} style={{ display: 'flex', gap: 5 }}>
              <select
                className="select"
                style={{ width: 92, height: 30, fontSize: 11.5 }}
                value={memCategory}
                onChange={(e) => setMemCategory(e.target.value as MemoryCategory)}
              >
                <option value="preference">pref</option>
                <option value="environment">env</option>
                <option value="workflow">flow</option>
                <option value="lesson">lesson</option>
                <option value="fact">fact</option>
              </select>
              <input
                className="input"
                style={{ flex: 1, height: 30 }}
                placeholder={`Teach ${assistantName} a memory...`}
                value={memInput}
                onChange={(e) => setMemInput(e.target.value)}
              />
              <button type="submit" className="btn btn-sm" style={{ height: 30 }}>
                <Plus size={13} />
              </button>
            </form>

            <input
              className="input"
              style={{ height: 28, fontSize: 12 }}
              placeholder="Filter brain memories..."
              value={memSearch}
              onChange={(e) => setMemSearch(e.target.value)}
            />

            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              {(['preference', 'environment', 'workflow', 'lesson', 'fact'] as const).map((cat) => {
                const count = memories.filter((m) => m.category === cat).length;
                return (
                  <button
                    key={cat}
                    type="button"
                    className={`pill-btn ${memSearch === cat ? 'active' : ''}`}
                    style={{ height: 20, fontSize: 10.5 }}
                    onClick={() => setMemSearch((prev) => (prev === cat ? '' : cat))}
                  >
                    {cat}: {count}
                  </button>
                );
              })}
            </div>

            <div
              style={{
                padding: 8,
                borderRadius: 8,
                background: 'var(--bg-elevated)',
                border: '1px solid var(--border-subtle)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <span style={{ fontSize: 11, fontWeight: 600 }}>
                  RAG Knowledge Base ({ragStats?.totalDocuments ?? 0} docs · {ragStats?.totalChunks ?? 0} chunks)
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ height: 22, fontSize: 10.5 }}
                  disabled={ragIndexing}
                  onClick={async () => {
                    setRagIndexing(true);
                    try {
                      setRagStats(await window.anddy.rag.rebuild());
                    } finally {
                      setRagIndexing(false);
                    }
                  }}
                >
                  {ragIndexing ? <Loader2 size={10} className="spin" /> : <RefreshCw size={10} />} Index Docs
                </button>
              </div>
              <div style={{ display: 'flex', gap: 5 }}>
                <input
                  className="input"
                  style={{ flex: 1, height: 26, fontSize: 11.5 }}
                  placeholder="Query indexed PDFs, DOCX, Notes & Code..."
                  value={ragQuery}
                  onChange={(e) => setRagQuery(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ height: 26 }}
                  onClick={async () => {
                    if (!ragQuery.trim()) return;
                    setRagHits(await window.anddy.rag.query(ragQuery.trim()));
                  }}
                >
                  <Search size={11} />
                </button>
              </div>
              {ragHits.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 140, overflowY: 'auto' }}>
                  {ragHits.map((h, i) => (
                    <div
                      key={`${h.relativePath}-${h.chunkIndex}-${i}`}
                      style={{ fontSize: 10.5, padding: 5, borderRadius: 6, background: 'var(--bg-app)' }}
                    >
                      <div style={{ fontWeight: 600, color: 'var(--teal)' }}>
                        {h.relativePath} (score {h.score})
                      </div>
                      <div style={{ color: 'var(--text-secondary)' }}>{h.snippet.slice(0, 140)}...</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div style={{ flex: 1, overflowY: 'auto', padding: 10, display: 'flex', flexDirection: 'column', gap: 7 }}>
            {filteredMemories.length === 0 && (
              <div style={{ padding: 10, color: 'var(--text-muted)', fontSize: 12 }}>
                Hermes Brain (<code>MEMORY.md</code>) is ready. As you chat or click <strong>Learn from Chat</strong>,
                {assistantName} saves facts, preferences, and reusable skills automatically.
              </div>
            )}
            {filteredMemories.map((m) => (
              <div key={m.id} className="drawer-card" style={{ cursor: 'default' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                  <span className="badge" style={{ color: 'var(--teal)' }}>
                    {m.category}
                  </span>
                  <button className="icon-btn" onClick={() => void deleteMemory(m.id)}>
                    <Trash2 size={12} />
                  </button>
                </div>
                <div style={{ fontSize: 12.2 }}>{m.content}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {drawerTab === 'terminal' && (
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          <div style={{ padding: '6px 10px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, borderBottom: '1px solid var(--border-subtle)' }}>
            <div style={{ display: 'flex', gap: 4 }}>
              <button
                className={`pill-btn ${termMode === 'pty' ? 'active' : ''}`}
                style={{ height: 22, fontSize: 11 }}
                onClick={() => setTermMode('pty')}
              >
                Interactive PTY
              </button>
              <button
                className={`pill-btn ${termMode === 'quick' ? 'active' : ''}`}
                style={{ height: 22, fontSize: 11 }}
                onClick={() => setTermMode('quick')}
              >
                Command Logs
              </button>
              <button
                className={`pill-btn ${termMode === 'bg' ? 'active' : ''}`}
                style={{ height: 22, fontSize: 11 }}
                onClick={() => setTermMode('bg')}
              >
                Bg Tasks
                {bgTasks.filter((t) => t.status === 'running').length > 0 && (
                  <span className="badge" style={{ marginLeft: 4 }}>
                    {bgTasks.filter((t) => t.status === 'running').length}
                  </span>
                )}
              </button>
            </div>
            <span style={{ fontSize: 10.5, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {termCwd || settings?.workingDirectory}
            </span>
          </div>
          {termMode === 'pty' ? (
            <XtermTerminalPanel />
          ) : termMode === 'bg' ? (
            <>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const cmd = bgCmd.trim();
                  if (!cmd) return;
                  const created = await window.anddy.bgTasks.start(cmd, bgLabel.trim() || undefined);
                  setBgCmd('');
                  setBgLabel('');
                  setBgExpandedId(created.id);
                }}
                style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 6, borderBottom: '1px solid var(--border-subtle)' }}
              >
                <input
                  className="input"
                  style={{ fontSize: 11.5 }}
                  placeholder="Optional label (e.g. Dev Server)"
                  value={bgLabel}
                  onChange={(e) => setBgLabel(e.target.value)}
                />
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="input"
                    style={{ flex: 1, fontFamily: 'var(--font-mono)', fontSize: 11.5 }}
                    placeholder="Background PowerShell command..."
                    value={bgCmd}
                    onChange={(e) => setBgCmd(e.target.value)}
                  />
                  <button type="submit" className="btn btn-primary btn-sm" disabled={!bgCmd.trim()}>
                    <Play size={12} /> Start
                  </button>
                  {bgTasks.some((t) => t.status !== 'running') && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      title="Clear completed, failed, and killed tasks"
                      onClick={() => {
                        void window.anddy.bgTasks.clearFinished().then(setBgTasks);
                      }}
                    >
                      Clear Done
                    </button>
                  )}
                </div>
              </form>
              <div className="drawer-list">
                {bgTasks.length === 0 && (
                  <div style={{ padding: 12, fontSize: 12, color: 'var(--text-muted)' }}>
                    No background tasks yet. Start a dev server or long command above (or let {assistantName} run one).
                  </div>
                )}
                {bgTasks.map((t) => {
                  const isExp = bgExpandedId === t.id;
                  const statusColor =
                    t.status === 'running'
                      ? 'var(--teal)'
                      : t.status === 'completed'
                        ? 'var(--success)'
                        : t.status === 'killed'
                          ? 'var(--warning)'
                          : 'var(--danger)';
                  return (
                    <div key={t.id} className="drawer-card" style={{ cursor: 'default' }}>
                      <div
                        style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, cursor: 'pointer' }}
                        onClick={() => setBgExpandedId(isExp ? null : t.id)}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {t.label}
                          </div>
                          <code style={{ fontSize: 10.5, color: 'var(--text-muted)', display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {t.command}
                          </code>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                          <span className="badge" style={{ color: statusColor, fontSize: 10 }}>
                            {t.status}
                            {typeof t.exitCode === 'number' ? ` (${t.exitCode})` : ''}
                          </span>
                          {t.status === 'running' && (
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              style={{ padding: '2px 6px', fontSize: 10.5 }}
                              title="Kill task"
                              onClick={(e) => {
                                e.stopPropagation();
                                void window.anddy.bgTasks.kill(t.id);
                              }}
                            >
                              <Square size={10} /> Kill
                            </button>
                          )}
                        </div>
                      </div>
                      {isExp && (
                        <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <pre
                            style={{
                              margin: 0,
                              padding: 6,
                              borderRadius: 6,
                              background: 'var(--bg-app)',
                              fontSize: 10.5,
                              fontFamily: 'var(--font-mono)',
                              whiteSpace: 'pre-wrap',
                              wordBreak: 'break-word',
                              color: 'var(--text-secondary)',
                              maxHeight: 200,
                              overflowY: 'auto',
                            }}
                          >
                            {t.outputTail || '(no output yet)'}
                          </pre>
                          {t.status === 'running' && (
                            <form
                              onSubmit={async (e) => {
                                e.preventDefault();
                                const val = bgInputs[t.id] ?? '';
                                if (!val.trim()) return;
                                await window.anddy.bgTasks.sendInput(t.id, val);
                                setBgInputs((prev) => ({ ...prev, [t.id]: '' }));
                              }}
                              style={{ display: 'flex', gap: 5 }}
                            >
                              <input
                                className="input"
                                style={{ flex: 1, height: 26, fontSize: 11, fontFamily: 'var(--font-mono)' }}
                                placeholder="Send stdin input..."
                                value={bgInputs[t.id] ?? ''}
                                onChange={(e) => setBgInputs((prev) => ({ ...prev, [t.id]: e.target.value }))}
                              />
                              <button type="submit" className="btn btn-sm" style={{ height: 26, fontSize: 11 }}>
                                Send
                              </button>
                            </form>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const cmd = termCmd.trim();
                  if (!cmd || termRunning) return;
                  setTermRunning(true);
                  setTermLive('');
                  setTermCmd('');
                  try {
                    const res = await window.anddy.workspace.runTerminal(cmd);
                    if (res.cwd) setTermCwd(res.cwd);
                    setTermLogs((prev) => [{ cmd, exitCode: res.exitCode, output: res.output }, ...prev].slice(0, 25));
                  } finally {
                    setTermRunning(false);
                    setTermLive('');
                  }
                }}
                style={{ padding: 10, display: 'flex', gap: 6, borderBottom: '1px solid var(--border-subtle)' }}
              >
                <input
                  className="input"
                  style={{ flex: 1, fontFamily: 'var(--font-mono)', fontSize: 12 }}
                  placeholder="PowerShell command or cd folder..."
                  value={termCmd}
                  onChange={(e) => setTermCmd(e.target.value)}
                />
                {termRunning ? (
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => void window.anddy.workspace.killTerminal()}
                    title="Stop running command"
                  >
                    <Square size={12} />
                  </button>
                ) : (
                  <button type="submit" className="btn btn-primary btn-sm" disabled={!termCmd.trim()}>
                    <Play size={12} />
                  </button>
                )}
              </form>
              <div className="drawer-list">
                {termRunning && (
                  <div className="drawer-card" style={{ cursor: 'default', borderColor: 'var(--teal)' }}>
                    <div style={{ fontSize: 11, color: 'var(--teal)', marginBottom: 4 }}>Running...</div>
                    <pre style={{ margin: 0, fontSize: 11, fontFamily: 'var(--font-mono)', whiteSpace: 'pre-wrap' }}>
                      {termLive || '(waiting for output...)'}
                    </pre>
                  </div>
                )}
                {!termRunning && termLogs.length === 0 && (
                  <div style={{ padding: 12, fontSize: 12, color: 'var(--text-muted)' }}>
                    Run any PowerShell command (<code>cd</code> persists across commands) inside your Project Folder.
                  </div>
                )}
            {termLogs.map((item, idx) => (
              <div key={idx} className="drawer-card" style={{ cursor: 'default' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginBottom: 4 }}>
                  <code style={{ color: 'var(--teal)' }}>$ {item.cmd}</code>
                  <span style={{ color: item.exitCode === 0 ? 'var(--success)' : 'var(--danger)' }}>
                    exit {item.exitCode}
                  </span>
                </div>
                <pre
                  style={{
                    margin: 0,
                    fontSize: 11,
                    fontFamily: 'var(--font-mono)',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    color: 'var(--text-secondary)',
                    maxHeight: 200,
                    overflowY: 'auto',
                  }}
                >
                  {item.output}
                </pre>
              </div>
            ))}
          </div>
          </>
          )}
        </div>
      )}

      {drawerTab === 'remote' && <RemoteCompanionPanel />}

      {drawerTab === 'preview' && (
        <InAppBrowserPane
          assistantName={assistantName}
          initialUrl={browserUrl}
          onUrlChange={setBrowserUrl}
          artifacts={artifacts}
          onSaveSkill={async (sk) => saveSkill(sk)}
          onSaveNote={async (n) => saveNote(n)}
          onSendPrompt={async (p) => sendMessage(p)}
        />
      )}

      {drawerTab === 'monitor' && (
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflowY: 'auto' }}>
          <form
            onSubmit={handleAddMonitor}
            style={{
              padding: 10,
              borderBottom: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)' }}>Site Monitors</div>
            <input
              className="input"
              style={{ height: 28 }}
              placeholder="Monitor name (e.g. My API)"
              value={monName}
              onChange={(e) => setMonName(e.target.value)}
            />
            <input
              className="input"
              style={{ height: 28 }}
              placeholder="https://example.com"
              value={monUrl}
              onChange={(e) => setMonUrl(e.target.value)}
            />
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                className="input"
                style={{ width: 64, height: 28 }}
                type="number"
                min="1"
                value={monInterval}
                onChange={(e) => setMonInterval(e.target.value)}
                title="Interval in minutes"
              />
              <input
                className="input"
                style={{ flex: 1, height: 28 }}
                placeholder="Keyword (optional)"
                value={monKeyword}
                onChange={(e) => setMonKeyword(e.target.value)}
              />
              <button type="submit" className="btn btn-primary btn-sm" style={{ height: 28 }}>
                <Plus size={13} />
              </button>
            </div>
          </form>

          <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 7 }}>
            {monitors.map((mon) => {
              const stateColor =
                mon.state === 'ok'
                  ? 'var(--success)'
                  : mon.state === 'changed'
                    ? 'var(--warning)'
                    : mon.state === 'down'
                      ? 'var(--danger)'
                      : 'var(--text-muted)';
              return (
                <div key={mon.id} className="drawer-card" style={{ cursor: 'default' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                      <input type="checkbox" checked={mon.enabled} onChange={() => void toggleMonitor(mon.id)} />
                      <span style={{ fontWeight: 600, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {mon.name}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                      <span className="badge" style={{ color: stateColor, textTransform: 'uppercase' }}>
                        {mon.state}
                      </span>
                      <button
                        className="icon-btn"
                        title="Check Now"
                        onClick={() => {
                          setCheckingId(mon.id);
                          void checkMonitorNow(mon.id).finally(() => setCheckingId(null));
                        }}
                      >
                        <RefreshCw size={12} className={checkingId === mon.id ? 'spin' : ''} />
                      </button>
                      <button className="icon-btn" onClick={() => void deleteMonitor(mon.id)}>
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>
                    {mon.url} · every {mon.intervalMinutes}m
                  </div>
                  {mon.lastChangeSummary && (
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 3 }}>
                      {mon.lastChangeSummary}
                      {typeof mon.lastLatencyMs === 'number' ? ` (${mon.lastLatencyMs} ms)` : ''}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <form
            onSubmit={handleAddAutomation}
            style={{
              padding: 10,
              borderTop: '1px solid var(--border-subtle)',
              borderBottom: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 5 }}>
              <Clock size={12} color="var(--violet)" /> Scheduled Automations
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                className="input"
                style={{ flex: 1, height: 28 }}
                placeholder="Automation name"
                value={autoName}
                onChange={(e) => setAutoName(e.target.value)}
              />
              <select
                className="select"
                style={{ height: 28, fontSize: 11.5 }}
                value={autoKind}
                onChange={(e) => setAutoKind(e.target.value as 'interval' | 'cron' | 'once')}
              >
                <option value="interval">Interval</option>
                <option value="cron">Cron</option>
                <option value="once">One-Shot</option>
              </select>
            </div>
            {autoKind === 'interval' ? (
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Every</span>
                <input
                  className="input"
                  style={{ width: 68, height: 26 }}
                  type="number"
                  min="1"
                  value={autoInterval}
                  onChange={(e) => setAutoInterval(e.target.value)}
                  title="Run every N minutes"
                />
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>minutes</span>
              </div>
            ) : autoKind === 'cron' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <input
                  className="input"
                  style={{ height: 26, fontFamily: 'var(--font-mono)', fontSize: 11.5 }}
                  placeholder="0 9 * * * (min hour dom mon dow)"
                  value={autoCron}
                  onChange={(e) => setAutoCron(e.target.value)}
                />
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                  {[
                    ['Hourly', '0 * * * *'],
                    ['Daily 9 AM', '0 9 * * *'],
                    ['Weekdays 9 AM', '0 9 * * 1-5'],
                  ].map(([lbl, expr]) => (
                    <button
                      key={lbl}
                      type="button"
                      className="pill-btn"
                      style={{ height: 20, fontSize: 10 }}
                      onClick={() => setAutoCron(expr)}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <input
                className="input"
                type="datetime-local"
                style={{ height: 26, fontSize: 11.5 }}
                value={autoRunAt}
                onChange={(e) => setAutoRunAt(e.target.value)}
                title="Run once at this local date/time (defaults to 10 min from now)"
              />
            )}
            {autoError && <div style={{ fontSize: 11, color: '#fca5a5' }}>{autoError}</div>}
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                className="input"
                style={{ flex: 1, height: 28 }}
                placeholder="Prompt to run automatically..."
                value={autoPrompt}
                onChange={(e) => setAutoPrompt(e.target.value)}
              />
              <button type="submit" className="btn btn-primary btn-sm" style={{ height: 28 }}>
                <Plus size={13} />
              </button>
            </div>
          </form>

          <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 7 }}>
            {automations.map((job) => (
              <div key={job.id} className="drawer-card" style={{ cursor: 'default' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    <input type="checkbox" checked={job.enabled} onChange={() => void toggleAutomation(job.id)} />
                    <span style={{ fontWeight: 600, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {job.name}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 3 }}>
                    <button className="icon-btn" title="Run Now" onClick={() => void runAutomationNow(job.id)}>
                      <Play size={12} />
                    </button>
                    <button className="icon-btn" onClick={() => void deleteAutomation(job.id)}>
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>
                  {job.scheduleKind === 'cron' && job.cronExpression
                    ? `Cron: ${job.cronExpression}`
                    : job.scheduleKind === 'once' && job.runAt
                      ? `Once: ${new Date(job.runAt).toLocaleString()}`
                      : `Every ${job.intervalMinutes}m`}{' '}
                  · {job.prompt}
                </div>
                {job.lastSummary && (
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 3 }}>{job.lastSummary}</div>
                )}
              </div>
            ))}
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!trgPrompt.trim()) return;
              await addTrigger({
                name: trgName.trim() || `On ${trgKind}`,
                kind: trgKind,
                pattern: trgPattern.trim() || undefined,
                prompt: trgPrompt.trim(),
              });
              setTrgName('');
              setTrgPrompt('');
            }}
            style={{
              padding: 10,
              borderTop: '1px solid var(--border-subtle)',
              borderBottom: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 5 }}>
              <Zap size={12} color="var(--teal)" /> Event-Driven Watchers
            </div>
            <div style={{ display: 'flex', gap: 5 }}>
              <select
                className="select"
                style={{ flex: 1, height: 28, fontSize: 11.5 }}
                value={trgKind}
                onChange={(e) => setTrgKind(e.target.value as EventTriggerKind)}
              >
                <option value="file_change">On File Save</option>
                <option value="monitor_down">On Monitor Down</option>
                <option value="clipboard_error">On Clipboard Error</option>
              </select>
              {trgKind !== 'clipboard_error' && (
                <input
                  className="input"
                  style={{ width: 90, height: 28, fontSize: 11.5 }}
                  placeholder="Match (.ts)"
                  value={trgPattern}
                  onChange={(e) => setTrgPattern(e.target.value)}
                />
              )}
            </div>
            <div style={{ display: 'flex', gap: 5 }}>
              <input
                className="input"
                style={{ flex: 1, height: 28 }}
                placeholder="Rule name (e.g. Auto test on save)"
                value={trgName}
                onChange={(e) => setTrgName(e.target.value)}
              />
            </div>
            <div style={{ display: 'flex', gap: 5 }}>
              <input
                className="input"
                style={{ flex: 1, height: 28 }}
                placeholder="Prompt to run when event fires..."
                value={trgPrompt}
                onChange={(e) => setTrgPrompt(e.target.value)}
              />
              <button type="submit" className="btn btn-primary btn-sm" style={{ height: 28 }}>
                <Plus size={13} />
              </button>
            </div>
          </form>

          <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 7 }}>
            {triggers.map((tr) => (
              <div key={tr.id} className="drawer-card" style={{ cursor: 'default' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    <input type="checkbox" checked={tr.enabled} onChange={() => void toggleTrigger(tr.id)} />
                    <span style={{ fontWeight: 600, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {tr.name}
                    </span>
                  </div>
                  <button className="icon-btn" onClick={() => void deleteTrigger(tr.id)}>
                    <Trash2 size={12} />
                  </button>
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>
                  {tr.kind}{tr.pattern ? ` (${tr.pattern})` : ''} · {tr.prompt}
                </div>
                {tr.lastResult && (
                  <div style={{ fontSize: 11, color: 'var(--teal)', marginTop: 3 }}>{tr.lastResult}</div>
                )}
              </div>
            ))}
          </div>

          <div style={{ padding: '10px 10px 0', borderTop: '1px solid var(--border-subtle)', fontSize: 12, fontWeight: 600 }}>
            Visual Automation Chains
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!wfName.trim()) return;
              const steps: WorkflowStep[] = [];
              if (wfStep1Val.trim() || wfStep1Kind === 'notify_desktop' || wfStep1Kind === 'notify_telegram') {
                steps.push({ id: `s1_${Date.now()}`, kind: wfStep1Kind, value: wfStep1Val.trim() });
              }
              if (wfStep2Val.trim() || wfStep2Kind === 'notify_desktop' || wfStep2Kind === 'notify_telegram') {
                steps.push({ id: `s2_${Date.now()}`, kind: wfStep2Kind, value: wfStep2Val.trim() });
              }
              if (steps.length === 0) return;
              await saveWorkflow({
                name: wfName.trim(),
                enabled: true,
                trigger: { kind: wfTriggerKind, value: wfTriggerVal.trim() || undefined },
                steps,
              });
              setWfName('');
              setWfTriggerVal('');
              setWfStep1Val('');
              setWfStep2Val('');
            }}
            style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 6, borderBottom: '1px solid var(--border-subtle)' }}
          >
            <input
              className="input"
              style={{ height: 28, fontSize: 11.5 }}
              placeholder="Chain name (e.g. Site Down Alert)"
              value={wfName}
              onChange={(e) => setWfName(e.target.value)}
            />
            <div style={{ display: 'flex', gap: 5 }}>
              <select
                className="select"
                style={{ width: 118, height: 28, fontSize: 11 }}
                value={wfTriggerKind}
                onChange={(e) => setWfTriggerKind(e.target.value as WorkflowTriggerKind)}
              >
                <option value="manual">Manual</option>
                <option value="schedule">Every N min</option>
                <option value="monitor_down">Monitor down</option>
                <option value="file_change">File change</option>
              </select>
              <input
                className="input"
                style={{ flex: 1, height: 28, fontSize: 11 }}
                placeholder={wfTriggerKind === 'schedule' ? '60' : 'Optional filter...'}
                value={wfTriggerVal}
                onChange={(e) => setWfTriggerVal(e.target.value)}
              />
            </div>
            <div style={{ display: 'flex', gap: 5 }}>
              <select
                className="select"
                style={{ width: 118, height: 28, fontSize: 11 }}
                value={wfStep1Kind}
                onChange={(e) => setWfStep1Kind(e.target.value as WorkflowStepKind)}
              >
                <option value="check_site">1. Check URL</option>
                <option value="run_prompt">1. AI Prompt</option>
                <option value="notify_desktop">1. Desktop Note</option>
                <option value="notify_telegram">1. Telegram</option>
              </select>
              <input
                className="input"
                style={{ flex: 1, height: 28, fontSize: 11 }}
                placeholder="URL / prompt / message ({{prev}})"
                value={wfStep1Val}
                onChange={(e) => setWfStep1Val(e.target.value)}
              />
            </div>
            <div style={{ display: 'flex', gap: 5 }}>
              <select
                className="select"
                style={{ width: 118, height: 28, fontSize: 11 }}
                value={wfStep2Kind}
                onChange={(e) => setWfStep2Kind(e.target.value as WorkflowStepKind)}
              >
                <option value="notify_desktop">2. Desktop Note</option>
                <option value="notify_telegram">2. Telegram</option>
                <option value="run_prompt">2. AI Prompt</option>
                <option value="check_site">2. Check URL</option>
              </select>
              <input
                className="input"
                style={{ flex: 1, height: 28, fontSize: 11 }}
                placeholder="Optional step 2 value"
                value={wfStep2Val}
                onChange={(e) => setWfStep2Val(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primary btn-sm" style={{ height: 28 }}>
              <Plus size={12} /> Save Workflow Chain
            </button>
          </form>
          <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 7 }}>
            {workflows.map((wf) => (
              <div key={wf.id} className="drawer-card" style={{ cursor: 'default' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    <input type="checkbox" checked={wf.enabled} onChange={() => void toggleWorkflow(wf.id)} />
                    <span style={{ fontWeight: 600, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {wf.name}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button className="icon-btn" title="Run now" onClick={() => void runWorkflowNow(wf.id)}>
                      <Play size={12} />
                    </button>
                    <button className="icon-btn" title="Delete" onClick={() => void deleteWorkflow(wf.id)}>
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>
                  {wf.trigger.kind}{wf.trigger.value ? ` (${wf.trigger.value})` : ''} → {wf.steps.map((s) => s.kind).join(' → ')}
                </div>
                {wf.lastSummary && (
                  <div style={{ fontSize: 10.5, color: wf.lastStatus === 'error' ? '#f87171' : 'var(--teal)', marginTop: 3 }}>
                    {wf.lastSummary}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {drawerTab === 'models' && (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <div style={{ padding: 10, borderBottom: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 7 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span style={{ fontSize: 12, fontWeight: 600 }}>
                Connected Models ({settings?.modelPool?.length ?? 0} synced)
              </span>
              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ height: 24, fontSize: 11 }}
                  disabled={testingPoolSide || syncingPoolSide || (settings?.modelPool?.length ?? 0) === 0}
                  title="Ping models in pool to verify which ones are live right now"
                  onClick={async () => {
                    if (!settings) return;
                    setTestingPoolSide(true);
                    setPoolSideMsg('Probing live status & latency...');
                    try {
                      const res = await window.anddy.llm.testModelPool(24);
                      if (res.ok) {
                        const updated = await window.anddy.settings.get();
                        await saveSettings(updated);
                        setPoolSideMsg(`${res.liveCount}/${res.checkedCount} live`);
                      } else {
                        setPoolSideMsg(res.error || 'Health check failed');
                      }
                    } finally {
                      setTestingPoolSide(false);
                    }
                  }}
                >
                  {testingPoolSide ? <Loader2 size={11} className="spin" /> : <Activity size={11} />} Test
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  style={{ height: 24, fontSize: 11 }}
                  disabled={syncingPoolSide || testingPoolSide || !settings}
                  onClick={async () => {
                    if (!settings) return;
                    const activeProf = settings.profiles.find((p) => p.id === settings.activeProfileId) ?? settings.profiles[0];
                    if (!activeProf) return;
                    setSyncingPoolSide(true);
                    setPoolSideMsg('');
                    try {
                      const res = await window.anddy.llm.syncModelPool(activeProf);
                      if (res.ok) {
                        const updated = await window.anddy.settings.get();
                        await saveSettings(updated);
                        setPoolSideMsg(`Synced ${res.entries.length} models from ${activeProf.name}`);
                      } else {
                        setPoolSideMsg(res.error || 'Sync failed');
                      }
                    } finally {
                      setSyncingPoolSide(false);
                    }
                  }}
                >
                  {syncingPoolSide ? <Loader2 size={11} className="spin" /> : <RefreshCw size={11} />} Sync
                </button>
              </div>
            </div>
            {poolSideMsg && <div style={{ fontSize: 11, color: 'var(--teal)' }}>{poolSideMsg}</div>}
            <input
              className="input"
              style={{ height: 28, fontSize: 12 }}
              placeholder="Search models or capabilities..."
              value={poolSearch}
              onChange={(e) => setPoolSearch(e.target.value)}
            />
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              {(['all', 'reasoning', 'coder', 'vision', 'fast', 'general', 'image', 'embed'] as const).map((r) => {
                const count =
                  r === 'all'
                    ? (settings?.modelPool?.length ?? 0)
                    : (settings?.modelPool ?? []).filter((m) => m.role === r).length;
                if (r !== 'all' && count === 0) return null;
                return (
                  <button
                    key={r}
                    type="button"
                    className={`pill-btn ${poolRoleFilter === r ? 'active' : ''}`}
                    style={{ height: 20, fontSize: 10.5, textTransform: 'capitalize' }}
                    onClick={() => setPoolRoleFilter(r)}
                  >
                    {r}: {count}
                  </button>
                );
              })}
            </div>
          </div>

          <div style={{ flex: 1, overflowY: 'auto', padding: 10, display: 'flex', flexDirection: 'column', gap: 7 }}>
            {(settings?.modelPool ?? []).length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: 6 }}>
                Click <strong>Sync Pool</strong> above (or in Settings → API Models) to load all models and their capabilities from your API key.
              </div>
            ) : (
              (settings?.modelPool ?? [])
                .filter((m) => poolRoleFilter === 'all' || m.role === poolRoleFilter)
                .filter((m) => {
                  const q = poolSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    m.id.toLowerCase().includes(q) ||
                    m.role.toLowerCase().includes(q) ||
                    (m.capabilities ?? []).some((c) => c.toLowerCase().includes(q)) ||
                    (m.description ?? '').toLowerCase().includes(q)
                  );
                })
                .slice(0, 120)
                .map((m) => {
                  const activeProf = settings?.profiles.find((p) => p.id === settings.activeProfileId);
                  const isActive =
                    activeProf?.model.toLowerCase() === m.id.toLowerCase() &&
                    activeProf?.baseUrl.trim().toLowerCase() === m.baseUrl.trim().toLowerCase();
                  const isChat = m.role !== 'embed' && m.role !== 'image';
                  const priorityIds = settings?.modelPriorityIds ?? [];
                  const priorityIdx = priorityIds.indexOf(m.id);
                  const isRagSelected = settings?.ragEmbeddingModel === m.id;
                  const ctxLabel = m.contextWindow
                    ? m.contextWindow >= 1_000_000
                      ? `${Math.round(m.contextWindow / 1_000_000)}M ctx`
                      : `${Math.round(m.contextWindow / 1000)}k ctx`
                    : '';
                  const stat = poolTelemetry.find((t) => t.model.toLowerCase() === m.id.toLowerCase());
                  const healthBadge =
                    m.healthStatus === 'live'
                      ? { label: `LIVE ${m.latencyMs ? `${m.latencyMs}ms` : ''}`.trim(), color: 'var(--success)' }
                      : m.healthStatus === 'rate_limited'
                        ? { label: '429 LIMIT', color: '#fcd34d' }
                        : m.healthStatus === 'no_access'
                          ? { label: 'NO ACCESS', color: 'var(--danger)' }
                          : m.healthStatus === 'error'
                            ? { label: 'ERR', color: 'var(--danger)' }
                            : null;
                  const togglePriority = () => {
                    if (!settings) return;
                    const next =
                      priorityIdx !== -1
                        ? priorityIds.filter((id) => id !== m.id)
                        : [...priorityIds, m.id];
                    void saveSettings({ ...settings, modelPriorityIds: next });
                  };
                  return (
                    <div
                      key={`${m.baseUrl}|${m.id}`}
                      className="drawer-card"
                      style={{ cursor: 'default', borderColor: isActive ? 'var(--teal)' : undefined }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                        <span style={{ fontWeight: 600, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={m.id}>
                          {priorityIdx !== -1 ? `#${priorityIdx + 1} ` : ''}
                          {m.id.split('/').pop() || m.id}
                        </span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                          {isChat && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              style={{ height: 21, fontSize: 10, padding: '0 5px', color: priorityIdx !== -1 ? 'var(--teal)' : undefined }}
                              title={priorityIdx !== -1 ? 'Remove from failover priority chain' : 'Pin to failover priority chain'}
                              onClick={togglePriority}
                            >
                              {priorityIdx !== -1 ? `#${priorityIdx + 1}` : 'Pin'}
                            </button>
                          )}
                          {isActive ? (
                            <span className="badge" style={{ color: 'var(--teal)' }}>Active</span>
                          ) : isChat ? (
                            <button
                              type="button"
                              className="btn btn-sm"
                              style={{ height: 21, fontSize: 10.5 }}
                              onClick={() => void usePoolModel(m)}
                            >
                              Use
                            </button>
                          ) : m.role === 'embed' ? (
                            <button
                              type="button"
                              className={`btn btn-sm ${isRagSelected ? 'btn-primary' : ''}`}
                              style={{ height: 21, fontSize: 10 }}
                              onClick={() => {
                                if (settings) void saveSettings({ ...settings, ragEmbeddingModel: isRagSelected ? '' : m.id });
                              }}
                            >
                              {isRagSelected ? 'RAG ✓' : 'Use RAG'}
                            </button>
                          ) : (
                            <span className="badge">{m.role}</span>
                          )}
                        </div>
                      </div>
                      <div style={{ fontSize: 10.5, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: 2 }}>
                        {m.id}
                      </div>
                      {m.description && (
                        <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 4 }}>{m.description}</div>
                      )}
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 5 }}>
                        <span className="badge" style={{ color: 'var(--teal)', textTransform: 'capitalize' }}>
                          {m.role}
                        </span>
                        {healthBadge && (
                          <span className="badge" style={{ color: healthBadge.color }} title={m.healthError}>
                            {healthBadge.label}
                          </span>
                        )}
                        {ctxLabel && <span className="badge">{ctxLabel}</span>}
                        {(m.capabilities ?? []).map((cap) => (
                          <span key={cap} className="badge">
                            {cap}
                          </span>
                        ))}
                      </div>
                      {stat && (
                        <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 4 }}>
                          {stat.calls} calls · {stat.avgLatencyMs}ms avg · {stat.errors} err · {Math.round((stat.totalPromptTokens + stat.totalCompletionTokens) / 1000)}k tok
                        </div>
                      )}
                    </div>
                  );
                })
            )}
          </div>
        </div>
      )}

      {drawerTab === 'git' && (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, overflowY: 'auto', padding: 10, gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <div style={{ fontSize: 12, fontWeight: 600 }}>
              GitHub Sync ({gitStatus?.branch || 'main'})
            </div>
            <button className="btn btn-sm" onClick={() => void refreshGit()} disabled={gitLoading}>
              <RefreshCw size={12} className={gitLoading ? 'spin' : undefined} /> Refresh
            </button>
          </div>

          <div style={{ fontSize: 11, color: 'var(--text-muted)', wordBreak: 'break-all' }}>
            Folder: {gitStatus?.workingDirectory || settings?.workingDirectory}
          </div>

          <div
            style={{
              padding: 8,
              borderRadius: 8,
              border: `1px solid ${sandboxStatus?.active ? 'var(--teal)' : 'var(--border-subtle)'}`,
              background: 'var(--bg-elevated)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span style={{ fontSize: 11.5, fontWeight: 600 }}>
                Git Branch Sandbox {sandboxStatus?.active ? '(ACTIVE)' : ''}
              </span>
              {sandboxStatus?.active && (
                <span style={{ fontSize: 10.5, color: 'var(--teal)' }}>
                  {sandboxStatus.sandboxBranch}
                </span>
              )}
            </div>
            <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
              {sandboxStatus?.active
                ? `Base: ${sandboxStatus.baseBranch} · Changed: ${sandboxStatus.changedFilesCount} file(s)`
                : sandboxStatus?.isGitRepo
                  ? 'Isolate risky agent edits on a temporary branch before merging.'
                  : 'Initialize Git in this folder to use Branch Sandbox.'}
            </div>
            {sandboxStatus?.isGitRepo && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {!sandboxStatus.active ? (
                  <button
                    className="btn btn-sm"
                    disabled={sandboxBusy}
                    onClick={async () => {
                      setSandboxBusy(true);
                      try {
                        const res = await window.anddy.git.sandboxStart('agent');
                        setSandboxStatus(res.status);
                        setGitMsg(res.message);
                        await refreshGit();
                      } finally {
                        setSandboxBusy(false);
                      }
                    }}
                  >
                    <GitBranch size={12} /> Start Sandbox Branch
                  </button>
                ) : (
                  <>
                    <button
                      className="btn btn-primary btn-sm"
                      disabled={sandboxBusy}
                      onClick={async () => {
                        setSandboxBusy(true);
                        try {
                          const res = await window.anddy.git.sandboxMerge();
                          setSandboxStatus(res.status);
                          setGitMsg(res.message);
                          await refreshGit();
                        } finally {
                          setSandboxBusy(false);
                        }
                      }}
                    >
                      Merge to {sandboxStatus.baseBranch}
                    </button>
                    <button
                      className="btn btn-sm"
                      disabled={sandboxBusy}
                      onClick={async () => {
                        setSandboxBusy(true);
                        try {
                          const res = await window.anddy.git.sandboxDiscard();
                          setSandboxStatus(res.status);
                          setGitMsg(res.message);
                          await refreshGit();
                        } finally {
                          setSandboxBusy(false);
                        }
                      }}
                    >
                      Discard Changes
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <input
              className="input"
              style={{ height: 30, fontSize: 12 }}
              placeholder="owner/repo (e.g. prantosarker222/Andy)"
              value={gitRepoSlug}
              onChange={(e) => setGitRepoSlug(e.target.value)}
            />
            <input
              className="input"
              type="password"
              style={{ height: 30, fontSize: 12 }}
              placeholder={gitStatus?.hasPat ? 'GitHub PAT saved (leave blank to reuse)' : 'GitHub Personal Access Token (PAT)'}
              value={gitPat}
              onChange={(e) => setGitPat(e.target.value)}
            />
            <input
              className="input"
              style={{ height: 30, fontSize: 12 }}
              placeholder="Commit message..."
              value={gitCommitMsg}
              onChange={(e) => setGitCommitMsg(e.target.value)}
            />
            <button
              className="btn btn-primary btn-sm"
              disabled={gitSyncing}
              onClick={async () => {
                setGitSyncing(true);
                setGitMsg('');
                try {
                  const res = await window.anddy.git.syncRepo({
                    repoSlug: gitRepoSlug.trim(),
                    pat: gitPat.trim() || undefined,
                    commitMessage: gitCommitMsg.trim() || `Sync workspace via ${assistantName}`,
                  });
                  setGitMsg(res.message);
                  if (res.ok) setGitPat('');
                  await refreshGit();
                } catch (err) {
                  setGitMsg(err instanceof Error ? err.message : String(err));
                } finally {
                  setGitSyncing(false);
                }
              }}
            >
              {gitSyncing && <Loader2 size={12} className="spin" />} Sync & Push to GitHub
            </button>
          </div>

          {gitMsg && (
            <div style={{ fontSize: 11.5, padding: 8, borderRadius: 8, background: 'var(--bg-elevated)', border: '1px solid var(--border-subtle)' }}>
              {gitMsg}
            </div>
          )}

          <div
            style={{
              padding: 8,
              borderRadius: 8,
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-elevated)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span style={{ fontSize: 11.5, fontWeight: 600 }}>
                Multi-Agent Swarm & Worktrees ({swarmState.workers.length})
              </span>
              {(swarmState.workers.length > 0 || swarmState.messages.length > 0) && (
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ height: 20, fontSize: 10, padding: '0 6px' }}
                  onClick={() => void window.anddy.swarm.clear()}
                >
                  Clear
                </button>
              )}
            </div>
            {swarmState.workers.length === 0 ? (
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                No swarm workers yet. Ask {assistantName} to run parallel workers with <code>run_swarm</code>.
              </div>
            ) : (
              swarmState.workers.map((w) => (
                <div
                  key={w.id}
                  style={{
                    padding: 6,
                    borderRadius: 6,
                    background: 'var(--bg-app)',
                    border: '1px solid var(--border-subtle)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                    fontSize: 11,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <span style={{ fontWeight: 600 }}>
                      @{w.name} <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>({w.role})</span>
                    </span>
                    <span
                      className="badge"
                      style={{
                        fontSize: 9.5,
                        color: w.status === 'running' ? 'var(--teal)' : w.status === 'completed' ? 'var(--success)' : 'var(--danger)',
                      }}
                    >
                      {w.status}
                    </span>
                  </div>
                  {w.branchName && (
                    <div style={{ fontSize: 10, color: 'var(--teal)', fontFamily: 'var(--font-mono)' }}>
                      worktree: {w.branchName}
                    </div>
                  )}
                  {w.summary && (
                    <div style={{ fontSize: 10.5, color: 'var(--text-secondary)', maxHeight: 54, overflow: 'hidden' }}>
                      {w.summary}
                    </div>
                  )}
                  {w.branchName && w.status !== 'running' && (
                    <div style={{ display: 'flex', gap: 5 }}>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        style={{ height: 22, fontSize: 10.5 }}
                        disabled={swarmBusyId === w.id}
                        onClick={async () => {
                          setSwarmBusyId(w.id);
                          try {
                            const r = await window.anddy.swarm.mergeWorker(w.id);
                            setSwarmState(r.state);
                            setGitMsg(r.message);
                            await refreshGit();
                          } finally {
                            setSwarmBusyId(null);
                          }
                        }}
                      >
                        Merge
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ height: 22, fontSize: 10.5 }}
                        disabled={swarmBusyId === w.id}
                        onClick={async () => {
                          setSwarmBusyId(w.id);
                          try {
                            const r = await window.anddy.swarm.discardWorker(w.id);
                            setSwarmState(r.state);
                            setGitMsg(r.message);
                            await refreshGit();
                          } finally {
                            setSwarmBusyId(null);
                          }
                        }}
                      >
                        Discard
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
            {swarmState.messages.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3, maxHeight: 110, overflowY: 'auto', borderTop: '1px solid var(--border-subtle)', paddingTop: 5 }}>
                {swarmState.messages.slice(-8).map((msg) => (
                  <div key={msg.id} style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                    <strong style={{ color: 'var(--teal)' }}>@{msg.sender}:</strong> {msg.text}
                  </div>
                ))}
              </div>
            )}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!swarmPost.trim()) return;
                const next = await window.anddy.swarm.postMessage('user', swarmPost.trim());
                setSwarmState(next);
                setSwarmPost('');
              }}
              style={{ display: 'flex', gap: 5 }}
            >
              <input
                className="input"
                style={{ flex: 1, height: 25, fontSize: 11 }}
                placeholder="Post to swarm board..."
                value={swarmPost}
                onChange={(e) => setSwarmPost(e.target.value)}
              />
              <button type="submit" className="btn btn-sm" style={{ height: 25, fontSize: 10.5 }} disabled={!swarmPost.trim()}>
                Post
              </button>
            </form>
          </div>

          <div
            style={{
              padding: 8,
              borderRadius: 8,
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-elevated)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ fontSize: 11.5, fontWeight: 600 }}>Multi-Turn Workspace Checkpoints ({checkpoints.length})</div>
            <div style={{ display: 'flex', gap: 5 }}>
              <input
                className="input"
                style={{ flex: 1, height: 26, fontSize: 11.5 }}
                placeholder="Snapshot label (optional)..."
                value={ckptLabel}
                onChange={(e) => setCkptLabel(e.target.value)}
              />
              <button
                className="btn btn-sm btn-primary"
                style={{ height: 26 }}
                onClick={async () => {
                  const list = await window.anddy.checkpoints.create(ckptLabel.trim() || 'Manual Snapshot');
                  setCheckpoints(list);
                  setCkptLabel('');
                }}
              >
                Save Snapshot
              </button>
            </div>
            {checkpoints.slice(0, 6).map((ck) => (
              <div
                key={ck.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                  fontSize: 11,
                  padding: '3px 0',
                  borderTop: '1px solid var(--border-subtle)',
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 500 }}>
                    {ck.label}
                  </div>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                    {ck.fileCount} files · {new Date(ck.createdAt).toLocaleTimeString()}
                  </div>
                </div>
                <button
                  className="btn btn-sm"
                  style={{ height: 22, fontSize: 10.5 }}
                  onClick={async () => {
                    const r = await window.anddy.checkpoints.restore(ck.id);
                    setGitMsg(r.message);
                    await refreshFiles();
                  }}
                >
                  Restore
                </button>
                <button
                  className="icon-btn"
                  title="Delete checkpoint"
                  onClick={async () => setCheckpoints(await window.anddy.checkpoints.delete(ck.id))}
                >
                  <Trash2 size={11} />
                </button>
              </div>
            ))}
          </div>

          <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-secondary)' }}>
            {gitStatus?.isGitRepo && gitStatus.hasGitCli ? 'Changed Files' : 'Workspace Files'} ({gitStatus?.files.length ?? 0})
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {(gitStatus?.files ?? []).slice(0, 80).map((f) => (
              <div
                key={f.path}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '4px 8px',
                  borderRadius: 6,
                  background: 'var(--bg-elevated)',
                  fontSize: 11.5,
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.path}</span>
                <span className="badge">{f.status}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
};
