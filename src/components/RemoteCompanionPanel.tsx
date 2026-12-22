import React, { useEffect, useState } from 'react';
import { Check, Loader2, RefreshCw, Send, ShieldAlert, Terminal, Wifi, X } from 'lucide-react';
import type { ApprovalDecision, ApprovalRequest, ChatSession, ChatSessionSummary } from '../../shared/types';
import { useAnddyStore } from '../state/useAnddyStore';

interface RemoteStatePayload {
  ok: boolean;
  workingDirectory?: string;
  pendingApprovals?: ApprovalRequest[];
  chats?: ChatSessionSummary[];
  error?: string;
}

export const RemoteCompanionPanel: React.FC = () => {
  const { settings, saveSettings } = useAnddyStore();
  const assistantName = settings?.assistantName?.trim() || 'Andy';
  const [url, setUrl] = useState(settings?.companionUrl || '');
  const [token, setToken] = useState(settings?.companionToken || '');
  const [connected, setConnected] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [pcDir, setPcDir] = useState('');
  const [remoteChats, setRemoteChats] = useState<ChatSessionSummary[]>([]);
  const [activeRemoteChat, setActiveRemoteChat] = useState<ChatSession | null>(null);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [prompt, setPrompt] = useState('');
  const [cmdInput, setCmdInput] = useState('');
  const [cmdOut, setCmdOut] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (settings?.companionUrl && !url) setUrl(settings.companionUrl);
    if (settings?.companionToken && !token) setToken(settings.companionToken);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings?.companionUrl, settings?.companionToken]);

  const fetchState = async (baseUrl = url, tok = token) => {
    const clean = baseUrl.trim().replace(/\/+$/, '');
    if (!clean) return;
    setBusy(true);
    try {
      const r = await fetch(`${clean}/api/state`, {
        headers: { 'x-andy-token': tok.trim() },
        signal: AbortSignal.timeout(6000),
      });
      const json = (await r.json()) as RemoteStatePayload;
      if (!r.ok || !json.ok) {
        setConnected(false);
        setStatusMsg(json.error || `HTTP ${r.status}`);
        return;
      }
      setConnected(true);
      setStatusMsg(`Connected to ${assistantName} PC`);
      setPcDir(json.workingDirectory || '');
      setApprovals(json.pendingApprovals ?? []);
      const list = json.chats ?? [];
      setRemoteChats(list);
      if (list[0]?.id) {
        const cr = await fetch(`${clean}/api/chats/${encodeURIComponent(list[0].id)}`, {
          headers: { 'x-andy-token': tok.trim() },
          signal: AbortSignal.timeout(6000),
        });
        const cj = (await cr.json()) as { ok?: boolean; chat?: ChatSession };
        if (cj.ok && cj.chat) setActiveRemoteChat(cj.chat);
      }
    } catch (err) {
      setConnected(false);
      setStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!connected || !url.trim()) return;
    const clean = url.trim().replace(/\/+$/, '');
    const es = new EventSource(`${clean}/api/events?token=${encodeURIComponent(token.trim())}`);
    let deltaTimer: ReturnType<typeof setTimeout> | null = null;
    es.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data) as { type?: string; request?: ApprovalRequest; chat?: ChatSession };
        if (parsed.type === 'approval_required' && parsed.request) {
          setApprovals((prev) => [parsed.request!, ...prev.filter((a) => a.approvalId !== parsed.request!.approvalId)]);
        } else if (parsed.type === 'done' && parsed.chat) {
          if (deltaTimer) {
            clearTimeout(deltaTimer);
            deltaTimer = null;
          }
          setActiveRemoteChat(parsed.chat);
        } else if (parsed.type === 'text_delta' && !deltaTimer) {
          deltaTimer = setTimeout(() => {
            deltaTimer = null;
            void fetchState(clean, token);
          }, 1000);
        }
      } catch {
        // Ignore malformed SSE event
      }
    };
    return () => {
      if (deltaTimer) clearTimeout(deltaTimer);
      es.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, url, token]);

  const sendRemotePrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || !url.trim()) return;
    const clean = url.trim().replace(/\/+$/, '');
    setBusy(true);
    try {
      const r = await fetch(`${clean}/api/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-andy-token': token.trim() },
        body: JSON.stringify({
          chatId: activeRemoteChat?.id || remoteChats[0]?.id,
          prompt: prompt.trim(),
        }),
      });
      if (r.ok) {
        setPrompt('');
        setTimeout(() => void fetchState(), 800);
      }
    } finally {
      setBusy(false);
    }
  };

  const resolveRemoteApproval = async (approvalId: string, decision: ApprovalDecision) => {
    const clean = url.trim().replace(/\/+$/, '');
    await fetch(`${clean}/api/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-andy-token': token.trim() },
      body: JSON.stringify({ approvalId, decision }),
    });
    setApprovals((prev) => prev.filter((a) => a.approvalId !== approvalId));
  };

  const runRemoteShell = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cmdInput.trim() || !url.trim()) return;
    const clean = url.trim().replace(/\/+$/, '');
    setBusy(true);
    try {
      const r = await fetch(`${clean}/api/terminal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-andy-token': token.trim() },
        body: JSON.stringify({ command: cmdInput.trim() }),
      });
      const j = (await r.json()) as { ok?: boolean; output?: string; error?: string };
      setCmdOut(j.output || j.error || '(done)');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, overflowY: 'auto', padding: 10, gap: 10 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5 }}>
            <Wifi size={12} color={connected ? 'var(--teal)' : 'var(--text-muted)'} /> PC Remote Mirror
          </span>
          <button className="btn btn-sm" onClick={() => void fetchState()} disabled={busy || !url.trim()}>
            <RefreshCw size={11} className={busy ? 'spin' : undefined} /> Sync
          </button>
        </div>
        <input
          className="input"
          style={{ height: 28, fontSize: 12 }}
          placeholder="PC URL (http://192.168.x.x:47910)"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
        <div style={{ display: 'flex', gap: 6 }}>
          <input
            className="input"
            type="password"
            style={{ flex: 1, height: 28, fontSize: 12 }}
            placeholder="Companion Token"
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
          <button
            className="btn btn-primary btn-sm"
            style={{ height: 28 }}
            onClick={async () => {
              if (settings) {
                await saveSettings({ ...settings, companionUrl: url.trim(), companionToken: token.trim() });
              }
              await fetchState(url, token);
            }}
          >
            Connect
          </button>
        </div>
        {statusMsg && <div style={{ fontSize: 11, color: connected ? 'var(--teal)' : '#fca5a5' }}>{statusMsg}</div>}
        {pcDir && <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>PC Folder: {pcDir}</div>}
      </div>

      {approvals.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {approvals.map((req) => (
            <div
              key={req.approvalId}
              style={{
                padding: 8,
                borderRadius: 8,
                border: '1px solid #f59e0b',
                background: 'rgba(245, 158, 11, 0.12)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ fontSize: 11.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5 }}>
                <ShieldAlert size={13} color="#f59e0b" /> Approve PC Action ({req.toolName})
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)', wordBreak: 'break-word' }}>{req.summary}</div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  className="btn btn-primary btn-sm"
                  onClick={() => void resolveRemoteApproval(req.approvalId, 'approve')}
                >
                  <Check size={11} /> Approve
                </button>
                <button
                  className="btn btn-danger btn-sm"
                  onClick={() => void resolveRemoteApproval(req.approvalId, 'reject')}
                >
                  <X size={11} /> Reject
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {connected && (
        <>
          <form onSubmit={sendRemotePrompt} style={{ display: 'flex', gap: 5 }}>
            <input
              className="input"
              style={{ flex: 1, height: 30, fontSize: 12 }}
              placeholder={`Send prompt to PC ${assistantName}...`}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
            />
            <button type="submit" className="btn btn-primary btn-sm" style={{ height: 30 }} disabled={busy}>
              {busy ? <Loader2 size={12} className="spin" /> : <Send size={12} />}
            </button>
          </form>

          {activeRemoteChat && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)' }}>
                Live PC Chat: {activeRemoteChat.title}
              </div>
              {activeRemoteChat.messages.slice(-6).map((m) => (
                <div
                  key={m.id}
                  style={{
                    padding: 8,
                    borderRadius: 8,
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border-subtle)',
                    fontSize: 11.5,
                  }}
                >
                  <strong style={{ color: m.role === 'user' ? 'var(--teal)' : 'var(--violet)' }}>
                    {m.role === 'user' ? 'You' : assistantName}:{' '}
                  </strong>
                  <span style={{ whiteSpace: 'pre-wrap' }}>{m.content.slice(0, 600)}</span>
                </div>
              ))}
            </div>
          )}

          <form onSubmit={runRemoteShell} style={{ display: 'flex', gap: 5, marginTop: 4 }}>
            <input
              className="input"
              style={{ flex: 1, height: 28, fontSize: 11.5, fontFamily: 'var(--font-mono)' }}
              placeholder="Remote PowerShell command on PC..."
              value={cmdInput}
              onChange={(e) => setCmdInput(e.target.value)}
            />
            <button type="submit" className="btn btn-sm" style={{ height: 28 }}>
              <Terminal size={12} /> Run
            </button>
          </form>
          {cmdOut && (
            <pre
              style={{
                margin: 0,
                padding: 8,
                borderRadius: 6,
                background: '#05070c',
                fontSize: 11,
                maxHeight: 160,
                overflow: 'auto',
                whiteSpace: 'pre-wrap',
              }}
            >
              {cmdOut}
            </pre>
          )}
        </>
      )}
    </div>
  );
};
