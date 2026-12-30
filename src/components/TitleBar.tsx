import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowUpCircle,
  Check,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  ListTodo,
  Maximize2,
  Minus,
  PanelLeft,
  PanelLeftClose,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import type { ModelRole, UpdateStatus } from '../../shared/types';
import { isMobileRuntime } from '../mobile/androidBridge';
import { useAnddyStore } from '../state/useAnddyStore';
import {
  buildTopBarModelChoices,
  formatContextBadge,
  formatModelShortName,
  getProviderLabel,
  getRemainingCooldownSec,
  isChatUsableProfile,
  normalizeEndpointKey,
  resolveProfileHealthState,
} from '../utils/modelSelector';

const ROLE_FILTERS: Array<{ id: 'all' | ModelRole; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'reasoning', label: 'Reasoning' },
  { id: 'coder', label: 'Coder' },
  { id: 'vision', label: 'Vision' },
  { id: 'fast', label: 'Fast' },
  { id: 'general', label: 'General' },
];

export const TitleBar: React.FC = () => {
  const {
    settings,
    tasks,
    showSidebar,
    setShowSidebar,
    showDrawer,
    setShowDrawer,
    showSettings,
    setShowSettings,
    showCommandPalette,
    setActiveModelProfile,
    usePoolModel,
    syncAllModelPools,
    setChatWidthMode,
    connectionStatus,
    recheckConnection,
    pickWorkingDirectory,
  } = useAnddyStore();

  const [isMaximized, setIsMaximized] = useState(false);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null);
  const [updateProgress, setUpdateProgress] = useState<{ percent: number; status: string } | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);

  const [modelMenuOpen, setModelMenuOpen] = useState(false);

  useEffect(() => {
    if (showSettings || showCommandPalette) {
      setModelMenuOpen(false);
    }
  }, [showSettings, showCommandPalette]);
  const [modelMenuPos, setModelMenuPos] = useState<{ top: number; left: number; width: number }>({
    top: 48,
    left: 12,
    width: 370,
  });
  const [modelSearch, setModelSearch] = useState('');
  const [modelRoleFilter, setModelRoleFilter] = useState<'all' | ModelRole>('all');
  const [showUnconfigured, setShowUnconfigured] = useState(false);
  const [syncingModels, setSyncingModels] = useState(false);
  const [syncMsg, setSyncMsg] = useState<{ text: string; isError?: boolean } | null>(null);
  const [cooldownNow, setCooldownNow] = useState(() => Date.now());

  const hasActiveCooldown = useMemo(
    () => (settings?.modelPool ?? []).some((e) => (e.cooldownUntil ?? 0) > cooldownNow),
    [settings?.modelPool, cooldownNow],
  );

  useEffect(() => {
    if (!modelMenuOpen || !hasActiveCooldown) return;
    const timer = setInterval(() => setCooldownNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [modelMenuOpen, hasActiveCooldown]);

  const modelBtnRef = useRef<HTMLButtonElement | null>(null);
  const modelPopoverRef = useRef<HTMLDivElement | null>(null);

  const modelChoices = useMemo(
    () => (settings ? buildTopBarModelChoices(settings) : null),
    [settings],
  );

  const activeProfile = useMemo(() => {
    if (!settings) return null;
    return settings.profiles.find((p) => p.id === settings.activeProfileId) ?? settings.profiles[0] ?? null;
  }, [settings]);

  const activeIsNonChat = Boolean(activeProfile && !isChatUsableProfile(activeProfile));

  const positionModelPopover = () => {
    const btn = modelBtnRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const width = Math.min(370, Math.max(280, window.innerWidth - 24));
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
    const top = Math.min(rect.bottom + 6, Math.max(48, window.innerHeight - 200));
    setModelMenuPos({ top, left, width });
  };

  useEffect(() => {
    if (!modelMenuOpen) return;
    positionModelPopover();
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (modelPopoverRef.current?.contains(target)) return;
      if (modelBtnRef.current?.contains(target)) return;
      setModelMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModelMenuOpen(false);
    };
    const onResize = () => positionModelPopover();
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
    };
  }, [modelMenuOpen]);

  const handleSyncModels = async () => {
    if (syncingModels) return;
    setSyncingModels(true);
    setSyncMsg(null);
    const res = await syncAllModelPools();
    setSyncingModels(false);
    if (res.ok) {
      setSyncMsg({ text: `Synced ${res.count} models`, isError: false });
    } else {
      setSyncMsg({ text: res.error || 'Sync failed', isError: true });
    }
  };

  const normalizedQuery = modelSearch.trim().toLowerCase();

  const filteredReadyProfiles = useMemo(() => {
    if (!modelChoices) return [];
    if (modelRoleFilter !== 'all') return [];
    return modelChoices.readyProfiles.filter((p) => {
      if (!normalizedQuery) return true;
      const hay = `${p.name} ${p.model} ${getProviderLabel(p.baseUrl)} ${p.capability || ''}`.toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [modelChoices, modelRoleFilter, normalizedQuery]);

  const filteredPoolEntries = useMemo(() => {
    if (!modelChoices) return [];
    return modelChoices.connectedPoolEntries.filter((entry) => {
      if (modelRoleFilter !== 'all' && entry.role !== modelRoleFilter) return false;
      if (!normalizedQuery) return true;
      const hay = `${entry.id} ${formatModelShortName(entry.id)} ${entry.role} ${getProviderLabel(entry.baseUrl)} ${(entry.capabilities ?? []).join(' ')}`.toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [modelChoices, modelRoleFilter, normalizedQuery]);

  const filteredUnconfigured = useMemo(() => {
    if (!modelChoices || modelRoleFilter !== 'all') return [];
    return modelChoices.unconfiguredProfiles.filter((p) => {
      if (!normalizedQuery) return true;
      const hay = `${p.name} ${p.model} ${getProviderLabel(p.baseUrl)}`.toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [modelChoices, modelRoleFilter, normalizedQuery]);

  useEffect(() => {
    void window.anddy.window.isMaximized().then(setIsMaximized);
    return window.anddy.window.onMaximizedChange(setIsMaximized);
  }, []);

  useEffect(() => {
    const unsubProg = window.anddy.app.onUpdateProgress((p) => {
      if (p.status.includes('[') || /update|sha-256|installing|ready/i.test(p.status)) {
        setUpdateProgress(p);
      }
    });
    const unsubStatus = window.anddy.app.onUpdateStatus((st) => {
      setUpdateStatus(st);
      if (st.phase === 'error') {
        setUpdateError(st.error || 'Update failed.');
        setUpdateProgress(null);
      } else if (st.phase === 'downloaded' || st.phase === 'idle') {
        setUpdateError(null);
        setUpdateProgress(null);
      }
    });
    void window.anddy.app.getUpdateStatus().then(setUpdateStatus).catch(() => {});
    return () => {
      unsubProg();
      unsubStatus();
    };
  }, []);

  const pendingTasks = tasks.filter((t) => !t.completed).length;
  const assistantName = settings?.assistantName?.trim() || 'Andy';
  const folderName = settings?.projectDisplayName?.trim()
    ? settings.projectDisplayName.trim()
    : settings?.workingDirectory
      ? settings.workingDirectory.split(/[\\/]/).filter(Boolean).pop() || settings.workingDirectory
      : 'Home';
  const widthMode = settings?.chatWidthMode ?? 'full';
  const cycleWidthMode = () => {
    const next = widthMode === 'compact' ? 'wide' : widthMode === 'wide' ? 'full' : 'compact';
    void setChatWidthMode(next);
  };

  const showUpdateBtn =
    updateStatus &&
    (updateStatus.phase === 'available' ||
      updateStatus.phase === 'downloading' ||
      updateStatus.phase === 'downloaded' ||
      updateStatus.phase === 'installing' ||
      (updateStatus.phase === 'error' && Boolean(updateStatus.latestVersion)));

  const updatePct = updateStatus?.progressPercent ?? updateProgress?.percent ?? 0;

  return (
    <header className="titlebar">
      {/* Left zone: sidebar toggle, brand (draggable), truncating project pill */}
      <div className="titlebar-left">
        <button
          className={`pill-btn ${showSidebar ? 'active' : ''}`}
          onClick={() => setShowSidebar(!showSidebar)}
          title={showSidebar ? 'Hide Chats Sidebar' : 'Show Chats Sidebar'}
          style={{ padding: '0 7px', flexShrink: 0 }}
        >
          {showSidebar ? <PanelLeftClose size={13} /> : <PanelLeft size={13} />}
        </button>

        <div className="anddy-brand" style={{ flexShrink: 0 }}>
          <div className="anddy-orb">
            <Sparkles size={12} color="#fff" />
          </div>
          <span className="titlebar-brand-name">{assistantName}</span>
        </div>

        <button
          className="pill-btn titlebar-project-pill"
          onClick={() => void pickWorkingDirectory()}
          title={`Project Folder (all files, chats, artifacts & data save here):\n${settings?.workingDirectory || ''}`}
        >
          <FolderOpen size={12} color="var(--teal)" style={{ flexShrink: 0 }} />
          <span className="titlebar-project-label">
            <span className="titlebar-project-prefix">Project: </span>
            {folderName}
          </span>
        </button>
      </div>

      {/* Dedicated unobstructed drag region for moving the frameless window */}
      <div className="titlebar-drag-spacer" aria-hidden="true" />

      {/* Middle zone: shrinks gracefully so drag handle & right controls stay accessible */}
      <div className="titlebar-mid">
        {settings && (
          <>
            <button
              className="conn-pill"
              style={{ flexShrink: 0 }}
              onClick={() => {
                if (connectionStatus.state === 'unconfigured') {
                  setShowSettings(true);
                } else {
                  void recheckConnection();
                }
              }}
              title={`${connectionStatus.message}\n(Click to ${connectionStatus.state === 'unconfigured' ? 'open Settings' : 're-test connection'})`}
            >
              <span
                className={`conn-dot ${
                  connectionStatus.state === 'connected'
                    ? 'connected'
                    : connectionStatus.state === 'checking'
                      ? 'checking'
                      : 'error'
                }`}
              />
              <span className="titlebar-conn-text">
                {connectionStatus.state === 'connected'
                  ? 'Connected'
                  : connectionStatus.state === 'checking'
                    ? 'Checking'
                    : connectionStatus.state === 'unconfigured'
                      ? 'No Key'
                      : 'Offline'}
              </span>
            </button>
            <button
              ref={modelBtnRef}
              type="button"
              className={`pill-btn titlebar-model-select ${modelMenuOpen ? 'active' : ''} ${activeIsNonChat ? 'warn' : ''}`}
              onClick={() => {
                setSyncMsg(null);
                setModelMenuOpen((prev) => !prev);
              }}
              title={
                activeProfile
                  ? `${activeProfile.name}\n${activeProfile.model}${activeIsNonChat ? '\n(Non-chat utility profile — click to switch to a chat model)' : '\n(Click to switch across all connected models)'}`
                  : 'Switch active AI model'
              }
              aria-haspopup="listbox"
              aria-expanded={modelMenuOpen}
            >
              {activeIsNonChat && (
                <span className="model-warn-dot" aria-hidden="true" />
              )}
              <span className="titlebar-model-label">
                {activeProfile
                  ? activeProfile.name || formatModelShortName(activeProfile.model)
                  : 'Select Model'}
              </span>
              {modelChoices && modelChoices.totalConnectedCount > 0 && (
                <span className="model-count-chip">{modelChoices.totalConnectedCount}</span>
              )}
              <ChevronDown size={12} style={{ flexShrink: 0, opacity: 0.75 }} />
            </button>

            {modelMenuOpen &&
              modelChoices &&
              createPortal(
                <div
                  ref={modelPopoverRef}
                  className="model-switcher-popover no-drag"
                  style={{
                    top: `${modelMenuPos.top}px`,
                    left: `${modelMenuPos.left}px`,
                    width: `${modelMenuPos.width}px`,
                  }}
                  role="dialog"
                  aria-label="Switch connected AI model"
                >
                {activeIsNonChat && activeProfile && (
                  <div className="model-switcher-warn">
                    <AlertTriangle size={12} style={{ flexShrink: 0 }} />
                    <span>
                      <strong>{activeProfile.name}</strong> is a {activeProfile.capability || 'utility'} profile — pick a chat model below.
                    </span>
                  </div>
                )}

                <div className="model-switcher-header">
                  <div className="model-switcher-search">
                    <Search size={12} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                    <input
                      autoFocus
                      type="text"
                      value={modelSearch}
                      onChange={(e) => setModelSearch(e.target.value)}
                      placeholder="Search connected models..."
                    />
                    {modelSearch && (
                      <button
                        type="button"
                        className="model-search-clear"
                        onClick={() => setModelSearch('')}
                        title="Clear search"
                      >
                        <X size={11} />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    className="pill-btn model-sync-btn"
                    onClick={() => void handleSyncModels()}
                    disabled={syncingModels}
                    title="Sync available models from all configured API keys"
                  >
                    <RefreshCw size={12} className={syncingModels ? 'spin' : ''} />
                    <span>{syncingModels ? 'Syncing' : 'Sync'}</span>
                  </button>
                </div>

                {syncMsg && (
                  <div className={`model-sync-status ${syncMsg.isError ? 'error' : ''}`}>
                    {syncMsg.text}
                  </div>
                )}

                <div className="model-switcher-roles">
                  {ROLE_FILTERS.map((rf) => (
                    <button
                      key={rf.id}
                      type="button"
                      className={`model-role-chip ${modelRoleFilter === rf.id ? 'active' : ''}`}
                      onClick={() => setModelRoleFilter(rf.id)}
                    >
                      {rf.label}
                    </button>
                  ))}
                </div>

                <div className="model-switcher-list">
                  {filteredReadyProfiles.length > 0 && (
                    <>
                      <div className="model-switcher-section-label">
                        Ready Profiles ({filteredReadyProfiles.length})
                      </div>
                      {filteredReadyProfiles.map((p) => {
                        const isActive = p.id === settings.activeProfileId;
                        const health = resolveProfileHealthState(
                          p,
                          settings.modelPool ?? [],
                          settings.activeProfileId,
                          connectionStatus.state,
                        );
                        const healthTitle =
                          health === 'live'
                            ? 'Live / Connected'
                            : health === 'rate_limited'
                              ? 'Rate Limited (429)'
                              : health === 'no_access'
                                ? 'No Access'
                                : health === 'error'
                                  ? 'Offline / Error'
                                  : 'Untested — click Sync or Test';
                        const matchingEntry = (settings.modelPool ?? []).find((e) => {
                          const eEp = normalizeEndpointKey(e.baseUrl);
                          const pEp = normalizeEndpointKey(p.baseUrl);
                          const sameEp = eEp === pEp || (eEp.includes('nvidia.com') && pEp.includes('nvidia.com'));
                          return sameEp && e.id.toLowerCase() === (p.model || '').toLowerCase();
                        });
                        const ctxBadge = matchingEntry
                          ? formatContextBadge(matchingEntry.inputLimit ?? matchingEntry.contextWindow)
                          : '';
                        return (
                          <button
                            key={p.id}
                            type="button"
                            className={`model-switcher-item ${isActive ? 'active' : ''}`}
                            title={`${p.name}\n${p.model}\nStatus: ${healthTitle}${matchingEntry?.freeLimitHint ? `\nLimit: ${matchingEntry.freeLimitHint}` : ''}`}
                            onClick={() => {
                              void setActiveModelProfile(p.id);
                              setModelMenuOpen(false);
                            }}
                          >
                            <div className="model-item-main">
                              <span className={`model-health-dot ${health}`} title={healthTitle} />
                              <span className="model-item-title">{p.name}</span>
                              {isActive && <Check size={13} className="model-item-check" />}
                            </div>
                            {matchingEntry?.bestFor && (
                              <div className="model-item-bestfor">{matchingEntry.bestFor}</div>
                            )}
                            <div className="model-item-meta">
                              <span className="model-item-id">{p.model}</span>
                              <span className="model-provider-tag">{getProviderLabel(p.baseUrl)}</span>
                              {ctxBadge && <span className="model-ctx-tag">{ctxBadge}</span>}
                              {matchingEntry?.rateLimitRpm && (
                                <span className="model-ctx-tag">{matchingEntry.rateLimitRpm} RPM</span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </>
                  )}

                  {filteredPoolEntries.length > 0 && (
                    <>
                      <div className="model-switcher-section-label">
                        Connected API Key Models ({filteredPoolEntries.length})
                      </div>
                      {filteredPoolEntries.map((entry) => {
                        const isActive = Boolean(
                          activeProfile &&
                            activeProfile.model.toLowerCase() === entry.id.toLowerCase() &&
                            normalizeEndpointKey(activeProfile.baseUrl) === normalizeEndpointKey(entry.baseUrl),
                        );
                        const ctxBadge = formatContextBadge(entry.inputLimit ?? entry.contextWindow);
                        const cooldownSec = getRemainingCooldownSec(entry, cooldownNow);
                        const dotClass =
                          cooldownSec > 0
                            ? 'rate_limited'
                            : entry.healthStatus === 'live'
                              ? 'live'
                              : entry.healthStatus === 'rate_limited'
                                ? 'rate_limited'
                                : entry.healthStatus === 'error' || entry.healthStatus === 'no_access'
                                  ? entry.healthStatus
                                  : 'unknown';
                        const healthTitle =
                          cooldownSec > 0
                            ? `Cooling down (${cooldownSec}s)`
                            : dotClass === 'live'
                              ? `Live${entry.latencyMs ? ` (${entry.latencyMs}ms)` : ''}`
                              : dotClass === 'rate_limited'
                                ? 'Rate Limited (429)'
                                : dotClass === 'no_access'
                                  ? 'No Access'
                                  : dotClass === 'error'
                                    ? 'Error'
                                    : 'Untested';
                        return (
                          <button
                            key={`${entry.baseUrl}::${entry.id}`}
                            type="button"
                            className={`model-switcher-item ${isActive ? 'active' : ''}`}
                            onClick={() => {
                              void usePoolModel(entry);
                              setModelMenuOpen(false);
                            }}
                            title={`${entry.id}\nStatus: ${healthTitle}${entry.bestFor ? `\nBest for: ${entry.bestFor}` : ''}${entry.freeLimitHint ? `\nLimit: ${entry.freeLimitHint}` : ''}`}
                          >
                            <div className="model-item-main">
                              <span className={`model-health-dot ${dotClass}`} title={healthTitle} />
                              <span className="model-item-title">{formatModelShortName(entry.id)}</span>
                              {isActive && <Check size={13} className="model-item-check" />}
                            </div>
                            {entry.bestFor && (
                              <div className="model-item-bestfor">{entry.bestFor}</div>
                            )}
                            <div className="model-item-meta">
                              <span className="model-item-id">{entry.id}</span>
                              <span className="model-provider-tag">{getProviderLabel(entry.baseUrl)}</span>
                              <span className="model-role-tag">{entry.role}</span>
                              {ctxBadge && <span className="model-ctx-tag">{ctxBadge}</span>}
                              {entry.rateLimitRpm && (
                                <span className="model-ctx-tag">{entry.rateLimitRpm} RPM</span>
                              )}
                              {cooldownSec > 0 && (
                                <span className="model-ctx-tag" style={{ color: '#fcd34d', borderColor: 'rgba(245,158,11,0.4)' }}>
                                  429 · {cooldownSec}s
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </>
                  )}

                  {modelChoices.connectedPoolEntries.length === 0 && !normalizedQuery && modelRoleFilter === 'all' && (
                    <div className="model-switcher-empty">
                      <div>No extra pool models synced yet.</div>
                      <button
                        type="button"
                        className="pill-btn active"
                        onClick={() => void handleSyncModels()}
                        disabled={syncingModels}
                      >
                        <RefreshCw size={12} className={syncingModels ? 'spin' : ''} />
                        <span>Sync Models from API Keys</span>
                      </button>
                    </div>
                  )}

                  {filteredReadyProfiles.length === 0 &&
                    filteredPoolEntries.length === 0 &&
                    (normalizedQuery || modelRoleFilter !== 'all') && (
                      <div className="model-switcher-empty">
                        <div>No connected models match your filter.</div>
                      </div>
                    )}

                  {filteredUnconfigured.length > 0 && (
                    <div className="model-switcher-unconfigured">
                      <button
                        type="button"
                        className="model-switcher-toggle"
                        onClick={() => setShowUnconfigured((v) => !v)}
                      >
                        {showUnconfigured ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                        <span>Other Profiles — No API Key ({filteredUnconfigured.length})</span>
                      </button>
                      {showUnconfigured &&
                        filteredUnconfigured.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            className="model-switcher-item muted"
                            onClick={() => {
                              void setActiveModelProfile(p.id);
                              setModelMenuOpen(false);
                            }}
                          >
                            <div className="model-item-main">
                              <span className="model-health-dot unknown" />
                              <span className="model-item-title">{p.name}</span>
                            </div>
                            <div className="model-item-meta">
                              <span className="model-item-id">{p.model}</span>
                              <span className="model-provider-tag">{getProviderLabel(p.baseUrl)}</span>
                            </div>
                          </button>
                        ))}
                    </div>
                  )}
                </div>

                <div className="model-switcher-footer">
                  <button
                    type="button"
                    className="model-switcher-footer-btn"
                    onClick={() => {
                      setModelMenuOpen(false);
                      setShowSettings(true);
                    }}
                  >
                    <Settings size={12} />
                    <span>Manage API keys in Settings</span>
                  </button>
                </div>
              </div>,
                document.body,
              )}
          </>
        )}

        {showUpdateBtn && updateStatus && (
          <button
            className="pill-btn active titlebar-update-btn"
            disabled={updateStatus.phase === 'downloading' || updateStatus.phase === 'installing'}
            onClick={async () => {
              setUpdateError(null);
              if (updateStatus.phase === 'downloaded') {
                const res = await window.anddy.app.installDownloadedUpdate();
                if (!res.ok) setUpdateError(res.error || 'Install failed.');
                return;
              }
              const targetUrl = updateStatus.downloadUrl || updateStatus.releaseUrl || '';
              if (targetUrl && /\.exe(\?|$)/i.test(targetUrl)) {
                const res = await window.anddy.app.downloadAndInstallUpdate(
                  targetUrl,
                  updateStatus.expectedSha256,
                );
                if (!res.ok) {
                  setUpdateProgress(null);
                  setUpdateError(res.error || 'Update failed.');
                }
              } else if (targetUrl) {
                void window.anddy.app.openExternal(targetUrl);
              }
            }}
            title={
              updateError
                ? `Update error: ${updateError} (click to retry)`
                : updateStatus.phase === 'downloaded'
                  ? `v${updateStatus.latestVersion} verified & ready — click to restart & update now (also installs automatically on exit)`
                  : updateStatus.progressStatus || updateProgress?.status || `Install ${assistantName} v${updateStatus.latestVersion}`
            }
          >
            <ArrowUpCircle size={13} style={{ flexShrink: 0 }} />
            <span className="titlebar-update-label">
              {updateStatus.phase === 'downloading'
                ? `Updating ${updatePct}%`
                : updateStatus.phase === 'installing'
                  ? 'Restarting...'
                  : updateStatus.phase === 'downloaded'
                    ? `Restart v${updateStatus.latestVersion}`
                    : updateError
                      ? 'Retry Update'
                      : `Update v${updateStatus.latestVersion}`}
            </span>
          </button>
        )}

        <button
          className="pill-btn titlebar-width-pill"
          onClick={cycleWidthMode}
          title={`Workspace width: ${widthMode.toUpperCase()} (click to switch Compact / Wide / Full)`}
        >
          <Maximize2 size={12} style={{ flexShrink: 0 }} />
          <span className="titlebar-width-label" style={{ textTransform: 'capitalize' }}>{widthMode}</span>
        </button>
      </div>

      {/* Pinned right zone: Assistant, HUD, Settings, and Minimize/Maximize/Close ALWAYS visible */}
      <div className="titlebar-right">
        <button
          className={`pill-btn ${showDrawer ? 'active' : ''}`}
          onClick={() => setShowDrawer(!showDrawer)}
          title="Toggle Assistant Drawer (Tasks, Notes, Files, Skills, Brain, Watch)"
          style={{ flexShrink: 0 }}
        >
          <ListTodo size={13} />
          <span className="titlebar-assistant-label">Assistant</span>
          {pendingTasks > 0 && <span className="badge">{pendingTasks}</span>}
        </button>

        {!isMobileRuntime() && (
          <button
            className="pill-btn titlebar-hud-btn"
            onClick={() => void window.anddy.hud.toggle()}
            title="Open Quick Spotlight HUD (Ctrl+Shift+H)"
            style={{ padding: '0 7px', flexShrink: 0 }}
          >
            <Sparkles size={13} color="var(--teal)" />
          </button>
        )}

        <button
          className="pill-btn"
          onClick={() => setShowSettings(true)}
          title="Settings (Models, Voice, Theme, Personas)"
          style={{ padding: '0 7px', flexShrink: 0 }}
        >
          <Settings size={13} />
        </button>

        {!isMobileRuntime() && (
          <div className="win-ctrls">
            <button className="win-btn" onClick={() => void window.anddy.window.minimize()} title="Minimize" aria-label="Minimize">
              <Minus size={14} />
            </button>
            <button
              className="win-btn"
              onClick={() => void window.anddy.window.maximize()}
              title={isMaximized ? 'Restore' : 'Maximize'}
              aria-label={isMaximized ? 'Restore' : 'Maximize'}
            >
              <Square size={11} />
            </button>
            <button className="win-btn close" onClick={() => void window.anddy.window.close()} title="Close" aria-label="Close">
              <X size={14} />
            </button>
          </div>
        )}
      </div>
    </header>
  );
};
