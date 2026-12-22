import React, { useEffect, useState } from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import {
  Camera,
  Check,
  ClipboardPaste,
  Copy,
  Languages,
  Loader2,
  Maximize2,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { useAnddyStore } from '../state/useAnddyStore';

export const SpotlightHud: React.FC = () => {
  const { settings, activeChat, isStreaming, sendMessage, createChat, captureScreen, attachments } = useAnddyStore();
  const assistantName = settings?.assistantName?.trim() || 'Andy';
  const [prompt, setPrompt] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') void window.anddy.hud.hide();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const lastAssistant = [...(activeChat?.messages ?? [])]
    .reverse()
    .find((m) => m.role === 'assistant');

  const submit = async (customText?: string) => {
    const text = (customText ?? prompt).trim();
    if (!text && attachments.length === 0) return;
    if (!customText) setPrompt('');
    await sendMessage(text);
  };

  const quickClipboard = async () => {
    const clip = (await window.anddy.clipboard.readText()).trim();
    if (!clip) return;
    await submit(`Explain or summarize this concisely:\n\n${clip.slice(0, 6000)}`);
  };

  const quickTranslate = async () => {
    const clip = (await window.anddy.clipboard.readText()).trim();
    if (!clip) return;
    await submit(
      `Translate naturally between Bangla and English (auto-detect source language):\n\n${clip.slice(0, 6000)}`,
    );
  };

  const quickCapture = async () => {
    await captureScreen();
    setPrompt((prev) => prev || 'What is on this screen? Explain or help with any errors.');
  };

  const copyAnswer = async () => {
    if (!lastAssistant?.content) return;
    await window.anddy.clipboard.writeText(lastAssistant.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  return (
    <div
      style={{
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--bg-app)',
        color: 'var(--text-primary)',
        border: '1px solid var(--border-subtle)',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          height: 36,
          padding: '0 10px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          borderBottom: '1px solid var(--border-subtle)',
          WebkitAppRegion: 'drag',
        } as React.CSSProperties}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700 }}>
          <Sparkles size={13} color="var(--teal)" />
          <span>{assistantName} Quick Spotlight</span>
          <span style={{ fontSize: 10.5, color: 'var(--text-muted)', fontWeight: 400 }}>(Ctrl+Shift+H)</span>
        </div>
        <div style={{ display: 'flex', gap: 4, WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
          <button
            className="btn btn-sm"
            style={{ height: 24, fontSize: 11 }}
            onClick={() => void createChat()}
            title="Start fresh chat"
          >
            New
          </button>
          <button
            className="btn btn-sm"
            style={{ height: 24, fontSize: 11 }}
            onClick={() => void window.anddy.hud.openMain()}
            title={`Open full ${assistantName} window`}
          >
            <Maximize2 size={11} /> Full App
          </button>
          <button className="icon-btn" onClick={() => void window.anddy.hud.hide()} title="Hide (Esc)">
            <X size={14} />
          </button>
        </div>
      </div>

      <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 8, borderBottom: '1px solid var(--border-subtle)' }}>
        <div style={{ display: 'flex', gap: 6 }}>
          <input
            autoFocus
            className="input"
            style={{ flex: 1, height: 34, fontSize: 13 }}
            placeholder={`Ask ${assistantName} anything instantly... (Enter to send)`}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void submit();
              }
            }}
          />
          <button
            className="btn btn-primary btn-sm"
            style={{ height: 34 }}
            disabled={isStreaming}
            onClick={() => void submit()}
          >
            {isStreaming ? <Loader2 size={13} className="spin" /> : <Send size={13} />}
          </button>
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <button className="pill-btn" style={{ height: 24, fontSize: 11 }} onClick={() => void quickClipboard()}>
            <ClipboardPaste size={11} /> Explain Clipboard
          </button>
          <button className="pill-btn" style={{ height: 24, fontSize: 11 }} onClick={() => void quickTranslate()}>
            <Languages size={11} /> Translate BN ↔ EN
          </button>
          <button className="pill-btn" style={{ height: 24, fontSize: 11 }} onClick={() => void quickCapture()}>
            <Camera size={11} /> Capture Screen
          </button>
          {attachments.length > 0 && (
            <span className="badge">{attachments.length} attachment(s) ready</span>
          )}
        </div>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: 12, fontSize: 13 }}>
        {!lastAssistant ? (
          <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>
            Ready. Type a prompt above or click one of the quick actions.
          </div>
        ) : (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: 11, color: 'var(--teal)', fontWeight: 600 }}>
                {isStreaming ? 'Thinking & replying...' : 'Latest Reply'}
              </span>
              {lastAssistant.content && (
                <button className="btn btn-sm" style={{ height: 22, fontSize: 11 }} onClick={() => void copyAnswer()}>
                  {copied ? <Check size={11} color="var(--success)" /> : <Copy size={11} />} Copy
                </button>
              )}
            </div>
            <div
              className="markdown-body"
              dangerouslySetInnerHTML={{
                __html: DOMPurify.sanitize(
                  marked.parse(lastAssistant.content || (isStreaming ? '...' : ''), { async: false }) as string,
                ),
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
};
