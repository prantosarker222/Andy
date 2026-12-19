import React, { useEffect, useState } from 'react';
import { CheckCircle2, ClipboardPaste, Eye, EyeOff, Loader2, Plus, RefreshCw, Trash2, X, XCircle } from 'lucide-react';
import {
  AnddySettings,
  ApiProtocol,
  MODEL_PRESETS,
  ModelCapability,
  ModelPreset,
  ModelProfile,
  Persona,
} from '../../shared/types';
import { useAnddyStore } from '../state/useAnddyStore';

export const SettingsModal: React.FC = () => {
  const { settings, showSettings, setShowSettings, saveSettings, setShowCommandPalette, toggleTheme, toggleAlwaysOnTop } =
    useAnddyStore();
  const [tab, setTab] = useState<'models' | 'personas' | 'general'>('models');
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

  useEffect(() => {
    void window.anddy.app.getVersion().then(setAppVersion).catch(() => {});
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
                Installed Version: <strong>v{appVersion || '0.7.0'}</strong>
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
                Installed Version: <strong>v{appVersion || '0.7.0'}</strong>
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
          </div>
        ) : tab === 'models' ? (
            <button className="btn" onClick={() => void handleTest()} disabled={testing}>
              {testing && <Loader2 size={14} className="spin" />} Test Connection
            </button>
          ) : (
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Global hotkey: Ctrl+Shift+Space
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
