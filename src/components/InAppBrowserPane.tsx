import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookmarkPlus,
  Bug,
  ExternalLink,
  Home,
  Loader2,
  Play,
  RefreshCw,
  Sparkles,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import type { ArtifactItem } from '../../shared/types';
import { isMobileRuntime } from '../mobile/androidBridge';

interface ElectronWebviewEl extends HTMLElement {
  src: string;
  canGoBack: () => boolean;
  canGoForward: () => boolean;
  goBack: () => void;
  goForward: () => void;
  reload: () => void;
  stop: () => void;
  getURL: () => string;
  getTitle: () => string;
  executeJavaScript: (code: string) => Promise<unknown>;
}

const HOME_URL = 'https://duckduckgo.com';

function normalizeBrowserInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return HOME_URL;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/.*)?$/i.test(trimmed)) return `http://${trimmed}`;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(trimmed) && !trimmed.includes(' ')) {
    return `https://${trimmed}`;
  }
  return `https://duckduckgo.com/?q=${encodeURIComponent(trimmed)}`;
}

export interface InAppBrowserPaneProps {
  assistantName: string;
  initialUrl: string;
  onUrlChange: (url: string) => void;
  artifacts: ArtifactItem[];
  onSaveSkill: (skill: { name: string; description: string; content: string }) => Promise<void>;
  onSaveNote: (note: { title: string; content: string; tags?: string[] }) => Promise<void>;
  onSendPrompt: (prompt: string) => Promise<void>;
}

export const InAppBrowserPane: React.FC<InAppBrowserPaneProps> = ({
  assistantName,
  initialUrl,
  onUrlChange,
  artifacts,
  onSaveSkill,
  onSaveNote,
  onSendPrompt,
}) => {
  const [addressInput, setAddressInput] = useState(
    initialUrl && initialUrl !== 'about:blank' ? initialUrl : HOME_URL,
  );
  const [activeUrl, setActiveUrl] = useState(initialUrl || '');
  const [webviewSrc, setWebviewSrc] = useState(initialUrl || '');
  const lastSyncedUrlRef = useRef(initialUrl || '');
  const [previewHtml, setPreviewHtml] = useState('');
  const [previewKey, setPreviewKey] = useState(0);
  const [pageTitle, setPageTitle] = useState('');
  const [loading, setLoading] = useState(false);
  const [canBack, setCanBack] = useState(false);
  const [canForward, setCanForward] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [recording, setRecording] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [consoleErrors, setConsoleErrors] = useState<
    Array<{ id: string; level: 'warn' | 'error'; message: string; source?: string; line?: number; timestamp: number }>
  >([]);
  const [showConsole, setShowConsole] = useState(false);
  const webviewRef = useRef<ElectronWebviewEl | null>(null);
  const isDesktop = !isMobileRuntime();

  useEffect(() => {
    if (!initialUrl || initialUrl === lastSyncedUrlRef.current) return;
    lastSyncedUrlRef.current = initialUrl;
    setPreviewHtml('');
    setActiveUrl(initialUrl);
    setWebviewSrc(initialUrl);
    setAddressInput(initialUrl === 'about:blank' ? '' : initialUrl);
  }, [initialUrl]);

  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv || !isDesktop || previewHtml || !webviewSrc) return;

    const syncNav = () => {
      try {
        setCanBack(wv.canGoBack());
        setCanForward(wv.canGoForward());
        const current = wv.getURL();
        if (current) {
          lastSyncedUrlRef.current = current;
          setActiveUrl(current);
          setAddressInput(current === 'about:blank' ? '' : current);
          onUrlChange(current);
        }
        const t = wv.getTitle();
        if (t) setPageTitle(t);
      } catch {
        // Webview may not be fully attached yet
      }
    };

    const onStart = () => {
      setLoading(true);
      setStatusMsg('');
    };
    const onStop = () => {
      setLoading(false);
      syncNav();
    };
    const onNavigate = (e: Event) => {
      const ev = e as Event & { url?: string };
      if (ev.url) {
        lastSyncedUrlRef.current = ev.url;
        setActiveUrl(ev.url);
        setAddressInput(ev.url === 'about:blank' ? '' : ev.url);
        onUrlChange(ev.url);
      }
      syncNav();
    };
    const onTitle = (e: Event) => {
      const ev = e as Event & { title?: string };
      if (ev.title) setPageTitle(ev.title);
    };
    const onFail = (e: Event) => {
      const ev = e as Event & { errorCode?: number; errorDescription?: string; isMainFrame?: boolean };
      if (ev.isMainFrame && ev.errorCode && ev.errorCode !== -3) {
        setLoading(false);
        const msg = `Load error (${ev.errorCode}): ${ev.errorDescription || 'Failed to load page'}`;
        setStatusMsg(msg);
        setConsoleErrors((prev) => [
          ...prev.slice(-39),
          { id: `ce_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, level: 'error', message: msg, timestamp: Date.now() },
        ]);
      }
    };
    const onConsoleMessage = (e: Event) => {
      const ev = e as Event & { level?: number; message?: string; line?: number; sourceId?: string };
      const lvl = Number(ev.level ?? 0);
      if (lvl < 2) return;
      const text = String(ev.message || '').trim();
      if (!text) return;
      setConsoleErrors((prev) => [
        ...prev.slice(-39),
        {
          id: `ce_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          level: lvl >= 3 ? 'error' : 'warn',
          message: text.slice(0, 600),
          source: ev.sourceId ? String(ev.sourceId) : undefined,
          line: typeof ev.line === 'number' && ev.line > 0 ? ev.line : undefined,
          timestamp: Date.now(),
        },
      ]);
    };

    wv.addEventListener('did-start-loading', onStart);
    wv.addEventListener('did-stop-loading', onStop);
    wv.addEventListener('did-navigate', onNavigate);
    wv.addEventListener('did-navigate-in-page', onNavigate);
    wv.addEventListener('page-title-updated', onTitle);
    wv.addEventListener('did-fail-load', onFail);
    wv.addEventListener('console-message', onConsoleMessage);
    return () => {
      wv.removeEventListener('did-start-loading', onStart);
      wv.removeEventListener('did-stop-loading', onStop);
      wv.removeEventListener('did-navigate', onNavigate);
      wv.removeEventListener('did-navigate-in-page', onNavigate);
      wv.removeEventListener('page-title-updated', onTitle);
      wv.removeEventListener('did-fail-load', onFail);
      wv.removeEventListener('console-message', onConsoleMessage);
    };
  }, [isDesktop, onUrlChange, previewHtml, webviewSrc]);

  const navigate = (rawTarget: string) => {
    const normalized = normalizeBrowserInput(rawTarget);
    lastSyncedUrlRef.current = normalized;
    setPreviewHtml('');
    setStatusMsg('');
    setConsoleErrors([]);
    setActiveUrl(normalized);
    setWebviewSrc(normalized);
    setAddressInput(normalized);
    onUrlChange(normalized);
  };

  const sendConsoleErrorsToChat = async () => {
    if (consoleErrors.length === 0) return;
    const formatted = consoleErrors
      .map(
        (err, idx) =>
          `${idx + 1}. [${err.level.toUpperCase()}] ${err.message}${err.source ? ` (${err.source}${err.line ? `:${err.line}` : ''})` : ''}`,
      )
      .join('\n');
    await onSendPrompt(
      `The In-App Browser captured these console errors/warnings on ${activeUrl || addressInput || 'the current page'}:\n\n\`\`\`\n${formatted}\n\`\`\`\n\nPlease diagnose the root cause in my project and fix the errors.`,
    );
    setStatusMsg('Sent console errors to chat for auto-fix.');
  };

  const extractCurrentPageText = async (): Promise<{ url: string; title: string; text: string }> => {
    const fallbackUrl = addressInput.trim() || activeUrl;
    if (webviewRef.current && isDesktop && !previewHtml) {
      try {
        const res = (await webviewRef.current.executeJavaScript(
          `(() => ({ url: location.href, title: document.title, text: (document.body?.innerText || '').slice(0, 12000) }))()`,
        )) as { url?: string; title?: string; text?: string };
        return {
          url: res?.url || fallbackUrl,
          title: res?.title || pageTitle || fallbackUrl,
          text: (res?.text || '').trim(),
        };
      } catch {
        // Fallback to clipper below
      }
    }
    const clipped = await window.anddy.clipper.clipUrl(fallbackUrl, false);
    if (!clipped.ok) throw new Error(clipped.error || 'Could not extract page text.');
    return { url: clipped.url, title: clipped.title, text: clipped.content };
  };

  const handleAskAi = async () => {
    if (!activeUrl && !previewHtml) return;
    setBusyAction(true);
    setStatusMsg('');
    try {
      const page = previewHtml
        ? { url: 'local-preview', title: 'HTML Preview', text: previewHtml.slice(0, 10000) }
        : await extractCurrentPageText();
      await onSendPrompt(
        `I'm looking at this page in the In-App Browser:\nTitle: ${page.title}\nURL: ${page.url}\n\n${page.text.slice(0, 10000)}\n\nPlease summarize the key points or help me analyze it.`,
      );
      setStatusMsg('Sent page content to chat.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleClipNote = async () => {
    if (!activeUrl) return;
    setBusyAction(true);
    setStatusMsg('');
    try {
      const page = await extractCurrentPageText();
      await onSaveNote({
        title: `[Web] ${page.title}`.slice(0, 80),
        content: `Source: ${page.url}\n\n${page.text}`,
        tags: ['browser', 'clipped'],
      });
      setStatusMsg(`Saved "${page.title.slice(0, 40)}" to Notes.`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          navigate(addressInput);
        }}
        style={{
          padding: 7,
          display: 'flex',
          alignItems: 'center',
          gap: 4,
          borderBottom: '1px solid var(--border-subtle)',
          flexWrap: 'wrap',
        }}
      >
        <button
          type="button"
          className="icon-btn"
          disabled={!isDesktop || !canBack}
          title="Back"
          onClick={() => webviewRef.current?.goBack()}
        >
          <ArrowLeft size={13} />
        </button>
        <button
          type="button"
          className="icon-btn"
          disabled={!isDesktop || !canForward}
          title="Forward"
          onClick={() => webviewRef.current?.goForward()}
        >
          <ArrowRight size={13} />
        </button>
        <button
          type="button"
          className="icon-btn"
          title={loading ? 'Stop loading' : 'Reload'}
          onClick={() => {
            if (previewHtml) {
              setPreviewKey((k) => k + 1);
            } else if (webviewRef.current && isDesktop) {
              if (loading) webviewRef.current.stop();
              else webviewRef.current.reload();
            } else {
              setPreviewKey((k) => k + 1);
            }
          }}
        >
          {loading ? <Square size={11} /> : <RefreshCw size={12} />}
        </button>
        <button
          type="button"
          className="icon-btn"
          title="Home (DuckDuckGo)"
          onClick={() => navigate(HOME_URL)}
        >
          <Home size={12} />
        </button>
        <input
          className="input"
          style={{ flex: 1, minWidth: 120, height: 27, fontSize: 11.5 }}
          placeholder="Enter URL or search query..."
          value={addressInput}
          onChange={(e) => setAddressInput(e.target.value)}
        />
        <button
          type="button"
          className="icon-btn"
          disabled={!activeUrl}
          title="Open in External Browser (Chrome / Edge)"
          onClick={() => {
            if (activeUrl) void window.anddy.app.openExternal(activeUrl);
          }}
        >
          <ExternalLink size={12} />
        </button>
      </form>

      <div
        style={{
          padding: '4px 7px',
          display: 'flex',
          alignItems: 'center',
          gap: 5,
          borderBottom: '1px solid var(--border-subtle)',
          flexWrap: 'wrap',
        }}
      >
        <button
          type="button"
          className="btn btn-sm"
          style={{ height: 22, fontSize: 10.5 }}
          disabled={busyAction || (!activeUrl && !previewHtml)}
          title={`Send current page to ${assistantName} chat`}
          onClick={() => void handleAskAi()}
        >
          {busyAction ? <Loader2 size={10} className="spin" /> : <Sparkles size={10} color="var(--teal)" />} Ask {assistantName}
        </button>
        <button
          type="button"
          className="btn btn-sm"
          style={{ height: 22, fontSize: 10.5 }}
          disabled={busyAction || !activeUrl}
          title="Save current page text to Notes"
          onClick={() => void handleClipNote()}
        >
          <BookmarkPlus size={10} /> Clip
        </button>
        <button
          type="button"
          className="btn btn-sm"
          style={{ height: 22, fontSize: 10.5 }}
          title="Load index.html from Project Folder"
          onClick={async () => {
            try {
              const f = await window.anddy.workspace.readFile('index.html');
              if (!f.isBinary && f.content) {
                setPreviewHtml(f.content);
                setPreviewKey((k) => k + 1);
              } else {
                setStatusMsg('No readable index.html found in Project Folder.');
              }
            } catch {
              setStatusMsg('No index.html found in Project Folder.');
            }
          }}
        >
          index.html
        </button>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          style={{ height: 22, fontSize: 10.5 }}
          disabled={recording}
          title="Open site in Interactive Recorder to capture clicks & form fills into a reusable Skill"
          onClick={async () => {
            const targetUrl = activeUrl.trim() || 'https://example.com';
            setRecording(true);
            setStatusMsg('Recorder open — interact with the site, then close the recorder window to save steps.');
            try {
              const res = await window.anddy.recorder.recordSession(targetUrl);
              if (res.ok && res.steps.length > 0) {
                await onSaveSkill({
                  name: `Workflow: ${targetUrl.replace(/^https?:\/\//i, '').slice(0, 26)}`,
                  description: `Recorded ${res.steps.length} browser steps`,
                  content: res.summaryMarkdown,
                });
                setStatusMsg(`Saved ${res.steps.length} recorded step(s) as a Skill!`);
              } else {
                setStatusMsg(res.error || 'No steps recorded.');
              }
            } finally {
              setRecording(false);
            }
          }}
        >
          {recording ? <Loader2 size={10} className="spin" /> : <Play size={10} />} Record
        </button>
        <button
          type="button"
          className="btn btn-sm"
          style={{
            height: 22,
            fontSize: 10.5,
            borderColor: consoleErrors.some((c) => c.level === 'error')
              ? 'rgba(239,68,68,0.55)'
              : undefined,
            color: consoleErrors.some((c) => c.level === 'error') ? '#fca5a5' : undefined,
          }}
          title="Toggle captured browser console warnings & errors"
          onClick={() => setShowConsole((v) => !v)}
        >
          <Terminal size={10} /> Console ({consoleErrors.length})
        </button>
        {consoleErrors.length > 0 && (
          <button
            type="button"
            className="btn btn-danger btn-sm"
            style={{ height: 22, fontSize: 10.5 }}
            title={`Send captured console errors to ${assistantName} to fix`}
            onClick={() => void sendConsoleErrorsToChat()}
          >
            <Bug size={10} /> Fix Errors
          </button>
        )}
      </div>

      {showConsole && (
        <div
          style={{
            maxHeight: 150,
            overflowY: 'auto',
            background: '#080b12',
            borderBottom: '1px solid var(--border-subtle)',
            padding: 6,
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 10.5, color: 'var(--text-muted)' }}>
            <span>Captured Console ({consoleErrors.length})</span>
            <div style={{ display: 'flex', gap: 4 }}>
              {consoleErrors.length > 0 && (
                <>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ height: 18, fontSize: 10, padding: '0 6px' }}
                    onClick={() => void sendConsoleErrorsToChat()}
                  >
                    Send to Chat
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ height: 18, fontSize: 10, padding: '0 6px' }}
                    onClick={() => setConsoleErrors([])}
                  >
                    <Trash2 size={9} /> Clear
                  </button>
                </>
              )}
            </div>
          </div>
          {consoleErrors.length === 0 ? (
            <div style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
              No console warnings or errors captured yet.
            </div>
          ) : (
            consoleErrors.map((err) => (
              <div
                key={err.id}
                style={{
                  fontSize: 10.5,
                  fontFamily: 'var(--font-mono)',
                  color: err.level === 'error' ? '#fca5a5' : '#fcd34d',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  borderLeft: `2px solid ${err.level === 'error' ? '#ef4444' : '#f59e0b'}`,
                  paddingLeft: 6,
                }}
              >
                {err.message}
                {err.source && (
                  <span style={{ color: 'var(--text-muted)' }}>
                    {' '}({err.source.split('/').pop()}{err.line ? `:${err.line}` : ''})
                  </span>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {loading && (
        <div
          style={{
            height: 2,
            background: 'linear-gradient(90deg, var(--teal), var(--violet), var(--teal))',
            opacity: 0.9,
          }}
        />
      )}

      {statusMsg && (
        <div style={{ padding: '4px 8px', fontSize: 11, color: 'var(--teal)', borderBottom: '1px solid var(--border-subtle)' }}>
          {statusMsg}
        </div>
      )}

      {artifacts.filter((a) => a.kind === 'html').length > 0 && (
        <div style={{ padding: '4px 8px', display: 'flex', gap: 4, flexWrap: 'wrap', borderBottom: '1px solid var(--border-subtle)' }}>
          {artifacts
            .filter((a) => a.kind === 'html')
            .map((art) => (
              <button
                key={art.id}
                className="pill-btn"
                style={{ height: 22, fontSize: 11 }}
                onClick={() => {
                  setPreviewHtml(art.content);
                  setPreviewKey((k) => k + 1);
                }}
              >
                {art.title}
              </button>
            ))}
        </div>
      )}

      <div style={{ flex: 1, minHeight: 0, background: '#fff', display: 'flex' }}>
        {previewHtml ? (
          <iframe
            key={previewKey}
            title={`${assistantName} Live Preview`}
            sandbox="allow-scripts allow-forms allow-modals"
            srcDoc={previewHtml}
            style={{ width: '100%', height: '100%', border: 'none' }}
          />
        ) : webviewSrc.trim() ? (
          isDesktop ? (
            <webview
              ref={webviewRef as React.RefObject<HTMLElement>}
              src={webviewSrc.trim()}
              partition="persist:andy-browser"
              allowpopups={false}
              style={{ width: '100%', height: '100%', border: 'none', flex: 1 }}
            />
          ) : (
            <iframe
              key={previewKey}
              title={`${assistantName} Browser`}
              src={webviewSrc.trim()}
              style={{ width: '100%', height: '100%', border: 'none' }}
            />
          )
        ) : (
          <div style={{ padding: 16, color: 'var(--text-secondary)', fontSize: 12.5, background: 'var(--bg-app)', width: '100%' }}>
            <div style={{ fontWeight: 600, color: 'var(--text-primary)', marginBottom: 6 }}>
              In-App Chromium Browser Ready
            </div>
            <div style={{ marginBottom: 10 }}>
              Click any link in chat to open it right here (hold <code>Ctrl</code> + click to open in Chrome/Edge).
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {[
                ['DuckDuckGo', 'https://duckduckgo.com'],
                ['GitHub', 'https://github.com'],
                ['YouTube', 'https://www.youtube.com'],
                ['localhost:5173', 'http://localhost:5173'],
              ].map(([label, u]) => (
                <button key={label} type="button" className="btn btn-sm" onClick={() => navigate(u)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
