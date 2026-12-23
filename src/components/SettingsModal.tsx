import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ClipboardPaste, Eye, EyeOff, Loader2, Plus, RefreshCw, Trash2, X, XCircle } from 'lucide-react';
import {
  AgentMode,
  AnddySettings,
  ApiProtocol,
  ChatWidthMode,
  ClarificationPolicy,
  CompanionBridgeStatus,
  DiscoveredLocalModelInfo,
  DoctorCheckItem,
  DoctorItemId,
  McpServerConfig,
  MODEL_PRESETS,
  ModelCapability,
  ModelPreset,
  ModelProfile,
  OfflineVoiceStatus,
  Persona,
  ReplyLanguage,
  TelegramBotStatus,
  TelemetrySummaryItem,
} from '../../shared/types';
import { useAnddyStore } from '../state/useAnddyStore';

const MCP_PRESETS: Array<{ name: string; command: string; args: string[] }> = [
  { name: 'Filesystem', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '.'] },
  { name: 'Fetch Web', command: 'npx', args: ['-y', '@modelcontextprotocol/server-fetch'] },
  { name: 'Memory', command: 'npx', args: ['-y', '@modelcontextprotocol/server-memory'] },
  { name: 'GitHub', command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'] },
  { name: 'Playwright', command: 'npx', args: ['-y', '@playwright/mcp@latest'] },
];

export const SettingsModal: React.FC = () => {
  const { settings, showSettings, setShowSettings, saveSettings, setShowCommandPalette, toggleTheme, toggleAlwaysOnTop } =
    useAnddyStore();
  const [tab, setTab] = useState<'general' | 'agent' | 'models' | 'personas' | 'mcp' | 'voice' | 'data'>('general');
  const prevOpenRef = useRef(false);
  const [draft, setDraft] = useState<AnddySettings | null>(null);
  const [selectedProfileId, setSelectedProfileId] = useState('');
  const [selectedPersonaId, setSelectedPersonaId] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [headersJson, setHeadersJson] = useState('{}');
  const [extraBodyJson, setExtraBodyJson] = useState('{}');
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [fetching, setFetching] = useState(false);
  const [testing, setTesting] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [appVersion, setAppVersion] = useState('');
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateMsg, setUpdateMsg] = useState<{ text: string; url?: string; expectedSha256?: string; isExe?: boolean } | null>(null);
  const [updateProgress, setUpdateProgress] = useState<{ percent: number; status: string } | null>(null);
  const [offlineVoice, setOfflineVoice] = useState<OfflineVoiceStatus | null>(null);
  const [installingVoice, setInstallingVoice] = useState(false);
  const [voiceProgress, setVoiceProgress] = useState<{ percent: number; status: string } | null>(null);
  const [mcpName, setMcpName] = useState('');
  const [mcpTransport, setMcpTransport] = useState<'stdio' | 'http'>('stdio');
  const [mcpCommand, setMcpCommand] = useState('npx');
  const [mcpArgs, setMcpArgs] = useState('-y @modelcontextprotocol/server-filesystem .');
  const [mcpUrl, setMcpUrl] = useState('');
  const [mcpInspectResult, setMcpInspectResult] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [localModels, setLocalModels] = useState<DiscoveredLocalModelInfo[]>([]);
  const [scanningLocal, setScanningLocal] = useState(false);
  const [companionStatus, setCompanionStatus] = useState<CompanionBridgeStatus | null>(null);
  const [remotePrompt, setRemotePrompt] = useState('');
  const [remoteResult, setRemoteResult] = useState('');
  const [remoteBusy, setRemoteBusy] = useState(false);
  const [contextMenuEnabled, setContextMenuEnabled] = useState(false);
  const [telemetry, setTelemetry] = useState<TelemetrySummaryItem[]>([]);
  const [dataMsg, setDataMsg] = useState<string>('');
  const [syncingPool, setSyncingPool] = useState(false);
  const [poolMsg, setPoolMsg] = useState('');
  const [doctorItems, setDoctorItems] = useState<DoctorCheckItem[]>([]);
  const [doctorChecking, setDoctorChecking] = useState(false);
  const [doctorInstallingId, setDoctorInstallingId] = useState<DoctorItemId | null>(null);
  const [doctorProgress, setDoctorProgress] = useState<string>('');
  const [doctorMsg, setDoctorMsg] = useState('');
  const [telegramStatus, setTelegramStatus] = useState<TelegramBotStatus | null>(null);
  const [telegramBusy, setTelegramBusy] = useState(false);
  const [telegramMsg, setTelegramMsg] = useState('');

  useEffect(() => {
    void window.anddy.app.getVersion().then(setAppVersion).catch(() => {});
    return window.anddy.app.onUpdateProgress((p) => {
      if (installingVoice || /whisper|ggml|voice/i.test(p.status)) {
        setVoiceProgress(p);
      }
      if (doctorInstallingId) {
        setDoctorProgress(p.status);
      }
      if (installingUpdate) {
        setUpdateProgress(p);
      }
    });
  }, [doctorInstallingId, installingUpdate, installingVoice]);

  useEffect(() => {
    const justOpened = showSettings && !prevOpenRef.current;
    prevOpenRef.current = showSettings;
    if (justOpened && settings) {
      const cloned = structuredClone(settings);
      setDraft(cloned);
      const pid = cloned.activeProfileId || cloned.profiles[0]?.id || '';
      setSelectedProfileId(pid);
      setSelectedPersonaId(cloned.activePersonaId || cloned.personas[0]?.id || '');
      const prof = cloned.profiles.find((p) => p.id === pid);
      setHeadersJson(JSON.stringify(prof?.customHeaders ?? {}, null, 2));
      setExtraBodyJson(JSON.stringify(prof?.extraBody ?? {}, null, 2));
      setStatus(null);
      setFetchedModels([]);
      void window.anddy.telemetry.getSummary().then(setTelemetry).catch(() => {});
      void window.anddy.companion.getStatus().then(setCompanionStatus).catch(() => {});
      void window.anddy.telegram.getStatus().then(setTelegramStatus).catch(() => {});
      void window.anddy.doctor.check().then(setDoctorItems).catch(() => {});
      void window.anddy.voice.getOfflineStatus().then(setOfflineVoice).catch(() => {});
      void window.anddy.app
        .getUpdateStatus()
        .then((st) => {
          if (st.phase === 'downloaded' && st.latestVersion) {
            setUpdateMsg({
              text: `v${st.latestVersion} is downloaded & verified — click Restart & Update or close the app to install automatically.`,
              url: st.downloadUrl || st.releaseUrl,
              expectedSha256: st.expectedSha256,
              isExe: true,
            });
          }
        })
        .catch(() => {});
      void window.anddy.app.getContextMenuEnabled().then(setContextMenuEnabled).catch(() => {});
    }
  }, [showSettings, settings]);

  if (!showSettings || !draft) return null;

  const currentProfile = draft.profiles.find((p) => p.id === selectedProfileId) ?? draft.profiles[0];
  const currentPersona = draft.personas.find((p) => p.id === selectedPersonaId) ?? draft.personas[0];

  const selectProfile = (id: string) => {
    setSelectedProfileId(id);
    const prof = draft.profiles.find((p) => p.id === id);
    setHeadersJson(JSON.stringify(prof?.customHeaders ?? {}, null, 2));
    setExtraBodyJson(JSON.stringify(prof?.extraBody ?? {}, null, 2));
    setStatus(null);
    setFetchedModels([]);
  };

  const updateProfile = (patch: Partial<ModelProfile>) => {
    if (!currentProfile) return;
    setDraft({
      ...draft,
      profiles: draft.profiles.map((p) => (p.id === currentProfile.id ? { ...p, ...patch } : p)),
    });
  };

  const addFromPreset = (preset: ModelPreset) => {
    const newProf: ModelProfile = {
      id: `profile_${Date.now()}`,
      name: preset.name,
      protocol: preset.protocol,
      capability: preset.capability ?? 'text',
      baseUrl: preset.baseUrl,
      apiKey: '',
      model: preset.defaultModel,
      temperature: preset.temperature ?? 0.4,
      topP: preset.topP,
      maxTokens: preset.maxTokens,
      extraBody: preset.extraBody,
    };
    setDraft({
      ...draft,
      profiles: [...draft.profiles, newProf],
      activeProfileId: newProf.id,
    });
    setSelectedProfileId(newProf.id);
    setHeadersJson('{}');
    setExtraBodyJson(JSON.stringify(newProf.extraBody ?? {}, null, 2));
    setStatus(null);
    setFetchedModels([]);
  };

  const deleteProfile = (id: string) => {
    if (draft.profiles.length <= 1) return;
    const next = draft.profiles.filter((p) => p.id !== id);
    const active = draft.activeProfileId === id ? next[0].id : draft.activeProfileId;
    setDraft({ ...draft, profiles: next, activeProfileId: active });
    if (selectedProfileId === id) selectProfile(next[0].id);
  };

  const buildCurrentProfile = (): ModelProfile | null => {
    if (!currentProfile) return null;
    try {
      const customHeaders = headersJson.trim() ? (JSON.parse(headersJson) as Record<string, string>) : {};
      const eb = extraBodyJson.trim() ? (JSON.parse(extraBodyJson) as Record<string, unknown>) : {};
      const extraBody = Object.keys(eb).length > 0 ? eb : undefined;
      return { ...currentProfile, customHeaders, extraBody };
    } catch {
      setStatus({ ok: false, text: 'Headers and Extra Body must be valid JSON objects.' });
      return null;
    }
  };

  const handleFetchModels = async () => {
    const prof = buildCurrentProfile();
    if (!prof) return;
    setFetching(true);
    setStatus(null);
    try {
      const res = await window.anddy.llm.listModels(prof);
      if (res.ok) {
        setFetchedModels(res.models);
        setStatus({ ok: true, text: `Fetched ${res.models.length} models.` });
      } else {
        setStatus({ ok: false, text: res.error || 'Failed to fetch models.' });
      }
    } finally {
      setFetching(false);
    }
  };

  const handleTest = async () => {
    const prof = buildCurrentProfile();
    if (!prof) return;
    setTesting(true);
    setStatus(null);
    try {
      const res = await window.anddy.llm.testConnection(prof);
      setStatus({ ok: res.ok, text: res.message });
    } finally {
      setTesting(false);
    }
  };

  const updatePersona = (patch: Partial<Persona>) => {
    if (!currentPersona) return;
    setDraft({
      ...draft,
      personas: draft.personas.map((p) => (p.id === currentPersona.id ? { ...p, ...patch } : p)),
    });
  };

  const addPersona = () => {
    const label = draft.assistantName?.trim() || 'Andy';
    const created: Persona = {
      id: `persona_${Date.now()}`,
      name: 'Custom Persona',
      description: 'Tailored assistant behavior',
      systemPrompt: `You are ${label}, a helpful personal AI assistant.`,
      icon: 'sparkles',
    };
    setDraft({
      ...draft,
      personas: [...draft.personas, created],
      activePersonaId: created.id,
    });
    setSelectedPersonaId(created.id);
  };

  const handleSave = async () => {
    const prof = buildCurrentProfile();
    if (!prof) return;
    const nextDraft: AnddySettings = {
      ...draft,
      profiles: draft.profiles.map((p) => (p.id === prof.id ? prof : p)),
    };
    await saveSettings(nextDraft);
    setShowSettings(false);
  };

  return (
    <div className="modal-backdrop" onClick={() => setShowSettings(false)}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div
          style={{
            minHeight: 48,
            padding: '6px 16px',
            borderBottom: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 700, fontSize: 15, marginRight: 4 }}>
              {draft.assistantName?.trim() || 'Andy'} Settings
            </span>
            {(
              [
                ['general', 'General'],
                ['agent', 'Agent'],
                ['models', 'API Models'],
                ['personas', 'Personas & Rules'],
                ['mcp', 'MCP'],
                ['voice', 'Voice & Remote'],
                ['data', 'GitHub & Usage'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                className={`pill-btn ${tab === id ? 'active' : ''}`}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <button className="icon-btn" onClick={() => setShowSettings(false)}>
            <X size={16} />
          </button>
        </div>

        {tab === 'general' ? (
          <div style={{ flex: 1, padding: 20, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>Identity & Workspace</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Assistant Name (Locked)</span>
                <input
                  className="input"
                  value={draft.assistantName?.trim() || 'Andy'}
                  readOnly
                  disabled
                  title="Assistant name is locked and cannot be edited."
                  style={{ opacity: 0.72, cursor: 'not-allowed' }}
                />
                <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                  Fixed name — cannot be edited.
                </span>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Project Display Name (optional)</span>
                <input
                  className="input"
                  placeholder="Leave blank to use folder name"
                  value={draft.projectDisplayName ?? ''}
                  onChange={(e) => setDraft({ ...draft, projectDisplayName: e.target.value })}
                />
              </label>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', padding: '8px 10px', borderRadius: 8, background: 'var(--bg-elevated)', border: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  Active Folder: <code>{draft.workingDirectory}</code>
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={async () => {
                    const picked = await window.anddy.dialog.pickFolder();
                    if (picked) setDraft({ ...draft, workingDirectory: picked });
                  }}
                >
                  Change Folder
                </button>
              </div>
              {/^[a-z]:\\users\\[^\\]+\\?$/i.test(draft.workingDirectory.trim()) && (
                <div style={{ color: '#fcd34d' }}>
                  Warning: Your home folder is currently selected. Pick a dedicated project folder so checkpoints, watchers, and Git sync stay fast and safe.
                </div>
              )}
            </div>

            <div style={{ fontWeight: 600, fontSize: 14, marginTop: 4 }}>Appearance & Layout</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                className={`btn ${draft.theme !== 'light' ? 'btn-primary' : ''}`}
                onClick={() => {
                  setDraft({ ...draft, theme: 'dark' });
                  if (settings?.theme === 'light') void toggleTheme();
                }}
              >
                Dark Theme (Black)
              </button>
              <button
                className={`btn ${draft.theme === 'light' ? 'btn-primary' : ''}`}
                onClick={() => {
                  setDraft({ ...draft, theme: 'light' });
                  if (settings?.theme !== 'light') void toggleTheme();
                }}
              >
                White (Light) Theme
              </button>
              <button
                className={`btn ${draft.alwaysOnTop ? 'btn-primary' : ''}`}
                onClick={() => {
                  setDraft({ ...draft, alwaysOnTop: !draft.alwaysOnTop });
                  void toggleAlwaysOnTop();
                }}
              >
                {draft.alwaysOnTop ? 'Pinned Always on Top' : 'Pin Always on Top'}
              </button>
              <button
                className="btn"
                onClick={() => {
                  setShowSettings(false);
                  setShowCommandPalette(true);
                }}
              >
                Command Palette (Ctrl+K)
              </button>
            </div>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, maxWidth: 280 }}>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Main Workspace Width</span>
              <select
                className="select"
                value={draft.chatWidthMode ?? 'full'}
                onChange={(e) => setDraft({ ...draft, chatWidthMode: e.target.value as ChatWidthMode })}
              >
                <option value="compact">Compact (860px)</option>
                <option value="wide">Wide (1180px)</option>
                <option value="full">Full Screen (100% responsive)</option>
              </select>
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, maxWidth: 320 }}>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Default Link Open Behavior</span>
              <select
                className="select"
                value={draft.linkOpenBehavior ?? 'in_app'}
                onChange={(e) =>
                  setDraft({ ...draft, linkOpenBehavior: e.target.value === 'external' ? 'external' : 'in_app' })
                }
              >
                <option value="in_app">In-App Browser (Sidebar Chromium — Ctrl+Click for External)</option>
                <option value="external">External Browser (Chrome / Edge)</option>
              </select>
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={draft.collapseToolOutput ?? true}
                onChange={(e) => setDraft({ ...draft, collapseToolOutput: e.target.checked })}
              />
              Keep running commands & tool logs collapsed by default
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={Boolean(draft.autoExpandErrors)}
                onChange={(e) => setDraft({ ...draft, autoExpandErrors: e.target.checked })}
              />
              Auto-expand tool card when a command returns an error
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={Boolean(draft.launchOnStartup)}
                onChange={(e) => setDraft({ ...draft, launchOnStartup: e.target.checked })}
              />
              Start on Windows Boot (Minimized in System Tray)
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={contextMenuEnabled}
                onChange={async (e) => {
                  const res = await window.anddy.app.setContextMenuEnabled(e.target.checked);
                  setContextMenuEnabled(res.enabled);
                  setDraft({ ...draft, contextMenuRegistered: res.enabled });
                }}
              />
              Register in Windows Explorer right-click menu (files & folders)
            </label>

            <div style={{ fontWeight: 600, fontSize: 14, marginTop: 4 }}>Updates</div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={draft.autoUpdateEnabled ?? true}
                onChange={(e) => setDraft({ ...draft, autoUpdateEnabled: e.target.checked })}
              />
              Auto-check & download new updates in the background (every 30 min)
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={draft.autoInstallOnQuit ?? true}
                onChange={(e) => setDraft({ ...draft, autoInstallOnQuit: e.target.checked })}
              />
              Auto-install verified updates when closing {draft.assistantName?.trim() || 'Andy'}
            </label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                Installed Version: <strong>v{appVersion || '1.2.3'}</strong>
              </span>
              <button
                className="btn btn-sm"
                disabled={checkingUpdate}
                onClick={async () => {
                  setCheckingUpdate(true);
                  setUpdateMsg(null);
                  try {
                    const res = await window.anddy.app.checkForUpdate();
                    if (res.error) {
                      setUpdateMsg({ text: `Update check failed: ${res.error}` });
                    } else if (res.hasUpdate) {
                      setUpdateMsg({
                        text: `New version v${res.latestVersion} available!`,
                        url: res.downloadUrl || res.releaseUrl,
                        expectedSha256: res.expectedSha256,
                        isExe: Boolean(res.downloadUrl?.endsWith('.exe')),
                      });
                    } else {
                      const stamp = new Date().toLocaleTimeString();
                      setUpdateMsg({
                        text: `Up to date — Installed v${res.currentVersion}, Latest v${res.latestVersion} (checked ${stamp}).`,
                      });
                    }
                  } finally {
                    setCheckingUpdate(false);
                  }
                }}
              >
                {checkingUpdate && <Loader2 size={12} className="spin" />} Check for Updates
              </button>
              {updateMsg && (
                <span style={{ fontSize: 12, color: updateMsg.url ? 'var(--teal)' : 'var(--text-secondary)' }}>
                  {updateMsg.text}{' '}
                  {updateMsg.url && (
                    <button
                      className="btn btn-primary btn-sm"
                      style={{ marginLeft: 6 }}
                      disabled={installingUpdate}
                      onClick={async () => {
                        if (updateMsg.isExe) {
                          setInstallingUpdate(true);
                          setUpdateProgress({ percent: 0, status: 'Starting update download...' });
                          try {
                            const res = await window.anddy.app.downloadAndInstallUpdate(
                              updateMsg.url!,
                              updateMsg.expectedSha256,
                            );
                            if (!res.ok) {
                              setUpdateProgress(null);
                              setUpdateMsg({ ...updateMsg, text: `Update failed: ${res.error || 'Unknown error'}` });
                            }
                          } finally {
                            setInstallingUpdate(false);
                          }
                        } else {
                          void window.anddy.app.openExternal(updateMsg.url!);
                        }
                      }}
                    >
                      {installingUpdate && <Loader2 size={11} className="spin" />}{' '}
                      {updateMsg.isExe ? 'Download & Install' : 'Download Update'}
                    </button>
                  )}
                  {updateProgress && (
                    <div
                      style={{
                        marginTop: 6,
                        padding: '6px 8px',
                        borderRadius: 6,
                        background: 'var(--bg-elevated)',
                        border: '1px solid var(--border-subtle)',
                        fontFamily: 'var(--font-mono)',
                        fontSize: 11,
                        color: 'var(--teal)',
                      }}
                    >
                      {updateProgress.status}
                    </div>
                  )}
                </span>
              )}
            </div>

            <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13.5 }}>System Self-Doctor (1-Click Setup)</div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    Check required tools (`git`, `node`, `python`, `ffmpeg`, Whisper, API Key) and install missing ones.
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={doctorChecking}
                  onClick={async () => {
                    setDoctorChecking(true);
                    setDoctorMsg('');
                    try {
                      setDoctorItems(await window.anddy.doctor.check());
                    } finally {
                      setDoctorChecking(false);
                    }
                  }}
                >
                  {doctorChecking ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />} Re-check
                </button>
              </div>
              {doctorProgress && (
                <div
                  style={{
                    padding: '6px 8px',
                    borderRadius: 6,
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border-subtle)',
                    fontFamily: 'var(--font-mono)',
                    fontSize: 11,
                    color: 'var(--teal)',
                  }}
                >
                  {doctorProgress}
                </div>
              )}
              {doctorMsg && <div style={{ fontSize: 11.5, color: 'var(--teal)' }}>{doctorMsg}</div>}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 7 }}>
                {doctorItems.map((item) => (
                  <div
                    key={item.id}
                    style={{
                      padding: '8px 10px',
                      borderRadius: 8,
                      border: `1px solid ${item.ok ? 'rgba(20,184,166,0.35)' : 'rgba(239,68,68,0.35)'}`,
                      background: 'var(--bg-elevated)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, fontWeight: 600 }}>
                        {item.ok ? <CheckCircle2 size={12} color="var(--teal)" /> : <XCircle size={12} color="#ef4444" />}
                        <span>{item.label}</span>
                      </div>
                      <div style={{ fontSize: 10.5, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.version ? `${item.version} · ` : ''}{item.detail}
                      </div>
                    </div>
                    {!item.ok && item.canInstall && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        style={{ fontSize: 11, height: 24, flexShrink: 0 }}
                        disabled={doctorInstallingId === item.id}
                        onClick={async () => {
                          setDoctorInstallingId(item.id);
                          setDoctorProgress(`Preparing ${item.label}...`);
                          setDoctorMsg('');
                          try {
                            const res = await window.anddy.doctor.install(item.id);
                            setDoctorItems(res.items);
                            setDoctorMsg(res.message);
                          } finally {
                            setDoctorInstallingId(null);
                            setDoctorProgress('');
                          }
                        }}
                      >
                        {doctorInstallingId === item.id ? <Loader2 size={11} className="spin" /> : item.installLabel || 'Install'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : tab === 'agent' ? (
          <div style={{ flex: 1, padding: 20, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>Intent, Clarification & Execution</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Default Mode</span>
                <select
                  className="select"
                  value={draft.agentMode}
                  onChange={(e) => setDraft({ ...draft, agentMode: e.target.value as AgentMode })}
                >
                  <option value="ask">Ask (Read-Only Q&A)</option>
                  <option value="plan">Plan (Inspect & Approve First)</option>
                  <option value="agent">Agent (Smart Intent + Execute)</option>
                  <option value="goal">Goal (Continuous Autonomous)</option>
                </select>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Clarification Policy</span>
                <select
                  className="select"
                  value={draft.clarificationPolicy ?? 'when_ambiguous'}
                  onChange={(e) => setDraft({ ...draft, clarificationPolicy: e.target.value as ClarificationPolicy })}
                >
                  <option value="always_ask">Always Ask Before Changes</option>
                  <option value="when_ambiguous">Ask When Ambiguous (Recommended)</option>
                  <option value="autonomous">Autonomous (Only Ask If Blocked)</option>
                </select>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Auto-Continue Command Retries (0–5)</span>
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={5}
                  value={draft.maxCommandRetries ?? 3}
                  onChange={(e) => setDraft({ ...draft, maxCommandRetries: Math.max(0, Math.min(5, Number(e.target.value) || 0)) })}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Command Timeout (seconds)</span>
                <input
                  className="input"
                  type="number"
                  min={15}
                  max={600}
                  value={draft.commandTimeoutSec ?? 90}
                  onChange={(e) => setDraft({ ...draft, commandTimeoutSec: Math.max(15, Math.min(600, Number(e.target.value) || 90)) })}
                />
              </label>
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={draft.enableAssistantTools}
                onChange={(e) => setDraft({ ...draft, enableAssistantTools: e.target.checked })}
              />
              Enable Autonomous Agent Tools (Files, Terminal, Browser, Vision, Media Gen)
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={draft.autoApproveActions}
                onChange={(e) => setDraft({ ...draft, autoApproveActions: e.target.checked })}
              />
              Auto-Run Commands Without Asking Approval
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={draft.autoLearnBrain}
                onChange={(e) => setDraft({ ...draft, autoLearnBrain: e.target.checked })}
              />
              Hermes Brain Auto-Learn (Save preferences & skills automatically)
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={draft.autoFailover ?? true}
                onChange={(e) => setDraft({ ...draft, autoFailover: e.target.checked })}
              />
              Smart Auto-Failover (Also tries backup/same-key models on 429/5xx/timeouts)
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={Boolean(draft.secondOpinionEnabled)}
                onChange={(e) => setDraft({ ...draft, secondOpinionEnabled: e.target.checked })}
              />
              Coder + Reviewer Second-Opinion Mode (Auto-review edited files with a different model)
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={Boolean(draft.gitSandboxEnabled)}
                onChange={(e) => setDraft({ ...draft, gitSandboxEnabled: e.target.checked })}
              />
              Auto-Start Safe Git Branch Sandbox before file edits (in Git repos)
            </label>
            {(draft.modelPool ?? []).some((m) => m.role === 'embed') && (
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, maxWidth: 360 }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>RAG Embedding Model</span>
                <select
                  className="select"
                  value={draft.ragEmbeddingModel ?? ''}
                  onChange={(e) => setDraft({ ...draft, ragEmbeddingModel: e.target.value })}
                >
                  <option value="">Auto (Best Available)</option>
                  {(draft.modelPool ?? [])
                    .filter((m) => m.role === 'embed')
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.id}
                      </option>
                    ))}
                </select>
              </label>
            )}

            <div style={{ fontWeight: 600, fontSize: 14, marginTop: 6 }}>Per-Role Model Pinning</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              {(
                [
                  ['research', 'Research Specialist'],
                  ['coder', 'Fast Coder'],
                  ['vision', 'Vision Analyzer'],
                  ['image', 'Image Generator'],
                  ['video', 'Video Generator'],
                ] as const
              ).map(([roleKey, label]) => (
                <label key={roleKey} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{label}</span>
                  <select
                    className="select"
                    value={draft.roleAssignments?.[roleKey] || ''}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        roleAssignments: { ...(draft.roleAssignments ?? {}), [roleKey]: e.target.value || undefined },
                      })
                    }
                  >
                    <option value="">Auto (Best Available)</option>
                    {draft.profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.model})
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </div>
        ) : tab === 'voice' ? (
          <div style={{ flex: 1, padding: 20, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>
              Offline Voice Typing (Bangla & English Whisper)
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '10px 12px',
                borderRadius: 8,
                border: '1px solid var(--border-subtle)',
                background: 'var(--bg-elevated)',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                {offlineVoice?.installed ? (
                  <span style={{ color: 'var(--teal)', fontWeight: 600 }}>
                    Offline Whisper Engine Installed (Works without any Voice API key)
                  </span>
                ) : (
                  <span>
                    Optional ~150 MB local Whisper fallback (whisper.cpp + ggml-base) for Bangla & English voice input without Gemini/OpenAI keys.
                  </span>
                )}
              </div>
              <button
                className="btn btn-sm btn-primary"
                disabled={installingVoice}
                onClick={async () => {
                  setInstallingVoice(true);
                  setVoiceProgress({ percent: 0, status: 'Starting download...' });
                  try {
                    const nextStatus = await window.anddy.voice.installOffline();
                    setOfflineVoice(nextStatus);
                    setVoiceProgress(null);
                  } catch (err) {
                    setVoiceProgress(null);
                    setStatus({
                      ok: false,
                      text: `Offline voice install failed: ${err instanceof Error ? err.message : String(err)}`,
                    });
                  } finally {
                    setInstallingVoice(false);
                  }
                }}
              >
                {installingVoice && <Loader2 size={12} className="spin" />}
                {offlineVoice?.installed
                  ? 'Reinstall Offline Voice'
                  : installingVoice
                    ? `${voiceProgress?.percent ?? 0}%`
                    : 'Download Offline Voice'}
              </button>
              {installingVoice && voiceProgress && (
                <pre
                  style={{
                    width: '100%',
                    margin: '4px 0 0',
                    padding: '6px 9px',
                    borderRadius: 6,
                    background: '#05070c',
                    color: 'var(--teal)',
                    fontFamily: 'var(--font-mono)',
                    fontSize: 11,
                    overflowX: 'auto',
                    whiteSpace: 'pre',
                  }}
                >
                  {voiceProgress.status}
                </pre>
              )}
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={Boolean(draft.handsFreeVoice)}
                onChange={(e) => setDraft({ ...draft, handsFreeVoice: e.target.checked })}
              />
              Enable Hands-Free Voice Mode by default (auto-send on silence + read replies aloud)
            </label>

            <div style={{ fontWeight: 600, fontSize: 14, marginTop: 4 }}>
              Phone ↔ PC Companion Bridge (QR Pairing)
            </div>
            <div
              style={{
                padding: 12,
                borderRadius: 10,
                border: '1px solid var(--border-subtle)',
                background: 'var(--bg-elevated)',
                display: 'flex',
                gap: 14,
                alignItems: 'center',
                flexWrap: 'wrap',
              }}
            >
              {companionStatus?.qrDataUrl && (
                <img
                  src={companionStatus.qrDataUrl}
                  alt="Companion QR Code"
                  style={{ width: 96, height: 96, borderRadius: 8, background: '#fff', padding: 4 }}
                />
              )}
              <div style={{ flex: 1, minWidth: 200, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  {companionStatus?.running ? (
                    <>
                      <div>
                        <strong style={{ color: 'var(--teal)' }}>Bridge Active</strong> at{' '}
                        <code>{companionStatus.urls[0]}</code>
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                        Token: <code>{companionStatus.token}</code>
                      </div>
                    </>
                  ) : (
                    'Start the local Wi-Fi bridge to control PC, view live chats, and approve commands from mobile.'
                  )}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  {companionStatus?.running ? (
                    <button
                      className="btn btn-sm btn-danger"
                      onClick={async () => setCompanionStatus(await window.anddy.companion.stop())}
                    >
                      Stop Companion Bridge
                    </button>
                  ) : (
                    <button
                      className="btn btn-sm btn-primary"
                      onClick={async () => setCompanionStatus(await window.anddy.companion.start())}
                    >
                      Start Companion Bridge & Generate QR
                    </button>
                  )}
                </div>

                <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ fontSize: 12, fontWeight: 600 }}>Connect Phone / Client to PC Companion</div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <input
                      className="input"
                      style={{ flex: 2, minWidth: 160, height: 28, fontSize: 12 }}
                      placeholder="PC URL (e.g. http://192.168.1.10:47910)"
                      value={draft.companionUrl || ''}
                      onChange={(e) => setDraft({ ...draft, companionUrl: e.target.value })}
                    />
                    <input
                      className="input"
                      style={{ flex: 1, minWidth: 120, height: 28, fontSize: 12 }}
                      type="password"
                      placeholder="Companion Token"
                      value={draft.companionToken || ''}
                      onChange={(e) => setDraft({ ...draft, companionToken: e.target.value })}
                    />
                    <button
                      className="btn btn-sm"
                      disabled={remoteBusy || !draft.companionUrl?.trim()}
                      onClick={async () => {
                        setRemoteBusy(true);
                        setRemoteResult('');
                        try {
                          const base = (draft.companionUrl || '').replace(/\/+$/, '');
                          const r = await fetch(`${base}/api/state`, {
                            headers: { 'x-andy-token': (draft.companionToken || '').trim() },
                            signal: AbortSignal.timeout(5000),
                          });
                          const j = (await r.json()) as { ok?: boolean; workingDirectory?: string; error?: string };
                          setRemoteResult(
                            r.ok && j.ok
                              ? `Connected! PC Folder: ${j.workingDirectory}`
                              : `Error ${r.status}: ${j.error || 'Auth failed'}`,
                          );
                        } catch (err) {
                          setRemoteResult(err instanceof Error ? err.message : String(err));
                        } finally {
                          setRemoteBusy(false);
                        }
                      }}
                    >
                      Test PC
                    </button>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      className="input"
                      style={{ flex: 1, height: 28, fontSize: 12 }}
                      placeholder="Send command/prompt to paired PC..."
                      value={remotePrompt}
                      onChange={(e) => setRemotePrompt(e.target.value)}
                    />
                    <button
                      className="btn btn-sm btn-primary"
                      disabled={remoteBusy || !remotePrompt.trim() || !draft.companionUrl?.trim()}
                      onClick={async () => {
                        setRemoteBusy(true);
                        setRemoteResult('');
                        try {
                          const base = (draft.companionUrl || '').replace(/\/+$/, '');
                          const r = await fetch(`${base}/api/send`, {
                            method: 'POST',
                            headers: {
                              'Content-Type': 'application/json',
                              'x-andy-token': (draft.companionToken || '').trim(),
                            },
                            body: JSON.stringify({ prompt: remotePrompt.trim() }),
                            signal: AbortSignal.timeout(8000),
                          });
                          const j = (await r.json()) as { ok?: boolean; chatId?: string; error?: string };
                          setRemoteResult(
                            r.ok && j.ok ? `Sent to PC (chat ${j.chatId})` : `Failed: ${j.error || r.status}`,
                          );
                          if (r.ok && j.ok) setRemotePrompt('');
                        } catch (err) {
                          setRemoteResult(err instanceof Error ? err.message : String(err));
                        } finally {
                          setRemoteBusy(false);
                        }
                      }}
                    >
                      Send to PC
                    </button>
                  </div>
                  {remoteResult && <div style={{ fontSize: 11.5, color: 'var(--teal)' }}>{remoteResult}</div>}
                </div>
              </div>
            </div>

            <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>Telegram Bot Remote Control</div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    Control {draft.assistantName?.trim() || 'Andy'} from anywhere (outside Wi-Fi): send prompts, `/status`, `/screen`, and approve actions.
                  </div>
                </div>
                <span style={{ fontSize: 11.5, color: telegramStatus?.running ? 'var(--teal)' : 'var(--text-muted)' }}>
                  {telegramStatus?.running ? `Running (@${telegramStatus.botUsername || 'bot'})` : 'Stopped'}
                </span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>Bot Token (from @BotFather)</span>
                  <input
                    className="input"
                    type="password"
                    placeholder="123456:ABC-DEF..."
                    value={draft.telegramBotToken ?? ''}
                    onChange={(e) => setDraft({ ...draft, telegramBotToken: e.target.value })}
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>Allowed Chat ID(s) (send /myid to bot)</span>
                  <input
                    className="input"
                    placeholder="e.g. 987654321"
                    value={draft.telegramChatId ?? ''}
                    onChange={(e) => setDraft({ ...draft, telegramChatId: e.target.value })}
                  />
                </label>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={telegramBusy}
                  onClick={async () => {
                    setTelegramBusy(true);
                    setTelegramMsg('');
                    try {
                      const st = await window.anddy.telegram.start(draft.telegramBotToken, draft.telegramChatId);
                      setTelegramStatus(st);
                      setDraft({ ...draft, telegramEnabled: st.running });
                      setTelegramMsg(st.running ? `Connected as @${st.botUsername}` : st.lastError || 'Failed to start bot');
                    } finally {
                      setTelegramBusy(false);
                    }
                  }}
                >
                  {telegramBusy && <Loader2 size={12} className="spin" />} Start Bot
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={telegramBusy || !telegramStatus?.running}
                  onClick={async () => {
                    setTelegramBusy(true);
                    try {
                      const st = await window.anddy.telegram.stop();
                      setTelegramStatus(st);
                      setDraft({ ...draft, telegramEnabled: false });
                      setTelegramMsg('Bot stopped.');
                    } finally {
                      setTelegramBusy(false);
                    }
                  }}
                >
                  Stop Bot
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={!telegramStatus?.running}
                  onClick={async () => {
                    const res = await window.anddy.telegram.testSend();
                    setTelegramMsg(res.ok ? 'Test message sent!' : res.error || 'Send failed.');
                  }}
                >
                  Send Test Message
                </button>
                {telegramMsg && <span style={{ fontSize: 11.5, color: 'var(--teal)' }}>{telegramMsg}</span>}
              </div>
            </div>

            <div style={{ fontWeight: 600, fontSize: 14, marginTop: 4 }}>Global Keyboard Shortcuts</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 12 }}>
              {[
                ['Ctrl + Shift + Space', 'Toggle main window'],
                ['Ctrl + Shift + H / Alt + Space', 'Spotlight HUD'],
                ['Ctrl + Shift + M', 'Voice typing'],
                ['Ctrl + Shift + S', 'Capture screen'],
                ['Ctrl + Shift + A', 'Snip & Annotate'],
                ['Ctrl + K', 'Command Palette'],
              ].map(([k, d]) => (
                <div
                  key={k}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '6px 10px',
                    borderRadius: 7,
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <code>{k}</code>
                  <span style={{ color: 'var(--text-secondary)' }}>{d}</span>
                </div>
              ))}
            </div>
          </div>
        ) : tab === 'data' ? (
          <div style={{ flex: 1, padding: 20, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>GitHub Sync Defaults & Checkpoints</div>
            <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Default GitHub Repo (owner/repo)</span>
                <input
                  className="input"
                  placeholder="owner/repo"
                  value={draft.githubRepo ?? ''}
                  onChange={(e) => setDraft({ ...draft, githubRepo: e.target.value })}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Keep Checkpoints (5–50)</span>
                <input
                  className="input"
                  type="number"
                  min={5}
                  max={50}
                  value={draft.checkpointLimit ?? 20}
                  onChange={(e) =>
                    setDraft({ ...draft, checkpointLimit: Math.max(5, Math.min(50, Number(e.target.value) || 20)) })
                  }
                />
              </label>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  const list = await window.anddy.checkpoints.list();
                  for (const ck of list) {
                    await window.anddy.checkpoints.delete(ck.id);
                  }
                  setDataMsg(`Cleared ${list.length} workspace checkpoint(s).`);
                }}
              >
                Clear All Checkpoints
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  const safeExport = {
                    ...draft,
                    githubPat: '',
                    companionToken: '',
                    telegramBotToken: '',
                    profiles: draft.profiles.map((p) => ({ ...p, apiKey: '' })),
                  };
                  await window.anddy.dialog.exportJson(
                    'andy-settings-backup',
                    JSON.stringify(safeExport, null, 2),
                  );
                  setDataMsg('Exported settings backup as JSON (API keys & tokens stripped for safety).');
                }}
              >
                Export Settings (No Secrets)
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  const att = await window.anddy.dialog.pickTextFile();
                  if (!att?.content) return;
                  try {
                    const parsed = JSON.parse(att.content) as Partial<AnddySettings>;
                    if (!parsed || typeof parsed !== 'object') throw new Error('Invalid JSON');
                    setDraft({
                      ...draft,
                      ...parsed,
                      profiles: draft.profiles,
                      assistantName: draft.assistantName,
                      githubPat: draft.githubPat,
                      companionToken: draft.companionToken,
                      telegramBotToken: draft.telegramBotToken,
                    });
                    setDataMsg('Imported non-secret settings into draft. Click Save Settings to apply.');
                  } catch (err) {
                    setDataMsg(`Import failed: ${err instanceof Error ? err.message : String(err)}`);
                  }
                }}
              >
                Import Settings JSON
              </button>
            </div>
            {dataMsg && <div style={{ fontSize: 11.5, color: 'var(--teal)' }}>{dataMsg}</div>}

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 }}>
              <span style={{ fontWeight: 600, fontSize: 14 }}>Model Usage, Latency & Telemetry</span>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  className="btn btn-sm"
                  onClick={async () => setTelemetry(await window.anddy.telemetry.getSummary())}
                >
                  Refresh
                </button>
                <button
                  className="btn btn-sm"
                  onClick={async () => {
                    await window.anddy.telemetry.clear();
                    setTelemetry([]);
                  }}
                >
                  Clear
                </button>
              </div>
            </div>
            {telemetry.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                No model telemetry recorded yet. Stats appear automatically after chatting.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {telemetry.map((t) => (
                  <div
                    key={t.profileId}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '2fr 1fr 1fr 1fr 1fr',
                      gap: 8,
                      padding: '6px 10px',
                      borderRadius: 8,
                      background: 'var(--bg-elevated)',
                      border: '1px solid var(--border-subtle)',
                      fontSize: 11.5,
                    }}
                  >
                    <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {t.profileName}
                    </span>
                    <span>{t.calls} calls</span>
                    <span style={{ color: t.errors > 0 ? '#fca5a5' : 'var(--teal)' }}>{t.errors} err</span>
                    <span>{Math.round((t.totalPromptTokens + t.totalCompletionTokens) / 1000)}k tok</span>
                    <span>{t.avgLatencyMs} ms</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : tab === 'mcp' ? (
          <div style={{ flex: 1, padding: 20, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>Model Context Protocol (MCP) Servers</div>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
              Connect external Stdio commands or HTTP JSON-RPC MCP servers so {draft.assistantName?.trim() || 'Andy'} can automatically discover and invoke their tools.
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>1-Click Presets:</span>
              {MCP_PRESETS.map((preset) => (
                <button
                  key={preset.name}
                  className="pill-btn"
                  style={{ height: 24, fontSize: 11 }}
                  onClick={() => {
                    const entry: McpServerConfig = {
                      id: `mcp_${preset.name.toLowerCase().replace(/[^a-z0-9]/g, '')}_${Date.now().toString(36).slice(-4)}`,
                      name: preset.name,
                      transport: 'stdio',
                      command: preset.command,
                      args: preset.args,
                      enabled: true,
                    };
                    setDraft({ ...draft, mcpServers: [...(draft.mcpServers ?? []), entry] });
                  }}
                >
                  <Plus size={11} /> {preset.name}
                </button>
              ))}
            </div>
            <div
              style={{
                padding: 12,
                borderRadius: 10,
                border: '1px solid var(--border-subtle)',
                background: 'var(--bg-elevated)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  className="input"
                  style={{ flex: 1, minWidth: 160 }}
                  placeholder="Server name (e.g. filesystem)"
                  value={mcpName}
                  onChange={(e) => setMcpName(e.target.value)}
                />
                <select
                  className="select"
                  value={mcpTransport}
                  onChange={(e) => setMcpTransport(e.target.value === 'http' ? 'http' : 'stdio')}
                >
                  <option value="stdio">Stdio Command</option>
                  <option value="http">HTTP Endpoint</option>
                </select>
              </div>
              {mcpTransport === 'stdio' ? (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <input
                    className="input"
                    style={{ width: 140 }}
                    placeholder="Command (e.g. npx)"
                    value={mcpCommand}
                    onChange={(e) => setMcpCommand(e.target.value)}
                  />
                  <input
                    className="input"
                    style={{ flex: 1, minWidth: 220 }}
                    placeholder="Args separated by space"
                    value={mcpArgs}
                    onChange={(e) => setMcpArgs(e.target.value)}
                  />
                </div>
              ) : (
                <input
                  className="input"
                  placeholder="https://example.com/mcp"
                  value={mcpUrl}
                  onChange={(e) => setMcpUrl(e.target.value)}
                />
              )}
              <div>
                <button
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    const name = mcpName.trim();
                    if (!name) return;
                    const entry: McpServerConfig = {
                      id: `mcp_${Date.now().toString(36)}`,
                      name,
                      transport: mcpTransport,
                      command: mcpTransport === 'stdio' ? mcpCommand.trim() : undefined,
                      args: mcpTransport === 'stdio' ? mcpArgs.trim().split(/\s+/).filter(Boolean) : undefined,
                      url: mcpTransport === 'http' ? mcpUrl.trim() : undefined,
                      enabled: true,
                    };
                    setDraft({ ...draft, mcpServers: [...(draft.mcpServers ?? []), entry] });
                    setMcpName('');
                  }}
                >
                  <Plus size={13} /> Add MCP Server
                </button>
              </div>
            </div>

            {(draft.mcpServers ?? []).length === 0 ? (
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>No MCP servers configured yet.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {(draft.mcpServers ?? []).map((srv) => {
                  const res = mcpInspectResult[srv.id];
                  return (
                    <div
                      key={srv.id}
                      style={{
                        padding: 10,
                        borderRadius: 8,
                        border: '1px solid var(--border-subtle)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <input
                          type="checkbox"
                          checked={srv.enabled}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              mcpServers: (draft.mcpServers ?? []).map((item) =>
                                item.id === srv.id ? { ...item, enabled: e.target.checked } : item,
                              ),
                            })
                          }
                        />
                        <strong style={{ fontSize: 13 }}>{srv.name}</strong>
                        <span style={{ fontSize: 11, color: 'var(--text-muted)', flex: 1 }}>
                          {srv.transport === 'stdio' ? `${srv.command} ${(srv.args ?? []).join(' ')}` : srv.url}
                        </span>
                        <button
                          className="btn btn-sm"
                          onClick={async () => {
                            const r = await window.anddy.mcp.listTools(srv);
                            setMcpInspectResult((prev) => ({
                              ...prev,
                              [srv.id]: r.ok
                                ? {
                                    ok: true,
                                    text:
                                      r.tools.length > 0
                                        ? `${r.tools.length} tool(s): ${r.tools.map((t) => t.name).join(', ')}`
                                        : 'Connected (0 tools advertised)',
                                  }
                                : { ok: false, text: r.error || 'Connection failed' },
                            }));
                          }}
                        >
                          Test & Discover
                        </button>
                        <button
                          className="icon-btn"
                          title="Delete server"
                          onClick={() =>
                            setDraft({
                              ...draft,
                              mcpServers: (draft.mcpServers ?? []).filter((item) => item.id !== srv.id),
                            })
                          }
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                      {res && (
                        <div style={{ fontSize: 11.5, color: res.ok ? 'var(--teal)' : '#fca5a5' }}>{res.text}</div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : tab === 'models' ? (
          <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
            <div
              style={{
                width: 240,
                borderRight: '1px solid var(--border-subtle)',
                padding: 12,
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: 14,
              }}
            >
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6, textTransform: 'uppercase' }}>
                  Profiles
                </div>
                {draft.profiles.map((p) => (
                  <div
                    key={p.id}
                    className={`chat-row ${currentProfile?.id === p.id ? 'selected' : ''}`}
                    onClick={() => selectProfile(p.id)}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</div>
                      <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                        {p.model} {draft.activeProfileId === p.id ? '· Active' : ''}
                      </div>
                    </div>
                    {draft.profiles.length > 1 && (
                      <button
                        className="icon-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteProfile(p.id);
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                    Local Models
                  </span>
                  <button
                    className="btn btn-sm"
                    style={{ height: 22, fontSize: 10.5 }}
                    disabled={scanningLocal}
                    onClick={async () => {
                      setScanningLocal(true);
                      try {
                        setLocalModels(await window.anddy.llm.discoverLocal());
                      } finally {
                        setScanningLocal(false);
                      }
                    }}
                  >
                    {scanningLocal ? <Loader2 size={10} className="spin" /> : <RefreshCw size={10} />} Scan
                  </button>
                </div>
                {localModels.map((lm) => (
                  <button
                    key={`${lm.provider}-${lm.model}`}
                    className="btn btn-sm"
                    style={{ width: '100%', justifyContent: 'flex-start', marginBottom: 4 }}
                    onClick={() => {
                      const created: ModelProfile = {
                        id: `profile_${Date.now().toString(36)}`,
                        name: lm.name,
                        protocol: 'openai-compatible',
                        capability: 'text',
                        baseUrl: lm.baseUrl,
                        apiKey: '',
                        model: lm.model,
                        temperature: 0.4,
                      };
                      setDraft({
                        ...draft,
                        profiles: [...draft.profiles, created],
                        activeProfileId: created.id,
                      });
                      selectProfile(created.id);
                    }}
                  >
                    <Plus size={12} /> {lm.name}
                  </button>
                ))}
              </div>

              <div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6, textTransform: 'uppercase' }}>
                  Add Preset
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {MODEL_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      className="btn btn-sm"
                      style={{ justifyContent: 'flex-start' }}
                      onClick={() => addFromPreset(preset)}
                    >
                      <Plus size={12} /> {preset.name}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div style={{ flex: 1, padding: 18, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
              {currentProfile && (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontWeight: 600, fontSize: 14 }}>{currentProfile.name}</span>
                    <button
                      className={`btn btn-sm ${draft.activeProfileId === currentProfile.id ? 'btn-primary' : ''}`}
                      onClick={() => setDraft({ ...draft, activeProfileId: currentProfile.id })}
                    >
                      {draft.activeProfileId === currentProfile.id ? 'Active Model' : 'Set as Active'}
                    </button>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Name</span>
                      <input
                        className="input"
                        value={currentProfile.name}
                        onChange={(e) => updateProfile({ name: e.target.value })}
                      />
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Role / Capability</span>
                      <select
                        className="select"
                        value={currentProfile.capability || 'text'}
                        onChange={(e) => updateProfile({ capability: e.target.value as ModelCapability })}
                      >
                        <option value="text">Text / Agent Reasoning</option>
                        <option value="image">Image Generation (Imagen 3 / Flux / DALL-E)</option>
                        <option value="video">Video Generation (Veo 2 / Custom)</option>
                        <option value="vision">Vision / Image Analysis</option>
                        <option value="audio">Audio / Speech-to-Text</option>
                      </select>
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Protocol</span>
                      <select
                        className="select"
                        value={currentProfile.protocol}
                        onChange={(e) => updateProfile({ protocol: e.target.value as ApiProtocol })}
                      >
                        <option value="openai-compatible">OpenAI-Compatible (NIM / OpenAI / Ollama)</option>
                        <option value="gemini">Google Gemini API</option>
                        <option value="anthropic">Anthropic Messages API</option>
                      </select>
                    </label>
                  </div>

                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Base URL</span>
                    <input
                      className="input"
                      value={currentProfile.baseUrl}
                      onChange={(e) => updateProfile({ baseUrl: e.target.value })}
                    />
                  </label>

                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      API Key (encrypted locally on Windows; blank for Ollama/LM Studio)
                    </span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input
                        className="input"
                        style={{ flex: 1 }}
                        type={showKey ? 'text' : 'password'}
                        value={currentProfile.apiKey}
                        onChange={(e) => updateProfile({ apiKey: e.target.value })}
                        placeholder="nvapi-... / sk-... / AIza..."
                      />
                      <button
                        className="btn"
                        type="button"
                        title="Paste API key from clipboard"
                        onClick={() => {
                          void window.anddy.clipboard.readText().then((raw) => {
                            const cleaned = raw.trim().replace(/^Bearer\s+/i, '').replace(/^["']|["']$/g, '');
                            if (cleaned) updateProfile({ apiKey: cleaned });
                          });
                        }}
                      >
                        <ClipboardPaste size={14} /> Paste
                      </button>
                      <button className="btn" type="button" onClick={() => setShowKey((v) => !v)}>
                        {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                      </button>
                    </div>
                  </label>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Model ID</span>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <input
                        className="input"
                        style={{ flex: 1 }}
                        value={currentProfile.model}
                        onChange={(e) => updateProfile({ model: e.target.value })}
                      />
                      <button className="btn" type="button" onClick={() => void handleFetchModels()} disabled={fetching}>
                        {fetching ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Fetch Models
                      </button>
                      <button
                        className="btn btn-primary"
                        type="button"
                        disabled={syncingPool}
                        title="Scan all models available from this API key and categorize them for auto-routing & failover inside the same chat"
                        onClick={async () => {
                          const prof = buildCurrentProfile();
                          if (!prof) return;
                          setSyncingPool(true);
                          setPoolMsg('');
                          try {
                            const res = await window.anddy.llm.syncModelPool(prof);
                            if (res.ok) {
                              setDraft({ ...draft, modelPool: res.entries, modelPoolSyncedAt: Date.now() });
                              const summary = Object.entries(res.counts)
                                .map(([role, n]) => `${role}: ${n}`)
                                .join(' · ');
                              setPoolMsg(`Connected ${res.entries.length} models (${summary})`);
                            } else {
                              setPoolMsg(res.error || 'Model pool sync failed.');
                            }
                          } finally {
                            setSyncingPool(false);
                          }
                        }}
                      >
                        {syncingPool ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Sync Pool
                      </button>
                    </div>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, marginTop: 4 }}>
                      <input
                        type="checkbox"
                        checked={draft.autoRouteModels ?? true}
                        onChange={(e) => setDraft({ ...draft, autoRouteModels: e.target.checked })}
                      />
                      Auto-route & failover across synced models inside the same chat ({draft.modelPool?.length ?? 0} in pool)
                    </label>
                    {poolMsg && <div style={{ fontSize: 11.5, color: 'var(--teal)' }}>{poolMsg}</div>}
                    {(draft.modelPool?.length ?? 0) > 0 && (
                      <>
                        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 2 }}>
                          {Object.entries(
                            (draft.modelPool ?? []).reduce<Record<string, number>>((acc, e) => {
                              acc[e.role] = (acc[e.role] ?? 0) + 1;
                              return acc;
                            }, {}),
                          ).map(([role, count]) => (
                            <span key={role} className="badge">
                              {role}: {count}
                            </span>
                          ))}
                        </div>
                        <div
                          style={{
                            maxHeight: 150,
                            overflowY: 'auto',
                            marginTop: 4,
                            padding: 6,
                            borderRadius: 7,
                            background: 'var(--bg-elevated)',
                            border: '1px solid var(--border-subtle)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 4,
                          }}
                        >
                          {(draft.modelPool ?? []).slice(0, 60).map((m) => (
                            <div
                              key={`${m.baseUrl}|${m.id}`}
                              style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 11 }}
                            >
                              <span style={{ fontFamily: 'var(--font-mono)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {m.id}
                              </span>
                              <span style={{ color: 'var(--teal)', flexShrink: 0 }}>
                                {m.role} · {(m.capabilities ?? []).slice(0, 2).join(', ') || 'Chat'}
                              </span>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                    {fetchedModels.length > 0 && (
                      <select
                        className="select"
                        value={currentProfile.model}
                        onChange={(e) => updateProfile({ model: e.target.value })}
                      >
                        {fetchedModels.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Temperature</span>
                      <input
                        className="input"
                        type="number"
                        step="0.1"
                        min="0"
                        max="2"
                        value={currentProfile.temperature ?? 0.4}
                        onChange={(e) => updateProfile({ temperature: Number(e.target.value) })}
                      />
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Top P</span>
                      <input
                        className="input"
                        type="number"
                        step="0.05"
                        min="0"
                        max="1"
                        value={currentProfile.topP ?? ''}
                        placeholder="default"
                        onChange={(e) =>
                          updateProfile({ topP: e.target.value === '' ? undefined : Number(e.target.value) })
                        }
                      />
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Max Tokens</span>
                      <input
                        className="input"
                        type="number"
                        min="0"
                        value={currentProfile.maxTokens ?? 0}
                        onChange={(e) => updateProfile({ maxTokens: Number(e.target.value) || undefined })}
                      />
                    </label>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Custom Headers (JSON)</span>
                      <textarea
                        className="input"
                        style={{ height: 66, padding: 8, fontFamily: 'var(--font-mono)', fontSize: 12 }}
                        value={headersJson}
                        onChange={(e) => setHeadersJson(e.target.value)}
                      />
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Extra Body Params (JSON)</span>
                      <textarea
                        className="input"
                        style={{ height: 66, padding: 8, fontFamily: 'var(--font-mono)', fontSize: 12 }}
                        value={extraBodyJson}
                        onChange={(e) => setExtraBodyJson(e.target.value)}
                      />
                    </label>
                  </div>

                  {status && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '8px 12px',
                        borderRadius: 8,
                        background: status.ok ? 'var(--success-soft)' : 'var(--danger-soft)',
                        color: status.ok ? '#86efac' : '#fca5a5',
                        fontSize: 12.5,
                      }}
                    >
                      {status.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
                      <span>{status.text}</span>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
            <div style={{ width: 230, borderRight: '1px solid var(--border-subtle)', padding: 12, overflowY: 'auto' }}>
              <button className="btn btn-primary btn-sm" style={{ width: '100%', marginBottom: 10 }} onClick={addPersona}>
                <Plus size={13} /> New Persona
              </button>
              {draft.personas.map((p) => (
                <div
                  key={p.id}
                  className={`chat-row ${currentPersona?.id === p.id ? 'selected' : ''}`}
                  onClick={() => setSelectedPersonaId(p.id)}
                >
                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {p.name}
                  </span>
                </div>
              ))}
            </div>
            <div style={{ flex: 1, padding: 18, display: 'flex', flexDirection: 'column', gap: 12, overflowY: 'auto' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 10, paddingBottom: 10, borderBottom: '1px solid var(--border-subtle)' }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Preferred Reply Language</span>
                  <select
                    className="select"
                    value={draft.replyLanguage ?? 'auto'}
                    onChange={(e) => setDraft({ ...draft, replyLanguage: e.target.value as ReplyLanguage })}
                  >
                    <option value="auto">Auto (Match User)</option>
                    <option value="bn">বাংলা (Bangla)</option>
                    <option value="en">English</option>
                  </select>
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Global Instructions (Always Applied)</span>
                  <textarea
                    className="input"
                    style={{ height: 52, padding: 8, resize: 'vertical', fontSize: 12 }}
                    placeholder="e.g. Always explain before editing, keep answers concise, use PowerShell syntax..."
                    value={draft.globalInstructions ?? ''}
                    onChange={(e) => setDraft({ ...draft, globalInstructions: e.target.value })}
                  />
                </label>
              </div>
              {currentPersona && (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontWeight: 600 }}>{currentPersona.name}</span>
                    <button
                      className={`btn btn-sm ${draft.activePersonaId === currentPersona.id ? 'btn-primary' : ''}`}
                      onClick={() => setDraft({ ...draft, activePersonaId: currentPersona.id })}
                    >
                      {draft.activePersonaId === currentPersona.id ? 'Active Persona' : 'Set as Active'}
                    </button>
                  </div>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      {currentPersona.id === 'persona-anddy' ? 'Name (Locked)' : 'Name'}
                    </span>
                    <input
                      className="input"
                      value={currentPersona.name}
                      readOnly={currentPersona.id === 'persona-anddy'}
                      disabled={currentPersona.id === 'persona-anddy'}
                      style={currentPersona.id === 'persona-anddy' ? { opacity: 0.72, cursor: 'not-allowed' } : undefined}
                      onChange={(e) => {
                        if (currentPersona.id === 'persona-anddy') return;
                        updatePersona({ name: e.target.value });
                      }}
                    />
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Description</span>
                    <input
                      className="input"
                      value={currentPersona.description}
                      onChange={(e) => updatePersona({ description: e.target.value })}
                    />
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1 }}>
                    <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>System Prompt</span>
                    <textarea
                      className="input"
                      style={{ flex: 1, minHeight: 140, padding: 10, resize: 'vertical' }}
                      value={currentPersona.systemPrompt}
                      onChange={(e) => updatePersona({ systemPrompt: e.target.value })}
                    />
                  </label>
                </>
              )}
            </div>
          </div>
        )}

        <div
          style={{
            height: 52,
            padding: '0 16px',
            borderTop: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          {tab === 'models' ? (
            <button className="btn" onClick={() => void handleTest()} disabled={testing}>
              {testing && <Loader2 size={14} className="spin" />} Test Connection
            </button>
          ) : (
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Shortcuts: Ctrl+Shift+Space (Window) • Ctrl+Shift+H (Spotlight HUD) • Ctrl+Shift+S (Capture) • Ctrl+Shift+M (Voice)
            </span>
          )}
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" onClick={() => setShowSettings(false)}>
              Cancel
            </button>
            <button className="btn btn-primary" onClick={() => void handleSave()}>
              Save Settings
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
