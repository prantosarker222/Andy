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
  ModelRole,
  OfflineVoiceStatus,
  Persona,
  ReplyLanguage,
  TelegramBotStatus,
  TelemetrySummaryItem,
} from '../../shared/types';
import { useAnddyStore } from '../state/useAnddyStore';
import {
  detectProfileNameMismatch,
  formatFreeLimitSummary,
  formatLastCheckedAgo,
  formatModelSizeSummary,
  formatProfilePoolSummary,
  getProviderLabel,
  getRemainingCooldownSec,
  isChatUsableProfile,
  normalizeEndpointKey,
  providerOriginKey,
  suggestMatchedProfileName,
} from '../utils/modelSelector';

interface MarketplacePluginPreset {
  name: string;
  category: 'Dev' | 'Productivity' | 'Design' | 'Database' | 'Web' | 'Cloud';
  description: string;
  command: string;
  args: string[];
  envKeys?: string[];
}

const MCP_PRESETS: MarketplacePluginPreset[] = [
  {
    name: 'Filesystem',
    category: 'Dev',
    description: 'Read, write, and search local files inside your workspace.',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-filesystem', '.'],
  },
  {
    name: 'GitHub',
    category: 'Dev',
    description: 'Issues, PRs, repos, commits, and code search on GitHub.',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-github'],
    envKeys: ['GITHUB_PERSONAL_ACCESS_TOKEN'],
  },
  {
    name: 'Playwright',
    category: 'Web',
    description: 'Browser automation, DOM inspection, and UI testing.',
    command: 'npx',
    args: ['-y', '@playwright/mcp@latest'],
  },
  {
    name: 'Fetch Web',
    category: 'Web',
    description: 'Fetch and convert web pages to clean Markdown.',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-fetch'],
  },
  {
    name: 'Memory',
    category: 'Productivity',
    description: 'Persistent knowledge graph memory across sessions.',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-memory'],
  },
  {
    name: 'Notion',
    category: 'Productivity',
    description: 'Search, read, and update Notion pages and databases.',
    command: 'npx',
    args: ['-y', '@notionhq/notion-mcp-server'],
    envKeys: ['NOTION_API_KEY'],
  },
  {
    name: 'Linear',
    category: 'Productivity',
    description: 'Manage Linear issues, projects, cycles, and comments.',
    command: 'npx',
    args: ['-y', '@linear/mcp'],
    envKeys: ['LINEAR_API_KEY'],
  },
  {
    name: 'Slack',
    category: 'Productivity',
    description: 'Read channels, search messages, and post to Slack.',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-slack'],
    envKeys: ['SLACK_BOT_TOKEN', 'SLACK_TEAM_ID'],
  },
  {
    name: 'Google Drive',
    category: 'Productivity',
    description: 'Search and read Google Drive files and Docs.',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-gdrive'],
    envKeys: ['GDRIVE_CREDENTIALS_PATH'],
  },
  {
    name: 'Supabase',
    category: 'Database',
    description: 'Query tables, inspect schemas, and manage Supabase.',
    command: 'npx',
    args: ['-y', '@supabase/mcp-server-supabase'],
    envKeys: ['SUPABASE_ACCESS_TOKEN'],
  },
  {
    name: 'PostgreSQL',
    category: 'Database',
    description: 'Inspect schema and run read-only SQL queries on Postgres.',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-postgres', 'postgresql://user:pass@localhost:5432/db'],
  },
  {
    name: 'Stripe',
    category: 'Cloud',
    description: 'Customers, invoices, subscriptions, and payment links.',
    command: 'npx',
    args: ['-y', '@stripe/mcp'],
    envKeys: ['STRIPE_SECRET_KEY'],
  },
  {
    name: 'Cloudflare',
    category: 'Cloud',
    description: 'Manage Workers, KV, D1, R2, and DNS via Cloudflare API.',
    command: 'npx',
    args: ['-y', '@cloudflare/mcp-server-cloudflare'],
    envKeys: ['CLOUDFLARE_API_TOKEN'],
  },
  {
    name: 'Figma',
    category: 'Design',
    description: 'Inspect Figma frames, styles, tokens, and turn designs into code.',
    command: 'npx',
    args: ['-y', 'figma-developer-mcp'],
    envKeys: ['FIGMA_API_KEY'],
  },
  {
    name: 'Canva',
    category: 'Design',
    description: 'Create, edit, resize, and brand-check Canva designs.',
    command: 'npx',
    args: ['-y', 'mcp-remote', 'https://mcp.canva.com/mcp'],
  },
  {
    name: 'Google Sheets',
    category: 'Productivity',
    description: 'Read, write, append, and format Google Sheets spreadsheets.',
    command: 'npx',
    args: ['-y', 'mcp-google-sheets'],
    envKeys: ['GOOGLE_APPLICATION_CREDENTIALS'],
  },
  {
    name: 'Gmail',
    category: 'Productivity',
    description: 'Search, read, draft, and send emails via Gmail.',
    command: 'npx',
    args: ['-y', '@gongrzhe/server-gmail-autoauth-mcp'],
  },
  {
    name: 'Google Calendar',
    category: 'Productivity',
    description: 'List, create, update, and check availability on Google Calendar.',
    command: 'npx',
    args: ['-y', '@cocal/google-calendar-mcp'],
    envKeys: ['GOOGLE_OAUTH_CREDENTIALS'],
  },
  {
    name: 'Obsidian',
    category: 'Productivity',
    description: 'Search, read, and edit notes inside your local Obsidian vault.',
    command: 'npx',
    args: ['-y', 'mcp-obsidian'],
    envKeys: ['OBSIDIAN_API_KEY'],
  },
  {
    name: 'Zapier',
    category: 'Productivity',
    description: 'Automate workflows across thousands of apps via Zapier MCP.',
    command: 'npx',
    args: ['-y', 'mcp-remote', 'https://mcp.zapier.com/api/mcp/s/YOUR_KEY/mcp'],
  },
  {
    name: 'Vercel',
    category: 'Cloud',
    description: 'Deploy projects, inspect logs, and manage env vars on Vercel.',
    command: 'npx',
    args: ['-y', 'mcp-remote', 'https://mcp.vercel.com'],
  },
  {
    name: 'Netlify',
    category: 'Cloud',
    description: 'Manage Netlify sites, deploys, builds, and environment variables.',
    command: 'npx',
    args: ['-y', '@netlify/mcp'],
    envKeys: ['NETLIFY_PERSONAL_ACCESS_TOKEN'],
  },
  {
    name: 'Railway',
    category: 'Cloud',
    description: 'Deploy, configure, and monitor services & databases on Railway.',
    command: 'npx',
    args: ['-y', '@railway/mcp-server'],
    envKeys: ['RAILWAY_API_TOKEN'],
  },
  {
    name: 'Context7',
    category: 'Dev',
    description: 'Fetch up-to-date library docs and code examples directly in chat.',
    command: 'npx',
    args: ['-y', '@upstash/context7-mcp@latest'],
  },
  {
    name: 'Chrome DevTools',
    category: 'Web',
    description: 'Inspect console, network, DOM, and performance traces in Chrome.',
    command: 'npx',
    args: ['-y', 'chrome-devtools-mcp@latest'],
  },
];

const MCP_CATEGORIES = ['All', 'Dev', 'Productivity', 'Design', 'Database', 'Web', 'Cloud'] as const;

export const SettingsModal: React.FC = () => {
  const { settings, showSettings, setShowSettings, saveSettings, setShowCommandPalette } =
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
  const [micDevices, setMicDevices] = useState<Array<{ deviceId: string; label: string }>>([]);
  const [installingVoice, setInstallingVoice] = useState(false);
  const [voiceProgress, setVoiceProgress] = useState<{ percent: number; status: string } | null>(null);
  const [mcpName, setMcpName] = useState('');
  const [mcpTransport, setMcpTransport] = useState<'stdio' | 'http'>('stdio');
  const [mcpCommand, setMcpCommand] = useState('npx');
  const [mcpArgs, setMcpArgs] = useState('-y @modelcontextprotocol/server-filesystem .');
  const [mcpUrl, setMcpUrl] = useState('');
  const [mcpInspectResult, setMcpInspectResult] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [mcpSearch, setMcpSearch] = useState('');
  const [mcpCategory, setMcpCategory] = useState<(typeof MCP_CATEGORIES)[number]>('All');
  const [expandedMcpEnv, setExpandedMcpEnv] = useState<Record<string, boolean>>({});
  const [revealedMcpEnv, setRevealedMcpEnv] = useState<Record<string, boolean>>({});
  const [newEnvKey, setNewEnvKey] = useState<Record<string, string>>({});
  const [newEnvVal, setNewEnvVal] = useState<Record<string, string>>({});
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
  const [probingPool, setProbingPool] = useState(false);
  const [poolMsg, setPoolMsg] = useState('');
  const [poolTableSearch, setPoolTableSearch] = useState('');
  const [poolTableRole, setPoolTableRole] = useState<'all' | ModelRole>('all');
  const [hideNoAccess, setHideNoAccess] = useState(false);
  const [showAllModelsPool, setShowAllModelsPool] = useState(false);
  const [cooldownNow, setCooldownNow] = useState(() => Date.now());
  const autoSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAutoSyncKeyRef = useRef<Record<string, string>>({});
  const autoSyncInFlightRef = useRef(false);
  const [doctorItems, setDoctorItems] = useState<DoctorCheckItem[]>([]);
  const [doctorChecking, setDoctorChecking] = useState(false);
  const [doctorInstallingId, setDoctorInstallingId] = useState<DoctorItemId | null>(null);
  const [doctorProgress, setDoctorProgress] = useState<string>('');
  const [doctorMsg, setDoctorMsg] = useState('');
  const [telegramStatus, setTelegramStatus] = useState<TelegramBotStatus | null>(null);
  const [telegramBusy, setTelegramBusy] = useState(false);
  const [telegramMsg, setTelegramMsg] = useState('');
  const [ttsTestMsg, setTtsTestMsg] = useState('');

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
      if (typeof navigator !== 'undefined' && navigator.mediaDevices?.enumerateDevices) {
        void navigator.mediaDevices
          .enumerateDevices()
          .then((list) => {
            setMicDevices(
              list
                .filter((d) => d.kind === 'audioinput')
                .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Microphone ${i + 1}` })),
            );
          })
          .catch(() => {});
      }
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

  useEffect(() => {
    return () => {
      if (autoSyncTimerRef.current) clearTimeout(autoSyncTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!showSettings || tab !== 'models') return;
    const anyCooling = (draft?.modelPool ?? []).some((e) => (e.cooldownUntil ?? 0) > Date.now());
    if (!anyCooling) return;
    const t = setInterval(() => setCooldownNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [showSettings, tab, draft?.modelPool, cooldownNow]);

  if (!showSettings || !draft) return null;

  const currentProfile = draft.profiles.find((p) => p.id === selectedProfileId) ?? draft.profiles[0];
  const currentPersona = draft.personas.find((p) => p.id === selectedPersonaId) ?? draft.personas[0];

  const closeWithoutSaving = () => {
    document.documentElement.dataset.theme = settings?.theme === 'light' ? 'light' : 'dark';
    setShowSettings(false);
  };

  const selectProfile = (id: string) => {
    setShowAllModelsPool(false);
    setPoolTableRole('all');
    setPoolTableSearch('');
    setPoolMsg('');
    if (id === selectedProfileId) return;
    if (autoSyncTimerRef.current) {
      clearTimeout(autoSyncTimerRef.current);
      autoSyncTimerRef.current = null;
    }
    let nextProfiles = draft.profiles;
    if (currentProfile) {
      try {
        const customHeaders = headersJson.trim() ? (JSON.parse(headersJson) as Record<string, string>) : {};
        const eb = extraBodyJson.trim() ? (JSON.parse(extraBodyJson) as Record<string, unknown>) : {};
        const extraBody = Object.keys(eb).length > 0 ? eb : undefined;
        nextProfiles = draft.profiles.map((p) =>
          p.id === currentProfile.id ? { ...p, customHeaders, extraBody } : p,
        );
        setDraft({ ...draft, profiles: nextProfiles });
      } catch {
        // Keep existing profile JSON fields if current draft text is invalid JSON
      }
    }
    setSelectedProfileId(id);
    const prof = nextProfiles.find((p) => p.id === id);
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

  const selectPoolModelInSettings = async (m: {
    id: string;
    baseUrl: string;
    protocol: ApiProtocol;
    role: ModelRole;
    sourceProfileId: string;
  }) => {
    if (!currentProfile) return;
    const mOrigin = providerOriginKey(m.baseUrl);
    const sourceProf =
      draft.profiles.find((p) => p.id === m.sourceProfileId && p.apiKey?.trim()) ??
      draft.profiles.find((p) => providerOriginKey(p.baseUrl) === mOrigin && p.apiKey?.trim()) ??
      (providerOriginKey(currentProfile.baseUrl) === mOrigin ? currentProfile : undefined);
    const nextBaseUrl = m.baseUrl || currentProfile.baseUrl;
    const nextProtocol = m.protocol || currentProfile.protocol;
    const nextApiKey =
      providerOriginKey(currentProfile.baseUrl) === mOrigin && currentProfile.apiKey?.trim()
        ? currentProfile.apiKey
        : sourceProf?.apiKey ?? currentProfile.apiKey;
    const isNvidia = nextBaseUrl.toLowerCase().includes('nvidia.com');
    const nextExtraBody =
      isNvidia && m.role === 'reasoning' ? currentProfile.extraBody : undefined;
    const nextCapability: ModelCapability =
      m.role === 'vision' ? 'vision' : m.role === 'image' ? 'image' : m.role === 'audio' ? 'audio' : 'text';
    const updatedProf: ModelProfile = {
      ...currentProfile,
      model: m.id,
      baseUrl: nextBaseUrl,
      protocol: nextProtocol,
      apiKey: nextApiKey,
      capability: nextCapability,
      extraBody: nextExtraBody,
    };
    const nextDraft: AnddySettings = {
      ...draft,
      profiles: draft.profiles.map((p) => (p.id === currentProfile.id ? updatedProf : p)),
      activeProfileId: currentProfile.id,
    };
    setDraft(nextDraft);
    setExtraBodyJson(JSON.stringify(nextExtraBody ?? {}, null, 2));
    setPoolMsg(`Selected ${m.id} — connecting...`);
    try {
      await saveSettings(nextDraft);
      const res = await window.anddy.llm.testConnection(updatedProf);
      setStatus({ ok: res.ok, text: res.message });
      setPoolMsg(res.ok ? `Connected to ${m.id} (${res.latencyMs} ms)` : `Selected ${m.id} (not ready: ${res.message.slice(0, 90)})`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatus({ ok: false, text: msg });
      setPoolMsg(`Selected ${m.id} — ${msg.slice(0, 90)}`);
    }
  };

  const triggerPoolSync = async (prof: ModelProfile, isAuto = false) => {
    if (autoSyncInFlightRef.current && isAuto) return;
    if (!prof.baseUrl?.trim() || prof.capability === 'image' || prof.capability === 'video') return;
    if (prof.baseUrl.toLowerCase().includes('/v1/genai')) return;
    autoSyncInFlightRef.current = true;
    setSyncingPool(true);
    setPoolMsg(isAuto ? 'Auto-syncing models from API key...' : '');
    try {
      const res = await window.anddy.llm.syncModelPool(prof);
      if (res.ok) {
        const syncedAt = Date.now();
        lastAutoSyncKeyRef.current[prof.id] = `${normalizeEndpointKey(prof.baseUrl)}::${prof.apiKey.trim()}`;
        setDraft((prev) =>
          prev
            ? {
                ...prev,
                profiles: prof.apiKey.trim()
                  ? prev.profiles.map((p) =>
                      p.id === prof.id
                        ? { ...p, apiKey: prof.apiKey.trim(), baseUrl: prof.baseUrl, protocol: prof.protocol }
                        : p,
                    )
                  : prev.profiles,
                modelPool: res.entries,
                modelPoolSyncedAt: syncedAt,
              }
            : prev,
        );
        const thisOrigin = providerOriginKey(prof.baseUrl);
        const thisLabel = getProviderLabel(prof.baseUrl);
        const thisEntries = res.entries.filter((e) => providerOriginKey(e.baseUrl) === thisOrigin);
        const thisCounts = thisEntries.reduce<Record<string, number>>((acc, e) => {
          acc[e.role] = (acc[e.role] ?? 0) + 1;
          return acc;
        }, {});
        const summary = Object.entries(thisCounts)
          .map(([role, n]) => `${role}: ${n}`)
          .join(' · ');
        setPoolMsg(`${isAuto ? 'Auto-synced' : 'Connected'} ${thisEntries.length} ${thisLabel} models (${summary})`);
        if (prof.apiKey.trim()) {
          void window.anddy.llm.testConnection(prof).then((tRes) => {
            setStatus({ ok: tRes.ok, text: tRes.message });
          }).catch(() => {});
        }
      } else {
        setPoolMsg(res.error || 'Model pool sync failed.');
      }
    } catch (err) {
      setPoolMsg(err instanceof Error ? err.message : 'Model pool sync failed.');
    } finally {
      autoSyncInFlightRef.current = false;
      setSyncingPool(false);
    }
  };

  const scheduleAutoSync = (prof: ModelProfile, delayMs = 900) => {
    if (autoSyncTimerRef.current) clearTimeout(autoSyncTimerRef.current);
    const cleanedKey = prof.apiKey.trim();
    const isLocal = /localhost|127\.0\.0\.1/i.test(prof.baseUrl || '');
    if (!isLocal && cleanedKey.length < 12) return;
    if (prof.capability === 'image' || prof.capability === 'video') return;
    if (prof.baseUrl.toLowerCase().includes('/v1/genai')) return;
    const syncSig = `${normalizeEndpointKey(prof.baseUrl)}::${cleanedKey}`;
    if (lastAutoSyncKeyRef.current[prof.id] === syncSig) return;
    autoSyncTimerRef.current = setTimeout(() => {
      void triggerPoolSync(prof, true);
    }, delayMs);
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
    <div className="modal-backdrop" onClick={closeWithoutSaving}>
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
          <button className="icon-btn" onClick={closeWithoutSaving}>
            <X size={16} />
          </button>
        </div>

        {tab === 'general' ? (
          <div style={{ flex: 1, padding: 20, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>Workspace</div>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Project Display Name (optional)</span>
              <input
                className="input"
                placeholder="Leave blank to use folder name"
                value={draft.projectDisplayName ?? ''}
                onChange={(e) => setDraft({ ...draft, projectDisplayName: e.target.value })}
              />
            </label>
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
                  document.documentElement.dataset.theme = 'dark';
                }}
              >
                Dark Theme (Black)
              </button>
              <button
                className={`btn ${draft.theme === 'light' ? 'btn-primary' : ''}`}
                onClick={() => {
                  setDraft({ ...draft, theme: 'light' });
                  document.documentElement.dataset.theme = 'light';
                }}
              >
                White (Light) Theme
              </button>
              <button
                className={`btn ${draft.alwaysOnTop ? 'btn-primary' : ''}`}
                onClick={() => {
                  setDraft({ ...draft, alwaysOnTop: !draft.alwaysOnTop });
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

            <div
              style={{
                padding: 12,
                borderRadius: 10,
                border: '1px solid var(--border-subtle)',
                background: 'var(--bg-elevated)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ fontWeight: 600, fontSize: 13 }}>Theme & Wallpaper Studio</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)', minWidth: 88 }}>Accent Color</span>
                {[
                  ['Teal', '#14b8a6'],
                  ['Blue', '#3b82f6'],
                  ['Violet', '#a855f7'],
                  ['Emerald', '#22c55e'],
                  ['Amber', '#f59e0b'],
                  ['Rose', '#ec4899'],
                ].map(([label, hex]) => (
                  <button
                    key={hex}
                    type="button"
                    title={label}
                    onClick={() => setDraft({ ...draft, accentColor: hex })}
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: '50%',
                      background: hex,
                      border:
                        (draft.accentColor || '#14b8a6').toLowerCase() === hex.toLowerCase()
                          ? '2px solid #fff'
                          : '1px solid rgba(255,255,255,0.2)',
                      cursor: 'pointer',
                    }}
                  />
                ))}
                <input
                  type="color"
                  title="Custom accent color"
                  value={draft.accentColor || '#14b8a6'}
                  onChange={(e) => setDraft({ ...draft, accentColor: e.target.value })}
                  style={{ width: 28, height: 24, border: 'none', background: 'transparent', cursor: 'pointer' }}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ height: 24, fontSize: 11 }}
                  onClick={() => setDraft({ ...draft, accentColor: '' })}
                >
                  Reset
                </button>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)', minWidth: 88 }}>Font Size</span>
                <input
                  type="range"
                  min={12}
                  max={17}
                  step={0.5}
                  value={draft.fontSizePx ?? 13.5}
                  onChange={(e) => setDraft({ ...draft, fontSizePx: Number(e.target.value) })}
                  style={{ flex: 1, maxWidth: 200 }}
                />
                <span style={{ fontSize: 12, fontFamily: 'var(--font-mono)' }}>
                  {draft.fontSizePx ?? 13.5}px
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)', minWidth: 88 }}>Wallpaper</span>
                <select
                  className="select"
                  value={
                    ['none', 'aurora', 'midnight', 'emerald', 'sunset'].includes(draft.chatWallpaper || 'none')
                      ? draft.chatWallpaper || 'none'
                      : 'custom'
                  }
                  onChange={(e) => {
                    if (e.target.value !== 'custom') setDraft({ ...draft, chatWallpaper: e.target.value });
                  }}
                >
                  <option value="none">Default Clean</option>
                  <option value="aurora">Aurora Glow</option>
                  <option value="midnight">Midnight Grid</option>
                  <option value="emerald">Emerald Mist</option>
                  <option value="sunset">Sunset Horizon</option>
                  {!/^(none|aurora|midnight|emerald|sunset)$/.test(draft.chatWallpaper || 'none') && (
                    <option value="custom">Custom Image</option>
                  )}
                </select>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={async () => {
                    const att = await window.anddy.dialog.pickTextFile();
                    if (att?.kind === 'image' && att.dataUrl) {
                      setDraft({ ...draft, chatWallpaper: att.dataUrl });
                    }
                  }}
                >
                  Upload Image
                </button>
                {(draft.chatWallpaper && draft.chatWallpaper !== 'none') && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setDraft({ ...draft, chatWallpaper: 'none' })}
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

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
                Installed Version: <strong>v{appVersion || '1.6.10'}</strong>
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
                      {updateMsg.isExe ? 'Restart & Auto-Install' : 'Download Update'}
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
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Auto-Continue Command Retries (0–10)</span>
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={10}
                  value={draft.maxCommandRetries ?? 3}
                  onChange={(e) => setDraft({ ...draft, maxCommandRetries: Math.max(0, Math.min(10, Number(e.target.value) || 0)) })}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Idle Timeout (sec, resets on output; 30–1800)</span>
                <input
                  className="input"
                  type="number"
                  min={30}
                  max={1800}
                  value={draft.commandTimeoutSec ?? 180}
                  onChange={(e) => setDraft({ ...draft, commandTimeoutSec: Math.max(30, Math.min(1800, Number(e.target.value) || 180)) })}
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
                checked={draft.multiModelChainEnabled ?? true}
                onChange={(e) => setDraft({ ...draft, multiModelChainEnabled: e.target.checked })}
              />
              Multi-Model Chain & Council Mode (Coordinate 3–5+ connected standby models + image gen automatically — {draft.modelPool?.length ?? 0} in pool)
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
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={draft.desktopControlEnabled ?? true}
                onChange={(e) => setDraft({ ...draft, desktopControlEnabled: e.target.checked })}
              />
              Enable Windows Native Desktop Control (focus windows, mouse click, keyboard typing — requires approval unless Auto-Approve is on)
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

            <div style={{ fontWeight: 600, fontSize: 14, marginTop: 6 }}>Safety Guardrails & Tool Hooks</div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={draft.guardrailsEnabled ?? true}
                onChange={(e) => setDraft({ ...draft, guardrailsEnabled: e.target.checked })}
              />
              Enable built-in destructive command guardrails (blocks format / diskpart / root-delete even with Auto-Approve)
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Custom Blocked Command Regex Rules (one per line)
              </span>
              <textarea
                className="input"
                style={{ height: 58, padding: 8, fontFamily: 'var(--font-mono)', fontSize: 11.5, resize: 'vertical' }}
                placeholder={'e.g.\ndrop\\s+database\nnpm\\s+publish'}
                value={(draft.blockedCommandPatterns ?? []).join('\n')}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    blockedCommandPatterns: e.target.value
                      .split(/\r?\n/)
                      .map((line) => line.trim())
                      .filter(Boolean),
                  })
                }
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Post-Edit Hook Command (runs after write_file / edit_file; supports <code>{'{{file}}'}</code>)
              </span>
              <input
                className="input"
                style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}
                placeholder="e.g. npx tsc --noEmit"
                value={draft.postEditHookCommand ?? ''}
                onChange={(e) => setDraft({ ...draft, postEditHookCommand: e.target.value })}
              />
            </label>

            <div style={{ fontWeight: 600, fontSize: 14, marginTop: 6 }}>Two-Model Plan / Execute Split</div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: -8 }}>
              Use a stronger reasoning model for planning (`Plan` mode) and a faster/cheaper model for execution (`Agent` / `Goal` mode).
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Planner Model (Plan Mode)</span>
                <select
                  className="select"
                  value={draft.plannerProfileId ?? ''}
                  onChange={(e) =>
                    setDraft({ ...draft, plannerProfileId: e.target.value || undefined })
                  }
                >
                  <option value="">Default (Active Model)</option>
                  {draft.profiles.filter(isChatUsableProfile).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.model})
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Executor Model (Agent / Goal Mode)</span>
                <select
                  className="select"
                  value={draft.executorProfileId ?? ''}
                  onChange={(e) =>
                    setDraft({ ...draft, executorProfileId: e.target.value || undefined })
                  }
                >
                  <option value="">Default (Active Model)</option>
                  {draft.profiles.filter(isChatUsableProfile).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.model})
                    </option>
                  ))}
                </select>
              </label>
            </div>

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
                    {draft.profiles
                      .filter((p) => {
                        if (roleKey === 'image') return p.capability === 'image';
                        if (roleKey === 'video') return p.capability === 'video';
                        if (roleKey === 'vision') return isChatUsableProfile(p);
                        return isChatUsableProfile(p);
                      })
                      .map((p) => (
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
              Voice Typing (বাংলা & English Whisper)
            </div>
            {(() => {
              const groqProf =
                draft.profiles.find((p) => p.id === 'profile-groq-stt') ??
                draft.profiles.find((p) => p.baseUrl.toLowerCase().includes('groq.com'));
              const updateGroqStt = (patch: { apiKey?: string; model?: string }) => {
                const exists = draft.profiles.some((p) => p.id === 'profile-groq-stt');
                const nextProfiles = exists
                  ? draft.profiles.map((p) =>
                      p.id === 'profile-groq-stt' ? { ...p, ...patch } : p,
                    )
                  : [
                      ...draft.profiles,
                      {
                        id: 'profile-groq-stt',
                        name: 'Groq Voice STT (Whisper Large-v3-Turbo)',
                        protocol: 'openai-compatible' as const,
                        capability: 'audio' as const,
                        baseUrl: 'https://api.groq.com/openai/v1',
                        apiKey: patch.apiKey ?? '',
                        model: patch.model ?? 'whisper-large-v3-turbo',
                      },
                    ];
                setDraft({ ...draft, profiles: nextProfiles });
              };
              return (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 8,
                    border: '1px solid rgba(45,212,191,0.35)',
                    background: 'rgba(45,212,191,0.06)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--teal)' }}>
                    Fast Cloud Voice — Groq Whisper (95%+ Bangla accuracy, ~1s speed, Free tier)
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: 10 }}>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>Groq Voice API Key (gsk_...)</span>
                      <input
                        className="input"
                        type="password"
                        placeholder="gsk_... (from console.groq.com)"
                        value={groqProf?.apiKey ?? ''}
                        onChange={(e) => updateGroqStt({ apiKey: e.target.value })}
                      />
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>Groq Whisper Model</span>
                      <select
                        className="select"
                        value={groqProf?.model || 'whisper-large-v3-turbo'}
                        onChange={(e) => updateGroqStt({ model: e.target.value })}
                      >
                        <option value="whisper-large-v3-turbo">whisper-large-v3-turbo (Fastest)</option>
                        <option value="whisper-large-v3">whisper-large-v3 (Max Accuracy)</option>
                      </select>
                    </label>
                  </div>
                </div>
              );
            })()}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Microphone Input</span>
                <select
                  className="select"
                  value={draft.voiceMicDeviceId ?? ''}
                  onChange={(e) => setDraft({ ...draft, voiceMicDeviceId: e.target.value })}
                >
                  <option value="">System Default Microphone</option>
                  {micDevices.map((m) => (
                    <option key={m.deviceId} value={m.deviceId}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 18, fontSize: 12.5, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={draft.voiceAutoStopOnSilence ?? true}
                  onChange={(e) => setDraft({ ...draft, voiceAutoStopOnSilence: e.target.checked })}
                />
                <span>Auto-stop recording after silence (2.2s)</span>
              </label>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Voice Typing Language</span>
                <select
                  className="select"
                  value={draft.voiceLanguage ?? 'bn'}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      voiceLanguage: e.target.value as 'bn' | 'en' | 'auto',
                    })
                  }
                >
                  <option value="bn">বাংলা (bn) — Bangla Voice Typing</option>
                  <option value="en">English (en)</option>
                  <option value="auto">Auto Detect (Bangla / English)</option>
                </select>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Offline Whisper Model</span>
                <select
                  className="select"
                  value={draft.offlineWhisperModel ?? 'small-q5'}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      offlineWhisperModel: e.target.value as 'small-q5' | 'base',
                    })
                  }
                >
                  <option value="small-q5">Small-Q5 (~190 MB — Best for Bangla)</option>
                  <option value="base">Base (~142 MB — Faster)</option>
                </select>
              </label>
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
                    {offlineVoice.bundled
                      ? `Bundled Offline Bangla Voice Ready (${offlineVoice.modelKind === 'small-q5' ? 'Small-Q5 Bangla' : 'Base'}) — built into Andy, works 100% offline with zero setup`
                      : `Offline Whisper Installed (${offlineVoice.modelKind === 'small-q5' ? 'Small-Q5 Bangla' : 'Base'}) — works without any Voice API key`}
                  </span>
                ) : (
                  <span>
                    Local Whisper engine (whisper.cpp b5907 + {draft.offlineWhisperModel === 'base' ? 'ggml-base ~142 MB' : 'ggml-small-q5_1 ~190 MB'}) for accurate offline Bangla & English voice typing without Gemini/OpenAI keys.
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
                    const nextStatus = await window.anddy.voice.installOffline(draft.offlineWhisperModel ?? 'small-q5');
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
                  ? 'Reinstall / Switch Model'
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
              Natural AI Voice Output (TTS)
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>TTS Provider</span>
                <select
                  className="select"
                  value={draft.ttsProvider ?? 'auto'}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      ttsProvider: e.target.value as 'auto' | 'openai' | 'edge' | 'browser',
                    })
                  }
                >
                  <option value="auto">Auto (OpenAI / Edge Neural / Browser)</option>
                  <option value="openai">OpenAI TTS (tts-1)</option>
                  <option value="edge">Edge Neural TTS (Bangla/English)</option>
                  <option value="browser">Browser Built-in (Offline)</option>
                </select>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Preferred Voice</span>
                <select
                  className="select"
                  value={draft.ttsVoice ?? ''}
                  onChange={(e) => setDraft({ ...draft, ttsVoice: e.target.value })}
                >
                  <option value="">Auto (Bangla Nabanita / English Aria)</option>
                  <option value="bn-BD-NabanitaNeural">Bangla Female (bn-BD-NabanitaNeural)</option>
                  <option value="bn-BD-PradeepNeural">Bangla Male (bn-BD-PradeepNeural)</option>
                  <option value="en-US-AriaNeural">English Female (en-US-AriaNeural)</option>
                  <option value="en-US-GuyNeural">English Male (en-US-GuyNeural)</option>
                  <option value="nova">OpenAI — nova</option>
                  <option value="alloy">OpenAI — alloy</option>
                  <option value="shimmer">OpenAI — shimmer</option>
                  <option value="onyx">OpenAI — onyx</option>
                </select>
              </label>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  setTtsTestMsg('Synthesizing test voice...');
                  const sample = 'Hello! আমি আপনার Andy অ্যাসিস্ট্যান্ট। Voice test complete.';
                  const res = await window.anddy.voice.synthesize(sample, {
                    voice: draft.ttsVoice,
                    provider: draft.ttsProvider ?? 'auto',
                    language: 'auto',
                  });
                  if (res.ok && res.audioBase64) {
                    setTtsTestMsg(`Played via ${res.provider || 'Neural TTS'}.`);
                    const audio = new Audio(`data:${res.mimeType || 'audio/mpeg'};base64,${res.audioBase64}`);
                    await audio.play().catch(() => {});
                  } else if ('speechSynthesis' in window) {
                    setTtsTestMsg(
                      res.error
                        ? `${res.error} — played via Browser speechSynthesis.`
                        : 'Played via Browser speechSynthesis.',
                    );
                    window.speechSynthesis.cancel();
                    window.speechSynthesis.speak(new SpeechSynthesisUtterance(sample));
                  } else {
                    setTtsTestMsg(res.error || 'Voice synthesis unavailable.');
                  }
                }}
              >
                Test Voice
              </button>
              {ttsTestMsg && (
                <span style={{ fontSize: 11.5, color: 'var(--teal)' }}>{ttsTestMsg}</span>
              )}
            </div>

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
                    mcpServers: (draft.mcpServers ?? []).map((s) =>
                      s.env
                        ? {
                            ...s,
                            env: Object.fromEntries(Object.keys(s.env).map((k) => [k, ''])),
                          }
                        : s,
                    ),
                    profiles: draft.profiles.map((p) => ({ ...p, apiKey: '' })),
                  };
                  await window.anddy.dialog.exportJson(
                    'andy-settings-backup',
                    JSON.stringify(safeExport, null, 2),
                  );
                  setDataMsg('Exported settings backup as JSON (API keys, MCP tokens & secrets stripped).');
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
                      mcpServers: draft.mcpServers,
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
            {(() => {
              const totalCost = telemetry.reduce((acc, t) => acc + (t.estimatedCostUsd ?? 0), 0);
              const todayCost = telemetry.reduce((acc, t) => acc + (t.todayCostUsd ?? 0), 0);
              const budget = draft.dailyBudgetUsd ?? 0;
              const overBudget = budget > 0 && todayCost >= budget;
              return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      flexWrap: 'wrap',
                      padding: '8px 10px',
                      borderRadius: 8,
                      background: overBudget ? 'rgba(239,68,68,0.14)' : 'var(--bg-elevated)',
                      border: `1px solid ${overBudget ? 'rgba(239,68,68,0.45)' : 'var(--border-subtle)'}`,
                    }}
                  >
                    <div style={{ display: 'flex', gap: 14, fontSize: 12 }}>
                      <span>
                        Today Est. Spend:{' '}
                        <strong style={{ color: overBudget ? '#fca5a5' : 'var(--teal)' }}>
                          ${todayCost.toFixed(4)}
                        </strong>
                      </span>
                      <span>
                        Total Est. Spend: <strong>${totalCost.toFixed(4)}</strong>
                      </span>
                    </div>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5 }}>
                      <span style={{ color: 'var(--text-secondary)' }}>Daily Budget Alert (USD):</span>
                      <input
                        className="input"
                        type="number"
                        min={0}
                        step={0.5}
                        style={{ width: 78, height: 24, fontSize: 11.5 }}
                        value={budget}
                        onChange={(e) =>
                          setDraft({ ...draft, dailyBudgetUsd: Math.max(0, Number(e.target.value) || 0) })
                        }
                      />
                    </label>
                  </div>
                  {overBudget && (
                    <div style={{ fontSize: 12, color: '#fca5a5' }}>
                      Daily budget alert reached (${todayCost.toFixed(4)} / ${budget.toFixed(2)}). Consider switching to a faster/free local model!
                    </div>
                  )}
                </div>
              );
            })()}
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
                      gridTemplateColumns: '2fr 0.8fr 0.7fr 0.8fr 0.8fr 0.9fr',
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
                    <span style={{ color: 'var(--teal)', fontFamily: 'var(--font-mono)' }}>
                      ${(t.estimatedCostUsd ?? 0).toFixed(4)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : tab === 'mcp' ? (
          <div style={{ flex: 1, padding: 20, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>Plugin Marketplace & MCP Service Connections</div>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
              Install curated MCP plugins in 1 click, configure encrypted API keys / OAuth tokens per plugin, or connect any custom Stdio / HTTP server.
            </div>

            <div
              style={{
                padding: 12,
                borderRadius: 10,
                border: '1px solid var(--border-subtle)',
                background: 'var(--bg-elevated)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <input
                  className="input"
                  style={{ flex: 1, minWidth: 180, height: 30, fontSize: 12 }}
                  placeholder="Search plugins (GitHub, Notion, Slack, Supabase...)"
                  value={mcpSearch}
                  onChange={(e) => setMcpSearch(e.target.value)}
                />
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                  {MCP_CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      className={`pill-btn ${mcpCategory === cat ? 'active' : ''}`}
                      style={{ height: 26, fontSize: 11 }}
                      onClick={() => setMcpCategory(cat)}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 8 }}>
                {MCP_PRESETS.filter((preset) => {
                  if (mcpCategory !== 'All' && preset.category !== mcpCategory) return false;
                  const q = mcpSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    preset.name.toLowerCase().includes(q) ||
                    preset.description.toLowerCase().includes(q) ||
                    preset.category.toLowerCase().includes(q)
                  );
                }).map((preset) => {
                  const installed = (draft.mcpServers ?? []).some(
                    (s) => s.name.toLowerCase() === preset.name.toLowerCase(),
                  );
                  return (
                    <div
                      key={preset.name}
                      style={{
                        padding: 10,
                        borderRadius: 8,
                        border: `1px solid ${installed ? 'rgba(20,184,166,0.45)' : 'var(--border-subtle)'}`,
                        background: 'var(--bg-surface)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                        <strong style={{ fontSize: 12.5 }}>{preset.name}</strong>
                        <span className="badge" style={{ fontSize: 10 }}>{preset.category}</span>
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.35, flex: 1 }}>
                        {preset.description}
                      </div>
                      {preset.envKeys && preset.envKeys.length > 0 && (
                        <div style={{ fontSize: 10.5, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                          Env: {preset.envKeys.join(', ')}
                        </div>
                      )}
                      <button
                        type="button"
                        className={`btn btn-sm ${installed ? '' : 'btn-primary'}`}
                        style={{ height: 26, fontSize: 11.5 }}
                        title={installed ? 'Click to add another account instance for this plugin' : 'Install plugin'}
                        onClick={() => {
                          const existingCount = (draft.mcpServers ?? []).filter(
                            (s) => s.name.toLowerCase() === preset.name.toLowerCase(),
                          ).length;
                          const id = `mcp_${preset.name.toLowerCase().replace(/[^a-z0-9]/g, '')}_${Date.now().toString(36).slice(-4)}`;
                          const initialEnv: Record<string, string> = {};
                          for (const key of preset.envKeys ?? []) {
                            initialEnv[key] = '';
                          }
                          const entry: McpServerConfig = {
                            id,
                            name: preset.name,
                            category: preset.category,
                            description: preset.description,
                            ...(existingCount > 0 ? { accountLabel: `account-${existingCount + 1}` } : {}),
                            transport: 'stdio',
                            command: preset.command,
                            args: preset.args,
                            ...(Object.keys(initialEnv).length > 0 ? { env: initialEnv } : {}),
                            enabled: true,
                          };
                          setDraft({ ...draft, mcpServers: [...(draft.mcpServers ?? []), entry] });
                          if (preset.envKeys && preset.envKeys.length > 0 || existingCount > 0) {
                            setExpandedMcpEnv((prev) => ({ ...prev, [id]: true }));
                          }
                        }}
                      >
                        {installed ? (
                          <>
                            <CheckCircle2 size={11} color="var(--teal)" /> + Add Account
                          </>
                        ) : (
                          <>
                            <Plus size={11} /> Install
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            <div style={{ fontWeight: 600, fontSize: 13 }}>Add Custom MCP Server</div>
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

            <div style={{ fontWeight: 600, fontSize: 13 }}>
              Installed Plugins & Servers ({(draft.mcpServers ?? []).length})
            </div>
            {(draft.mcpServers ?? []).length === 0 ? (
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>No MCP plugins installed yet.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {(draft.mcpServers ?? []).map((srv) => {
                  const res = mcpInspectResult[srv.id];
                  const envObj = srv.env ?? {};
                  const envEntries = Object.entries(envObj);
                  const envExpanded = Boolean(expandedMcpEnv[srv.id]);
                  const updateSrvEnv = (nextEnv: Record<string, string>) =>
                    setDraft({
                      ...draft,
                      mcpServers: (draft.mcpServers ?? []).map((item) =>
                        item.id === srv.id ? { ...item, env: nextEnv } : item,
                      ),
                    });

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
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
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
                        {srv.accountLabel && (
                          <span className="badge" style={{ fontSize: 10, color: 'var(--teal)' }}>
                            {srv.accountLabel}
                          </span>
                        )}
                        {srv.category && (
                          <span className="badge" style={{ fontSize: 10 }}>{srv.category}</span>
                        )}
                        <span
                          style={{
                            fontSize: 11,
                            color: 'var(--text-muted)',
                            flex: 1,
                            minWidth: 140,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {srv.transport === 'stdio' ? `${srv.command} ${(srv.args ?? []).join(' ')}` : srv.url}
                        </span>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() =>
                            setExpandedMcpEnv((prev) => ({ ...prev, [srv.id]: !prev[srv.id] }))
                          }
                        >
                          {srv.transport === 'http'
                            ? `Headers / Tokens (${envEntries.length})`
                            : `Env / Tokens (${envEntries.length})`}
                        </button>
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

                      {envExpanded && (
                        <div
                          style={{
                            marginTop: 4,
                            padding: 10,
                            borderRadius: 6,
                            background: 'var(--bg-elevated)',
                            border: '1px solid var(--border-subtle)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 6,
                          }}
                        >
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 2 }}>
                            <span style={{ fontSize: 11, color: 'var(--text-secondary)', minWidth: 110 }}>Account Label:</span>
                            <input
                              className="input"
                              style={{ width: 180, height: 24, fontSize: 11.5 }}
                              placeholder="e.g. personal / work"
                              value={srv.accountLabel ?? ''}
                              onChange={(e) =>
                                setDraft({
                                  ...draft,
                                  mcpServers: (draft.mcpServers ?? []).map((item) =>
                                    item.id === srv.id
                                      ? { ...item, accountLabel: e.target.value.trim() || undefined }
                                      : item,
                                  ),
                                })
                              }
                            />
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                            {srv.transport === 'http'
                              ? 'HTTP request headers & Bearer tokens (e.g. Authorization: Bearer ..., encrypted locally on save):'
                              : 'Environment variables & OAuth/API tokens (encrypted locally on save):'}
                          </div>
                          {envEntries.map(([k, v]) => {
                            const revealKey = `${srv.id}:${k}`;
                            const shown = Boolean(revealedMcpEnv[revealKey]);
                            return (
                              <div key={k} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                                <code style={{ fontSize: 11, minWidth: 160, color: 'var(--teal)' }}>{k}</code>
                                <input
                                  className="input"
                                  style={{ flex: 1, height: 26, fontSize: 11.5 }}
                                  type={shown ? 'text' : 'password'}
                                  placeholder={`Enter ${k}...`}
                                  value={v}
                                  onChange={(e) => updateSrvEnv({ ...envObj, [k]: e.target.value })}
                                />
                                <button
                                  type="button"
                                  className="icon-btn"
                                  title={shown ? 'Hide value' : 'Show value'}
                                  onClick={() =>
                                    setRevealedMcpEnv((prev) => ({ ...prev, [revealKey]: !prev[revealKey] }))
                                  }
                                >
                                  {shown ? <EyeOff size={12} /> : <Eye size={12} />}
                                </button>
                                <button
                                  type="button"
                                  className="icon-btn"
                                  title={`Remove ${k}`}
                                  onClick={() => {
                                    const next = { ...envObj };
                                    delete next[k];
                                    updateSrvEnv(next);
                                  }}
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            );
                          })}
                          <div style={{ display: 'flex', gap: 6, marginTop: 2 }}>
                            <input
                              className="input"
                              style={{ width: 170, height: 26, fontSize: 11.5, fontFamily: 'var(--font-mono)' }}
                              placeholder={srv.transport === 'http' ? 'Header (e.g. Authorization)' : 'ENV_VAR_NAME'}
                              value={newEnvKey[srv.id] ?? ''}
                              onChange={(e) =>
                                setNewEnvKey((prev) => ({ ...prev, [srv.id]: e.target.value }))
                              }
                            />
                            <input
                              className="input"
                              style={{ flex: 1, height: 26, fontSize: 11.5 }}
                              type="password"
                              placeholder={srv.transport === 'http' ? 'Bearer ... / header value' : 'Token / value'}
                              value={newEnvVal[srv.id] ?? ''}
                              onChange={(e) =>
                                setNewEnvVal((prev) => ({ ...prev, [srv.id]: e.target.value }))
                              }
                            />
                            <button
                              type="button"
                              className="btn btn-sm"
                              style={{ height: 26 }}
                              onClick={() => {
                                const k = (newEnvKey[srv.id] ?? '').trim();
                                if (!k) return;
                                updateSrvEnv({ ...envObj, [k]: newEnvVal[srv.id] ?? '' });
                                setNewEnvKey((prev) => ({ ...prev, [srv.id]: '' }));
                                setNewEnvVal((prev) => ({ ...prev, [srv.id]: '' }));
                              }}
                            >
                              <Plus size={11} /> Add
                            </button>
                          </div>
                        </div>
                      )}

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
                {(draft.modelPool?.length ?? 0) > 0 && (
                  <div
                    className={`chat-row ${showAllModelsPool ? 'selected' : ''}`}
                    style={{ marginBottom: 6 }}
                    onClick={() => {
                      setShowAllModelsPool(true);
                      setPoolTableRole('all');
                      setPoolTableSearch('');
                      setPoolMsg('');
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600 }}>All Connected Models</div>
                      <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                        {draft.modelPool?.length ?? 0} models across all API keys
                      </div>
                    </div>
                  </div>
                )}
                {draft.profiles.map((p) => {
                  const poolStat = formatProfilePoolSummary(p, draft.modelPool ?? []);
                  const keySig = p.apiKey.trim();
                  const isSharedKey =
                    keySig.length > 0 &&
                    draft.profiles.filter(
                      (other) =>
                        other.id !== p.id &&
                        other.apiKey.trim() === keySig &&
                        normalizeEndpointKey(other.baseUrl).split('/v1')[0] ===
                          normalizeEndpointKey(p.baseUrl).split('/v1')[0],
                    ).length > 0;
                  const mismatch = detectProfileNameMismatch(p.name, p.model);
                  return (
                    <div
                      key={p.id}
                      className={`chat-row ${!showAllModelsPool && currentProfile?.id === p.id ? 'selected' : ''}`}
                      onClick={() => selectProfile(p.id)}
                    >
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {p.name}
                          </span>
                          {mismatch && (
                            <span
                              title={`Name implies ${mismatch.impliedLabel}, model is ${mismatch.actualModel}`}
                              style={{ color: '#fcd34d', fontSize: 10, flexShrink: 0 }}
                            >
                              !
                            </span>
                          )}
                        </div>
                        <div
                          style={{
                            fontSize: 10.5,
                            color: poolStat.summary === 'No Key' ? '#fca5a5' : 'var(--text-muted)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {poolStat.summary}
                          {draft.activeProfileId === p.id ? ' · Active' : ''}
                        </div>
                        {isSharedKey && (
                          <div style={{ marginTop: 2 }}>
                            <span
                              className="badge"
                              style={{ fontSize: 9.5, height: 15, padding: '0 5px', color: 'var(--teal)' }}
                            >
                              Shared Key
                            </span>
                          </div>
                        )}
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
                  );
                })}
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
              {showAllModelsPool ? (() => {
                const allPool = draft.modelPool ?? [];
                const roleCounts = allPool.reduce<Record<string, number>>((acc, e) => {
                  acc[e.role] = (acc[e.role] ?? 0) + 1;
                  return acc;
                }, {});
                const roleOrder: Array<'all' | ModelRole> = [
                  'all', 'reasoning', 'coder', 'vision', 'fast', 'general', 'embed', 'extractor', 'audio', 'moderation', 'image',
                ];
                const q = poolTableSearch.trim().toLowerCase();
                const lastCheckedMax = allPool.reduce((mx, e) => Math.max(mx, e.lastCheckedAt ?? 0), 0);
                const unknownCount = allPool.filter(
                  (e) => !['image', 'audio', 'moderation', 'extractor'].includes(e.role) && (!e.healthStatus || e.healthStatus === 'unknown'),
                ).length;
                const filteredRows = allPool.filter((m) => {
                  if (poolTableRole !== 'all' && m.role !== poolTableRole) return false;
                  if (hideNoAccess && (m.healthStatus === 'no_access' || ['moderation', 'extractor', 'audio', 'image'].includes(m.role))) return false;
                  if (!q) return true;
                  return (
                    m.id.toLowerCase().includes(q) ||
                    m.role.toLowerCase().includes(q) ||
                    getProviderLabel(m.baseUrl).toLowerCase().includes(q) ||
                    (m.bestFor ?? '').toLowerCase().includes(q) ||
                    (m.freeLimitHint ?? '').toLowerCase().includes(q)
                  );
                });
                const priorityIds = draft.modelPriorityIds ?? [];
                const rolePins = draft.poolRolePins ?? {};
                const activeProf = draft.profiles.find((p) => p.id === draft.activeProfileId) ?? currentProfile;
                return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 14 }}>All Connected Models ({allPool.length})</div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                          Combined view across all configured API keys. Select a profile on the left to view only that provider.
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={probingPool || unknownCount === 0}
                        onClick={async () => {
                          setProbingPool(true);
                          setPoolMsg('Probing untested models across all providers...');
                          try {
                            const res = await window.anddy.llm.testModelPool(40, true);
                            if (res.ok) {
                              setDraft((prev) => (prev ? { ...prev, modelPool: res.entries } : prev));
                              setPoolMsg(`Probed ${res.checkedCount} models · ${res.liveCount} live`);
                            }
                          } finally {
                            setProbingPool(false);
                          }
                        }}
                      >
                        {probingPool ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />} Probe Unknown ({unknownCount})
                      </button>
                    </div>
                    {poolMsg && <div style={{ fontSize: 11.5, color: 'var(--teal)' }}>{poolMsg}</div>}
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                      <input
                        className="input"
                        style={{ flex: '1 1 200px', height: 28, fontSize: 11.5 }}
                        placeholder="Search provider, model ID, best use, role..."
                        value={poolTableSearch}
                        onChange={(e) => setPoolTableSearch(e.target.value)}
                      />
                      <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--text-secondary)', cursor: 'pointer' }}>
                        <input type="checkbox" checked={hideNoAccess} onChange={(e) => setHideNoAccess(e.target.checked)} />
                        Hide no-access/utility
                      </label>
                      {lastCheckedMax > 0 && (
                        <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                          Last probed {formatLastCheckedAgo(lastCheckedMax, cooldownNow)}
                        </span>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                      {roleOrder.map((r) => {
                        const count = r === 'all' ? allPool.length : roleCounts[r] ?? 0;
                        if (r !== 'all' && count === 0) return null;
                        return (
                          <button
                            key={r}
                            type="button"
                            className={`pill-btn ${poolTableRole === r ? 'active' : ''}`}
                            style={{ height: 21, fontSize: 10.5, textTransform: 'capitalize' }}
                            onClick={() => setPoolTableRole(r)}
                          >
                            {r}: {count}
                          </button>
                        );
                      })}
                    </div>
                    <div className="model-pool-table-wrap" style={{ maxHeight: 420 }}>
                      <table className="model-pool-table">
                        <thead>
                          <tr>
                            <th>মডেল আইডি</th>
                            <th>মূল ব্যবহার / বৈশিষ্ট্য</th>
                            <th>ইনপুট ও ভেক্টর সাইজ</th>
                            <th>সম্ভাব্য ফ্রি লিমিট</th>
                            <th>স্ট্যাটাস / অ্যাকশন</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredRows.slice(0, 160).map((m) => {
                            const isActive = Boolean(
                              activeProf &&
                                activeProf.model.toLowerCase() === m.id.toLowerCase() &&
                                providerOriginKey(activeProf.baseUrl) === providerOriginKey(m.baseUrl),
                            );
                            const isChat = !['embed', 'image', 'audio', 'moderation', 'extractor'].includes(m.role);
                            const cooldownSec = getRemainingCooldownSec(m, cooldownNow);
                            const pIdx = priorityIds.indexOf(m.id);
                            const currentRolePin =
                              rolePins.reasoning === m.id ? 'reasoning' : rolePins.coder === m.id ? 'coder' : rolePins.vision === m.id ? 'vision' : '';
                            const dotClass =
                              cooldownSec > 0 ? 'rate_limited' : m.healthStatus === 'live' ? 'live' : m.healthStatus === 'rate_limited' ? 'rate_limited' : m.healthStatus === 'error' || m.healthStatus === 'no_access' ? m.healthStatus : 'unknown';
                            return (
                              <tr
                                key={`${m.baseUrl}|${m.id}`}
                                className={`${isActive ? 'is-active' : ''} ${isChat ? 'is-selectable' : ''}`.trim() || undefined}
                                onClick={() => {
                                  if (isChat) void selectPoolModelInSettings(m);
                                }}
                              >
                                <td style={{ maxWidth: 220 }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                    <span className={`model-health-dot ${dotClass}`} title={m.healthStatus || 'unknown'} />
                                    <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={m.id}>
                                      {m.id}
                                    </span>
                                  </div>
                                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 3, paddingLeft: 12 }}>
                                    <span className="model-provider-tag">{getProviderLabel(m.baseUrl)}</span>
                                    <span className="model-role-tag" style={{ textTransform: 'capitalize' }}>{m.role}</span>
                                  </div>
                                </td>
                                <td style={{ maxWidth: 200 }}>{m.bestFor || m.description || '—'}</td>
                                <td style={{ whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>{formatModelSizeSummary(m)}</td>
                                <td style={{ maxWidth: 165 }}>{formatFreeLimitSummary(m)}</td>
                                <td style={{ whiteSpace: 'nowrap' }}>
                                  {isChat ? (
                                    <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                                      <button
                                        type="button"
                                        className={`btn btn-sm ${isActive ? 'btn-primary' : ''}`}
                                        style={{ height: 21, fontSize: 10, padding: '0 6px' }}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void selectPoolModelInSettings(m);
                                        }}
                                      >
                                        {isActive ? 'Active' : 'Use'}
                                      </button>
                                      {pIdx !== -1 && <span className="badge" style={{ color: 'var(--teal)' }}>#{pIdx + 1}</span>}
                                      {currentRolePin && <span className="model-ctx-tag">{currentRolePin}</span>}
                                    </div>
                                  ) : (
                                    <span className="badge">{m.role}</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })() : currentProfile && (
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

                  {(() => {
                    const mismatch = detectProfileNameMismatch(currentProfile.name, currentProfile.model);
                    if (!mismatch) return null;
                    const suggested = suggestMatchedProfileName(currentProfile.name, currentProfile.model);
                    return (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          padding: '6px 10px',
                          borderRadius: 7,
                          border: '1px solid rgba(252, 211, 77, 0.35)',
                          background: 'rgba(252, 211, 77, 0.08)',
                          fontSize: 11.5,
                        }}
                      >
                        <span style={{ color: '#fcd34d' }}>
                          Name implies <strong>{mismatch.impliedLabel}</strong>, but Model ID is{' '}
                          <code style={{ fontFamily: 'var(--font-mono)' }}>{mismatch.actualModel}</code>.
                        </span>
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ height: 22, fontSize: 10.5, flexShrink: 0 }}
                          onClick={() => updateProfile({ name: suggested })}
                        >
                          Match Name
                        </button>
                      </div>
                    );
                  })()}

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
                        onChange={(e) => {
                          const nextKey = e.target.value;
                          updateProfile({ apiKey: nextKey });
                          scheduleAutoSync({ ...currentProfile, apiKey: nextKey }, 900);
                        }}
                        placeholder="nvapi-... / sk-... / AIza..."
                      />
                      <button
                        className="btn"
                        type="button"
                        title="Paste API key from clipboard and auto-sync models"
                        onClick={() => {
                          void window.anddy.clipboard.readText().then((raw) => {
                            const cleaned = raw.trim().replace(/^Bearer\s+/i, '').replace(/^["']|["']$/g, '');
                            if (cleaned) {
                              updateProfile({ apiKey: cleaned });
                              scheduleAutoSync({ ...currentProfile, apiKey: cleaned }, 120);
                            }
                          });
                        }}
                      >
                        <ClipboardPaste size={14} /> Paste
                      </button>
                      <button className="btn" type="button" onClick={() => setShowKey((v) => !v)}>
                        {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                      </button>
                      {(() => {
                        const origin = providerOriginKey(currentProfile.baseUrl);
                        const siblings = origin
                          ? draft.profiles.filter(
                              (p) => p.id !== currentProfile.id && providerOriginKey(p.baseUrl) === origin,
                            )
                          : [];
                        if (siblings.length === 0 || !currentProfile.apiKey.trim()) return null;
                        return (
                          <button
                            className="btn btn-sm"
                            type="button"
                            title={`Copy this API key to ${siblings.length} other ${getProviderLabel(currentProfile.baseUrl)} profile(s)`}
                            onClick={() => {
                              const key = currentProfile.apiKey.trim();
                              setDraft((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      profiles: prev.profiles.map((p) =>
                                        providerOriginKey(p.baseUrl) === origin ? { ...p, apiKey: key } : p,
                                      ),
                                    }
                                  : prev,
                              );
                              setPoolMsg(
                                `Applied key to ${siblings.length + 1} ${getProviderLabel(currentProfile.baseUrl)} profiles.`,
                              );
                            }}
                          >
                            Apply to all {getProviderLabel(currentProfile.baseUrl)}
                          </button>
                        );
                      })()}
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
                          await triggerPoolSync(prof, false);
                        }}
                      >
                        {syncingPool ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Sync Pool
                      </button>
                    </div>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, marginTop: 4 }}>
                      <input
                        type="checkbox"
                        checked={draft.autoRouteModels ?? false}
                        onChange={(e) => setDraft({ ...draft, autoRouteModels: e.target.checked })}
                      />
                      Auto-route within this same API key/provider on coding/vision/planning prompts (off = always use your selected model; error/429 failover still works)
                    </label>
                    {fetchedModels.length > 0 && (
                      <select
                        className="select"
                        style={{ marginTop: 2 }}
                        value={currentProfile.model}
                        onChange={(e) => {
                          const nextModel = e.target.value;
                          updateProfile({ model: nextModel });
                          void window.anddy.llm.testConnection({ ...currentProfile, model: nextModel }).then((res) => {
                            setStatus({ ok: res.ok, text: res.message });
                          }).catch(() => {});
                        }}
                      >
                        {fetchedModels.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    )}
                    {poolMsg && <div style={{ fontSize: 11.5, color: 'var(--teal)' }}>{poolMsg}</div>}
                    {(() => {
                      const currentOrigin = providerOriginKey(currentProfile.baseUrl);
                      const providerLabel = getProviderLabel(currentProfile.baseUrl);
                      const allPool = (draft.modelPool ?? []).filter(
                        (e) => providerOriginKey(e.baseUrl) === currentOrigin,
                      );
                      if (allPool.length === 0) {
                        return (
                          <div
                            style={{
                              marginTop: 6,
                              padding: '10px 12px',
                              borderRadius: 8,
                              border: '1px dashed var(--border-subtle)',
                              fontSize: 11.5,
                              color: 'var(--text-muted)',
                            }}
                          >
                            No models synced for <strong>{providerLabel}</strong> yet. Paste your {providerLabel} API key or click <strong>Sync Pool</strong> to load only {providerLabel} models here.
                          </div>
                        );
                      }
                      const roleCounts = allPool.reduce<Record<string, number>>((acc, e) => {
                        acc[e.role] = (acc[e.role] ?? 0) + 1;
                        return acc;
                      }, {});
                      const roleOrder: Array<'all' | ModelRole> = [
                        'all',
                        'reasoning',
                        'coder',
                        'vision',
                        'fast',
                        'general',
                        'embed',
                        'extractor',
                        'audio',
                        'moderation',
                        'image',
                      ];
                      const q = poolTableSearch.trim().toLowerCase();
                      const lastCheckedMax = allPool.reduce((mx, e) => Math.max(mx, e.lastCheckedAt ?? 0), 0);
                      const unknownCount = allPool.filter(
                        (e) =>
                          (!['image', 'audio', 'moderation', 'extractor'].includes(e.role)) &&
                          (!e.healthStatus || e.healthStatus === 'unknown'),
                      ).length;
                      const filteredRows = allPool.filter((m) => {
                        if (poolTableRole !== 'all' && m.role !== poolTableRole) return false;
                        if (
                          hideNoAccess &&
                          (m.healthStatus === 'no_access' || ['moderation', 'extractor', 'audio', 'image'].includes(m.role))
                        ) {
                          return false;
                        }
                        if (!q) return true;
                        return (
                          m.id.toLowerCase().includes(q) ||
                          m.role.toLowerCase().includes(q) ||
                          (m.bestFor ?? '').toLowerCase().includes(q) ||
                          (m.freeLimitHint ?? '').toLowerCase().includes(q) ||
                          (m.capabilities ?? []).some((c) => c.toLowerCase().includes(q))
                        );
                      });
                      const priorityIds = draft.modelPriorityIds ?? [];
                      const rolePins = draft.poolRolePins ?? {};
                      const movePriority = (modelId: string, dir: -1 | 1) => {
                        const idx = priorityIds.indexOf(modelId);
                        if (idx === -1) return;
                        const nextIdx = idx + dir;
                        if (nextIdx < 0 || nextIdx >= priorityIds.length) return;
                        const next = [...priorityIds];
                        [next[idx], next[nextIdx]] = [next[nextIdx], next[idx]];
                        setDraft((prev) => (prev ? { ...prev, modelPriorityIds: next } : prev));
                      };
                      const runPoolProbe = async (onlyUnknown: boolean) => {
                        setProbingPool(true);
                        setPoolMsg(
                          onlyUnknown
                            ? `Probing untested ${providerLabel} models...`
                            : `Probing live ${providerLabel} limits & embedding dimensions...`,
                        );
                        try {
                          const res = await window.anddy.llm.testModelPool(40, onlyUnknown, currentOrigin);
                          if (res.ok) {
                            setDraft((prev) => (prev ? { ...prev, modelPool: res.entries } : prev));
                            setPoolMsg(`Probed ${res.checkedCount} ${providerLabel} models · ${res.liveCount} live`);
                          } else {
                            setPoolMsg(res.error || 'Live probe failed.');
                          }
                        } finally {
                          setProbingPool(false);
                        }
                      };
                      return (
                        <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                            <input
                              className="input"
                              style={{ flex: '1 1 160px', height: 28, fontSize: 11.5 }}
                              placeholder="Search model ID, best use, role, limit..."
                              value={poolTableSearch}
                              onChange={(e) => setPoolTableSearch(e.target.value)}
                            />
                            <button
                              type="button"
                              className="btn btn-sm"
                              style={{ height: 28, fontSize: 11 }}
                              disabled={probingPool || unknownCount === 0}
                              title="Only probe untested models so verified free-tier RPM isn't wasted"
                              onClick={() => void runPoolProbe(true)}
                            >
                              {probingPool ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />} Probe Unknown ({unknownCount})
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              style={{ height: 28, fontSize: 11 }}
                              disabled={probingPool}
                              title="Probe live rate-limit headers (RPM/TPM) and embedding vector dimensions"
                              onClick={() => void runPoolProbe(false)}
                            >
                              Probe All
                            </button>
                            <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--text-secondary)', cursor: 'pointer' }}>
                              <input
                                type="checkbox"
                                checked={hideNoAccess}
                                onChange={(e) => setHideNoAccess(e.target.checked)}
                              />
                              Hide no-access/utility
                            </label>
                            {lastCheckedMax > 0 && (
                              <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                                Last probed {formatLastCheckedAgo(lastCheckedMax, cooldownNow)}
                              </span>
                            )}
                          </div>

                          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                            {roleOrder.map((r) => {
                              const count = r === 'all' ? allPool.length : roleCounts[r] ?? 0;
                              if (r !== 'all' && count === 0) return null;
                              return (
                                <button
                                  key={r}
                                  type="button"
                                  className={`pill-btn ${poolTableRole === r ? 'active' : ''}`}
                                  style={{ height: 21, fontSize: 10.5, textTransform: 'capitalize' }}
                                  onClick={() => setPoolTableRole(r)}
                                >
                                  {r}: {count}
                                </button>
                              );
                            })}
                          </div>

                          <div className="model-pool-table-wrap">
                            <table className="model-pool-table">
                              <thead>
                                <tr>
                                  <th>মডেল আইডি</th>
                                  <th>মূল ব্যবহার / বৈশিষ্ট্য</th>
                                  <th>ইনপুট ও ভেক্টর সাইজ</th>
                                  <th>সম্ভাব্য ফ্রি লিমিট</th>
                                  <th>স্ট্যাটাস / অ্যাকশন</th>
                                </tr>
                              </thead>
                              <tbody>
                                {filteredRows.slice(0, 120).map((m) => {
                                  const isActive =
                                    currentProfile.model.toLowerCase() === m.id.toLowerCase() &&
                                    normalizeEndpointKey(currentProfile.baseUrl) === normalizeEndpointKey(m.baseUrl);
                                  const isChat = !['embed', 'image', 'audio', 'moderation', 'extractor'].includes(m.role);
                                  const pIdx = priorityIds.indexOf(m.id);
                                  const isRag = draft.ragEmbeddingModel === m.id;
                                  const cooldownSec = getRemainingCooldownSec(m, cooldownNow);
                                  const currentRolePin =
                                    rolePins.reasoning === m.id
                                      ? 'reasoning'
                                      : rolePins.coder === m.id
                                        ? 'coder'
                                        : rolePins.vision === m.id
                                          ? 'vision'
                                          : '';
                                  const dotClass =
                                    cooldownSec > 0
                                      ? 'rate_limited'
                                      : m.healthStatus === 'live'
                                        ? 'live'
                                        : m.healthStatus === 'rate_limited'
                                          ? 'rate_limited'
                                          : m.healthStatus === 'error' || m.healthStatus === 'no_access'
                                            ? m.healthStatus
                                            : 'unknown';
                                  return (
                                    <tr
                                      key={`${m.baseUrl}|${m.id}`}
                                      className={`${isActive ? 'is-active' : ''} ${isChat ? 'is-selectable' : ''}`.trim() || undefined}
                                      onClick={() => {
                                        if (isChat) void selectPoolModelInSettings(m);
                                      }}
                                    >
                                      <td style={{ maxWidth: 220 }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                          <span className={`model-health-dot ${dotClass}`} title={m.healthStatus || 'unknown'} />
                                          <span
                                            style={{
                                              fontFamily: 'var(--font-mono)',
                                              fontWeight: 600,
                                              overflow: 'hidden',
                                              textOverflow: 'ellipsis',
                                              whiteSpace: 'nowrap',
                                            }}
                                            title={m.id}
                                          >
                                            {m.id}
                                          </span>
                                        </div>
                                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 3, paddingLeft: 12 }}>
                                          <span className="model-provider-tag">{getProviderLabel(m.baseUrl)}</span>
                                          <span className="model-role-tag" style={{ textTransform: 'capitalize' }}>{m.role}</span>
                                          {m.metadataSource && (
                                            <span className="model-ctx-tag" title={`Metadata source: ${m.metadataSource}`}>
                                              {m.metadataSource}
                                            </span>
                                          )}
                                        </div>
                                      </td>
                                      <td style={{ maxWidth: 200 }}>
                                        <div style={{ color: 'var(--text-primary)' }}>
                                          {m.bestFor || m.description || '—'}
                                        </div>
                                        {(m.capabilities ?? []).length > 0 && (
                                          <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>
                                            {(m.capabilities ?? []).slice(0, 3).join(', ')}
                                          </div>
                                        )}
                                      </td>
                                      <td style={{ whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>
                                        {formatModelSizeSummary(m)}
                                      </td>
                                      <td style={{ maxWidth: 165 }}>
                                        <div style={{ color: m.rateLimitRpm ? 'var(--teal)' : 'var(--text-secondary)' }}>
                                          {formatFreeLimitSummary(m)}
                                        </div>
                                        {m.accessTier && m.accessTier !== 'unknown' && (
                                          <span className="model-ctx-tag" style={{ display: 'inline-block', marginTop: 2, textTransform: 'uppercase' }}>
                                            {m.accessTier}
                                          </span>
                                        )}
                                      </td>
                                      <td style={{ whiteSpace: 'nowrap' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                                          {m.healthStatus === 'live' && cooldownSec === 0 && (
                                            <span className="badge" style={{ color: 'var(--teal)' }}>
                                              Live{m.latencyMs ? ` ${m.latencyMs}ms` : ''}
                                            </span>
                                          )}
                                          {(cooldownSec > 0 || m.healthStatus === 'rate_limited') && (
                                            <span className="badge" style={{ color: '#fcd34d' }}>
                                              {cooldownSec > 0 ? `429 · ${cooldownSec}s` : '429'}
                                            </span>
                                          )}
                                          {m.healthStatus === 'no_access' && (
                                            <span className="badge" style={{ color: '#fca5a5' }}>No Access</span>
                                          )}
                                          {isChat ? (
                                            <>
                                              <button
                                                type="button"
                                                className={`btn btn-sm ${isActive ? 'btn-primary' : ''}`}
                                                style={{ height: 21, fontSize: 10, padding: '0 6px' }}
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  void selectPoolModelInSettings(m);
                                                }}
                                              >
                                                {isActive ? 'Active' : 'Use'}
                                              </button>
                                              <button
                                                type="button"
                                                className="btn btn-sm"
                                                style={{ height: 21, fontSize: 10, padding: '0 5px', color: pIdx !== -1 ? 'var(--teal)' : undefined }}
                                                title={pIdx !== -1 ? 'Remove from priority failover chain' : 'Pin to priority failover chain'}
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  const next =
                                                    pIdx !== -1
                                                      ? priorityIds.filter((id) => id !== m.id)
                                                      : [...priorityIds, m.id];
                                                  setDraft((prev) => (prev ? { ...prev, modelPriorityIds: next } : prev));
                                                }}
                                              >
                                                {pIdx !== -1 ? `#${pIdx + 1}` : 'Pin'}
                                              </button>
                                              {pIdx !== -1 && (
                                                <>
                                                  <button
                                                    type="button"
                                                    className="btn btn-sm"
                                                    style={{ height: 21, fontSize: 10, padding: '0 4px' }}
                                                    disabled={pIdx === 0}
                                                    title="Move priority up"
                                                    onClick={(e) => {
                                                      e.stopPropagation();
                                                      movePriority(m.id, -1);
                                                    }}
                                                  >
                                                    ↑
                                                  </button>
                                                  <button
                                                    type="button"
                                                    className="btn btn-sm"
                                                    style={{ height: 21, fontSize: 10, padding: '0 4px' }}
                                                    disabled={pIdx === priorityIds.length - 1}
                                                    title="Move priority down"
                                                    onClick={(e) => {
                                                      e.stopPropagation();
                                                      movePriority(m.id, 1);
                                                    }}
                                                  >
                                                    ↓
                                                  </button>
                                                </>
                                              )}
                                              <select
                                                className="select"
                                                style={{ height: 21, fontSize: 9.5, padding: '0 4px', width: 'auto' }}
                                                title="Assign this pool model directly to an auto-routing role"
                                                value={currentRolePin}
                                                onClick={(e) => e.stopPropagation()}
                                                onChange={(e) => {
                                                  const chosen = e.target.value as '' | 'reasoning' | 'coder' | 'vision';
                                                  setDraft((prev) => {
                                                    if (!prev) return prev;
                                                    const nextPins = { ...(prev.poolRolePins ?? {}) };
                                                    if (nextPins.reasoning === m.id) delete nextPins.reasoning;
                                                    if (nextPins.coder === m.id) delete nextPins.coder;
                                                    if (nextPins.vision === m.id) delete nextPins.vision;
                                                    if (chosen) nextPins[chosen] = m.id;
                                                    return { ...prev, poolRolePins: nextPins };
                                                  });
                                                }}
                                              >
                                                <option value="">Auto</option>
                                                <option value="reasoning">Plan</option>
                                                <option value="coder">Code</option>
                                                <option value="vision">Vision</option>
                                              </select>
                                            </>
                                          ) : m.role === 'embed' ? (
                                            <button
                                              type="button"
                                              className={`btn btn-sm ${isRag ? 'btn-primary' : ''}`}
                                              style={{ height: 21, fontSize: 10, padding: '0 6px' }}
                                              onClick={() =>
                                                setDraft((prev) =>
                                                  prev ? { ...prev, ragEmbeddingModel: isRag ? '' : m.id } : prev,
                                                )
                                              }
                                            >
                                              {isRag ? 'RAG ✓' : 'Use RAG'}
                                            </button>
                                          ) : (
                                            <span className="badge">{m.role}</span>
                                          )}
                                        </div>
                                      </td>
                                    </tr>
                                  );
                                })}
                                {filteredRows.length === 0 && (
                                  <tr>
                                    <td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 14 }}>
                                      No models match this filter.
                                    </td>
                                  </tr>
                                )}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      );
                    })()}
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
                  {currentPersona.id !== 'persona-anddy' && (
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Name</span>
                      <input
                        className="input"
                        value={currentPersona.name}
                        onChange={(e) => updatePersona({ name: e.target.value })}
                      />
                    </label>
                  )}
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
            <button className="btn" onClick={closeWithoutSaving}>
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
