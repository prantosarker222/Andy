import React, { useEffect, useState } from 'react';
import { ArrowUpCircle, FolderOpen, ListTodo, Maximize2, Minus, PanelLeft, PanelLeftClose, Settings, Sparkles, Square, X } from 'lucide-react';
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
  const [updateInfo, setUpdateInfo] = useState<{
    latestVersion: string;
    url: string;
    expectedSha256?: string;
    isExe: boolean;
  } | null>(null);
  const [updateProgress, setUpdateProgress] = useState<{ percent: number; status: string } | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);

  useEffect(() => {
    void window.anddy.window.isMaximized().then(setIsMaximized);
    return window.anddy.window.onMaximizedChange(setIsMaximized);
  }, []);

  useEffect(() => {
    const unsub = window.anddy.app.onUpdateProgress((p) => setUpdateProgress(p));
    void window.anddy.app
      .checkForUpdate()
      .then((res) => {
        if (res.hasUpdate) {
          const url = res.downloadUrl || res.releaseUrl;
          setUpdateInfo({
            latestVersion: res.latestVersion,
            url,
            expectedSha256: res.expectedSha256,
            isExe: Boolean(res.downloadUrl?.endsWith('.exe')),
          });
        }
      })
      .catch(() => {});
    return unsub;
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

  return (
    <header className="titlebar">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }} className="no-drag">
        <button
          className={`pill-btn ${showSidebar ? 'active' : ''}`}
          onClick={() => setShowSidebar(!showSidebar)}
          title={showSidebar ? 'Hide Chats Sidebar' : 'Show Chats Sidebar'}
          style={{ padding: '0 7px' }}
        >
          {showSidebar ? <PanelLeftClose size={13} /> : <PanelLeft size={13} />}
        </button>
        <div className="anddy-brand">
          <div className="anddy-orb">
            <Sparkles size={12} color="#fff" />
          </div>
          <span>{assistantName}</span>
        </div>

        <button
          className="pill-btn"
          onClick={() => void pickWorkingDirectory()}
          title={`Project Folder (all files, chats, artifacts & data save here):\n${settings?.workingDirectory || ''}`}
        >
          <FolderOpen size={12} color="var(--teal)" />
          <span style={{ maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            Project: {folderName}
          </span>
        </button>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 7 }} className="no-drag">
        {settings && (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <button
              className="conn-pill"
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
              <span>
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
              className="pill-btn"
              style={{ maxWidth: 230 }}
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
          </div>
        )}

        {updateInfo && (
          <button
            className="pill-btn active"
            disabled={Boolean(updateProgress)}
            onClick={async () => {
              setUpdateError(null);
              if (updateInfo.isExe) {
                const res = await window.anddy.app.downloadAndInstallUpdate(
                  updateInfo.url,
                  updateInfo.expectedSha256,
                );
                if (!res.ok) {
                  setUpdateProgress(null);
                  setUpdateError(res.error || 'Update failed.');
                }
              } else {
                void window.anddy.app.openExternal(updateInfo.url);
              }
            }}
            title={
              updateError
                ? `Update error: ${updateError} (click to retry)`
                : updateProgress
                  ? updateProgress.status
                  : `Install ${assistantName} v${updateInfo.latestVersion} automatically`
            }
          >
            <ArrowUpCircle size={13} />{' '}
            {updateProgress ? (
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {updateProgress.status.includes('[') ? updateProgress.status : `${updateProgress.percent}%`}
              </span>
            ) : updateError ? (
              'Retry Update'
            ) : (
              `Update v${updateInfo.latestVersion}`
            )}
          </button>
        )}

        <button
          className="pill-btn"
          onClick={cycleWidthMode}
          title={`Workspace width: ${widthMode.toUpperCase()} (click to switch Compact / Wide / Full)`}
        >
          <Maximize2 size={12} />
          <span style={{ textTransform: 'capitalize' }}>{widthMode}</span>
        </button>

        <button
          className={`pill-btn ${showDrawer ? 'active' : ''}`}
          onClick={() => setShowDrawer(!showDrawer)}
          title="Toggle Assistant Drawer (Tasks, Notes, Files, Skills, Brain, Watch)"
        >
          <ListTodo size={13} />
          <span>Assistant</span>
          {pendingTasks > 0 && <span className="badge">{pendingTasks}</span>}
        </button>

        {!isMobileRuntime() && (
          <button
            className="pill-btn"
            onClick={() => void window.anddy.hud.toggle()}
            title="Open Quick Spotlight HUD (Ctrl+Shift+H)"
          >
            <Sparkles size={13} color="var(--teal)" />
          </button>
        )}

        <button className="pill-btn" onClick={() => setShowSettings(true)} title="Settings (Models, Theme, Pin, Personas)">
          <Settings size={13} />
        </button>

        {!isMobileRuntime() && (
          <div className="win-ctrls">
            <button className="win-btn" onClick={() => void window.anddy.window.minimize()} title="Minimize">
              <Minus size={14} />
            </button>
            <button
              className="win-btn"
              onClick={() => void window.anddy.window.maximize()}
              title={isMaximized ? 'Restore' : 'Maximize'}
            >
              <Square size={11} />
            </button>
            <button className="win-btn close" onClick={() => void window.anddy.window.close()} title="Close">
              <X size={14} />
            </button>
          </div>
        )}
      </div>
    </header>
  );
};
