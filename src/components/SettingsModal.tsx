import React, { useEffect, useState } from 'react';
import { CheckCircle2, ClipboardPaste, Eye, EyeOff, Loader2, Plus, RefreshCw, Trash2, X, XCircle } from 'lucide-react';
import {
  AnddySettings,
  ApiProtocol,
  CompanionBridgeStatus,
  DiscoveredLocalModelInfo,
  McpServerConfig,
  MODEL_PRESETS,
  ModelCapability,
  ModelPreset,
  ModelProfile,
  OfflineVoiceStatus,
  Persona,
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
  const [tab, setTab] = useState<'models' | 'personas' | 'mcp' | 'general'>('models');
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
  const [updateMsg, setUpdateMsg] = useState<{ text: string; url?: string } | null>(null);
  const [offlineVoice, setOfflineVoice] = useState<OfflineVoiceStatus | null>(null);
  const [installingVoice, setInstallingVoice] = useState(false);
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

  useEffect(() => {
    void window.anddy.app.getVersion().then(setAppVersion).catch(() => {});
    void window.anddy.voice.getOfflineStatus().then(setOfflineVoice).catch(() => {});
    void window.anddy.companion.getStatus().then(setCompanionStatus).catch(() => {});
    void window.anddy.app.getContextMenuEnabled().then(setContextMenuEnabled).catch(() => {});
    void window.anddy.telemetry.getSummary().then(setTelemetry).catch(() => {});
  }, []);

  useEffect(() => {
    if (showSettings && settings) {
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
    const created: Persona = {
      id: `persona_${Date.now()}`,
      name: 'Custom Persona',
      description: 'Tailored assistant behavior',
      systemPrompt: 'You are Andy, a helpful personal AI assistant.',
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
            height: 48,
            padding: '0 16px',
            borderBottom: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontWeight: 700, fontSize: 15 }}>Andy Settings</span>
            <button
              className={`pill-btn ${tab === 'models' ? 'active' : ''}`}
              onClick={() => setTab('models')}
            >
              API Models
            </button>
            <button
              className={`pill-btn ${tab === 'personas' ? 'active' : ''}`}
              onClick={() => setTab('personas')}
            >
              Personas
            </button>
            <button
              className={`pill-btn ${tab === 'mcp' ? 'active' : ''}`}
              onClick={() => setTab('mcp')}
            >
              MCP Servers
            </button>
            <button
              className={`pill-btn ${tab === 'general' ? 'active' : ''}`}
              onClick={() => setTab('general')}
            >
              General
            </button>
          </div>
          <button className="icon-btn" onClick={() => setShowSettings(false)}>
            <X size={16} />
          </button>
        </div>

        {tab === 'general' ? (
          <div style={{ flex: 1, padding: 20, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>Appearance & Window</div>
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

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={Boolean(draft.launchOnStartup)}
                onChange={(e) => setDraft({ ...draft, launchOnStartup: e.target.checked })}
              />
              Start Andy on Windows Boot (Minimized in System Tray)
            </label>

            <div style={{ fontWeight: 600, fontSize: 14, marginTop: 8 }}>Updates</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                Installed Version: <strong>v{appVersion || '1.1.0'}</strong>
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
                      });
                    } else {
                      setUpdateMsg({ text: `You are on the latest version (v${res.currentVersion}).` });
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
                      onClick={() => void window.anddy.app.openExternal(updateMsg.url!)}
                    >
                      Download Update
                    </button>
                  )}
                </span>
              )}
            </div>

            <div style={{ fontWeight: 600, fontSize: 14, marginTop: 8 }}>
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
                  try {
                    const nextStatus = await window.anddy.voice.installOffline();
                    setOfflineVoice(nextStatus);
                  } catch (err) {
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
                    ? 'Downloading (~150MB)...'
                    : 'Download Offline Voice'}
              </button>
            </div>

            <div style={{ fontWeight: 600, fontSize: 14, marginTop: 8 }}>Agent Behavior</div>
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
              Smart Auto-Failover (Automatically switch to backup/local model if primary API fails)
            </label>

            <div style={{ fontWeight: 600, fontSize: 14, marginTop: 8 }}>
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
                  alt="Andy Companion QR Code"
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
                    'Start the local Wi-Fi bridge to control Andy PC, view live chats, and approve commands from Andy Mobile.'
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

            <div style={{ fontWeight: 600, fontSize: 14, marginTop: 8 }}>Per-Role Model Pinning</div>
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

            <div style={{ fontWeight: 600, fontSize: 14, marginTop: 8 }}>Windows Explorer Right-Click Integration</div>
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
              Register "Ask Andy" in Windows Explorer right-click menu (files & folders)
            </label>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 }}>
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
              Connect external Stdio commands or HTTP JSON-RPC MCP servers so Andy can automatically discover and invoke their tools.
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
                    </div>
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
            <div style={{ flex: 1, padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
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
                    <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Name</span>
                    <input
                      className="input"
                      value={currentPersona.name}
                      onChange={(e) => updatePersona({ name: e.target.value })}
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
