import React, { useEffect, useState } from 'react';
import {
  ArrowUpCircle,
  FolderOpen,
  ListTodo,
  Maximize2,
  Minus,
  PanelLeft,
  PanelLeftClose,
  Settings,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import type { UpdateStatus } from '../../shared/types';
import { isMobileRuntime } from '../mobile/androidBridge';
import { useAnddyStore } from '../state/useAnddyStore';

export const TitleBar: React.FC = () => {
  const {
    settings,
    tasks,
    showSidebar,
    setShowSidebar,
    showDrawer,
    setShowDrawer,
    setShowSettings,
    setActiveModelProfile,
    setChatWidthMode,
    connectionStatus,
    recheckConnection,
    pickWorkingDirectory,
  } = useAnddyStore();

  const [isMaximized, setIsMaximized] = useState(false);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null);
  const [updateProgress, setUpdateProgress] = useState<{ percent: number; status: string } | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);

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
      {/* Left zone: sidebar toggle, brand, truncating project pill */}
      <div className="titlebar-left no-drag">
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

      {/* Middle zone: flexible, shrinks gracefully so right controls NEVER clip */}
      <div className="titlebar-mid no-drag">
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
            <select
              className="pill-btn titlebar-model-select"
              value={settings.activeProfileId}
              onChange={(e) => void setActiveModelProfile(e.target.value)}
              title="Switch active AI model"
            >
              {settings.profiles.map((p) => (
                <option key={p.id} value={p.id} style={{ background: 'var(--bg-surface)', color: 'var(--text-primary)' }}>
                  {p.name} ({p.model})
                </option>
              ))}
            </select>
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
      <div className="titlebar-right no-drag">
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
