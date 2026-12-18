import React, { useEffect, useState } from 'react';
import { FolderOpen, ListTodo, Minus, Moon, PanelLeft, PanelLeftClose, Pin, Search, Settings, Sparkles, Square, Sun, X } from 'lucide-react';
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
    setShowCommandPalette,
    setActiveModelProfile,
    connectionStatus,
    recheckConnection,
    toggleAlwaysOnTop,
    toggleTheme,
    pickWorkingDirectory,
  } = useAnddyStore();

  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    void window.anddy.window.isMaximized().then(setIsMaximized);
    return window.anddy.window.onMaximizedChange(setIsMaximized);
  }, []);

  const activePersona = settings?.personas.find((p) => p.id === settings.activePersonaId);
  const pendingTasks = tasks.filter((t) => !t.completed).length;
  const folderName = settings?.workingDirectory
    ? settings.workingDirectory.split(/[\\/]/).filter(Boolean).pop() || settings.workingDirectory
    : 'Home';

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
          <span>Andy</span>
        </div>

        {activePersona && (
          <span className="badge" title={activePersona.description}>
            {activePersona.name}
          </span>
        )}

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
        <button
          className="pill-btn"
          onClick={() => setShowCommandPalette(true)}
          title="Command Palette (Ctrl+K)"
        >
          <Search size={12} /> <span className="badge">Ctrl+K</span>
        </button>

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

        <button
          className={`pill-btn ${settings?.alwaysOnTop ? 'active' : ''}`}
          onClick={() => void toggleAlwaysOnTop()}
          title="Pin Always on Top (Global Hotkey: Ctrl+Shift+Space)"
        >
          <Pin size={12} /> Pin
        </button>

        <button
          className={`pill-btn ${showDrawer ? 'active' : ''}`}
          onClick={() => setShowDrawer(!showDrawer)}
          title="Toggle Tasks & Notes Drawer"
        >
          <ListTodo size={13} />
          <span>Assistant</span>
          {pendingTasks > 0 && <span className="badge">{pendingTasks}</span>}
        </button>

        <button
          className="pill-btn"
          onClick={() => void toggleTheme()}
          title={settings?.theme === 'light' ? 'Switch to Dark Theme' : 'Switch to White (Light) Theme'}
        >
          {settings?.theme === 'light' ? <Moon size={13} /> : <Sun size={13} color="var(--warning)" />}
        </button>

        <button className="pill-btn" onClick={() => setShowSettings(true)} title="API Models & Personas">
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
