import React, { useEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import {
  BookmarkPlus,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Loader2,
  Paperclip,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Volume2,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import type { ChatMessage } from '../../shared/types';
import { useAnddyStore } from '../state/useAnddyStore';

const STARTER_PROMPTS = [
  {
    title: 'Plan my day & tasks',
    prompt: 'Help me organize my top 3 priorities for today and add them to my task list.',
  },
  {
    title: 'Summarize & save a note',
    prompt: 'Ask me what topic I want to study, then summarize key points and save a structured note.',
  },
  {
    title: 'Draft a clear message',
    prompt: 'Help me write a concise, friendly follow-up email to a colleague about next week’s kickoff.',
  },
  {
    title: 'Brainstorm ideas',
    prompt: 'Let’s brainstorm 5 creative weekend mini-projects I can build and test quickly.',
  },
];

const AssistantBubble: React.FC<{
  message: ChatMessage;
  isLastAssistant: boolean;
}> = ({ message, isLastAssistant }) => {
  const { regenerateLast, isStreaming, saveNote, setShowDrawer, setDrawerTab } = useAnddyStore();
  const [showThinking, setShowThinking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);

  const html = useMemo(() => {
    if (!message.content) return '';
    return DOMPurify.sanitize(marked.parse(message.content, { async: false }) as string);
  }, [message.content]);

  const copyText = async () => {
    await window.anddy.clipboard.writeText(message.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const toggleSpeak = () => {
    if (!('speechSynthesis' in window)) return;
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(message.content);
    utter.onend = () => setSpeaking(false);
    utter.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utter);
  };

  const saveAsNote = async () => {
    const firstLine = message.content.split(/\r?\n/).find((l) => l.trim()) || 'Anddy Note';
    await saveNote({
      title: firstLine.replace(/^#+\s*/, '').slice(0, 48),
      content: message.content,
      tags: ['from-chat'],
    });
    setDrawerTab('notes');
    setShowDrawer(true);
  };

  return (
    <div className="msg-assistant-wrap">
      {message.thinking && (
        <div className="thinking-accordion">
          <div
            style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontWeight: 500 }}
            onClick={() => setShowThinking((v) => !v)}
          >
            <Brain size={13} color="var(--violet)" />
            <span>Thinking</span>
            {showThinking ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </div>
          {showThinking && (
            <div style={{ marginTop: 6, whiteSpace: 'pre-wrap', fontSize: 12 }}>{message.thinking}</div>
          )}
        </div>
      )}

      {message.toolActivities && message.toolActivities.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {message.toolActivities.map((t) => (
            <span key={t.id} className="tool-pill" title={t.result || JSON.stringify(t.args)}>
              {t.status === 'running' && <Loader2 size={12} className="spin" color="var(--teal)" />}
              {t.status === 'completed' && <CheckCircle2 size={12} color="var(--success)" />}
              {t.status === 'error' && <XCircle size={12} color="var(--danger)" />}
              <span>{t.result || t.name}</span>
            </span>
          ))}
        </div>
      )}

      {message.content && (
        <div className="markdown-body" dangerouslySetInnerHTML={{ __html: html }} />
      )}

      {message.content && (
        <div className="msg-actions">
          <button className="icon-btn" title="Copy" onClick={() => void copyText()}>
            {copied ? <Check size={13} color="var(--success)" /> : <Copy size={13} />}
          </button>
          <button className="icon-btn" title={speaking ? 'Stop reading' : 'Read aloud'} onClick={toggleSpeak}>
            <Volume2 size={13} color={speaking ? 'var(--teal)' : undefined} />
          </button>
          <button className="icon-btn" title="Save to Notes" onClick={() => void saveAsNote()}>
            <BookmarkPlus size={13} />
          </button>
          {isLastAssistant && !isStreaming && (
            <button className="icon-btn" title="Regenerate response" onClick={() => void regenerateLast()}>
              <RefreshCw size={13} />
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export const ChatView: React.FC = () => {
  const {
    settings,
    activeChat,
    isStreaming,
    sendMessage,
    stopStreaming,
    attachments,
    pickAttachment,
    removeAttachment,
    toggleAssistantTools,
    setShowSettings,
  } = useAnddyStore();

  const [input, setInput] = useState('');
  const [copiedUserMsgId, setCopiedUserMsgId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [activeChat?.messages]);

  const activeProfile = settings?.profiles.find((p) => p.id === settings.activeProfileId);
  const missingKey =
    activeProfile &&
    !activeProfile.apiKey.trim() &&
    !activeProfile.baseUrl.includes('localhost') &&
    !activeProfile.baseUrl.includes('127.0.0.1');

  const submit = async () => {
    const trimmed = input.trim();
    if (!trimmed || isStreaming) return;
    setInput('');
    await sendMessage(trimmed);
  };

  const pasteIntoInput = async () => {
    const text = await window.anddy.clipboard.readText();
    if (!text) return;
    const el = inputRef.current;
    if (!el) {
      setInput((prev) => prev + text);
      return;
    }
    const start = el.selectionStart ?? input.length;
    const end = el.selectionEnd ?? input.length;
    const next = input.slice(0, start) + text + input.slice(end);
    setInput(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + text.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const messages = activeChat?.messages ?? [];
  const lastAssistantId = [...messages].reverse().find((m) => m.role === 'assistant')?.id;

  return (
    <main className="chat-main">
      <div className="chat-scroll" ref={scrollRef}>
        {messages.length === 0 ? (
          <div
            style={{
              height: '100%',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              textAlign: 'center',
            }}
          >
            <div className="anddy-orb" style={{ width: 48, height: 48, borderRadius: 15, marginBottom: 14 }}>
              <Sparkles size={24} color="#fff" />
            </div>
            <h1 style={{ margin: '0 0 6px', fontSize: 22, fontWeight: 700 }}>Hey, I’m Anddy</h1>
            <p style={{ margin: 0, color: 'var(--text-secondary)', maxWidth: 460 }}>
              Your personal Windows AI assistant for conversations, tasks, notes, writing, and research — powered by{' '}
              <strong>{activeProfile?.model || 'any API model'}</strong>.
            </p>

            {missingKey && (
              <div
                style={{
                  marginTop: 14,
                  padding: '9px 14px',
                  borderRadius: 10,
                  background: 'var(--violet-soft)',
                  border: '1px solid rgba(139,92,246,0.38)',
                  fontSize: 12.5,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                }}
              >
                <span>Add your API key in Settings to start chatting with {activeProfile?.name}.</span>
                <button className="btn btn-primary btn-sm" onClick={() => setShowSettings(true)}>
                  Open Settings
                </button>
              </div>
            )}

            <div className="welcome-grid">
              {STARTER_PROMPTS.map((item) => (
                <button
                  key={item.title}
                  className="starter-card"
                  onClick={() => void sendMessage(item.prompt)}
                >
                  <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 4 }}>{item.title}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{item.prompt}</div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="chat-column">
            {messages.map((m) =>
              m.role === 'user' ? (
                <div key={m.id} className="msg-user-wrap" style={{ flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                  <div className="msg-user-bubble">
                    <div style={{ whiteSpace: 'pre-wrap' }}>{m.content}</div>
                    {m.attachments && m.attachments.length > 0 && (
                      <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                        {m.attachments.map((att, idx) => (
                          <span key={idx} className="badge">
                            {att.name}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <button
                    className="icon-btn"
                    title="Copy message"
                    onClick={() => {
                      void window.anddy.clipboard.writeText(m.content).then(() => {
                        setCopiedUserMsgId(m.id);
                        setTimeout(() => setCopiedUserMsgId(null), 1400);
                      });
                    }}
                  >
                    {copiedUserMsgId === m.id ? <Check size={12} color="var(--success)" /> : <Copy size={12} />}
                  </button>
                </div>
              ) : (
                <AssistantBubble key={m.id} message={m} isLastAssistant={m.id === lastAssistantId} />
              ),
            )}
          </div>
        )}
      </div>

      <div className="composer-dock">
        <div className="composer-card">
          {attachments.length > 0 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {attachments.map((att, idx) => (
                <span key={idx} className="badge" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  {att.name}
                  <X size={11} style={{ cursor: 'pointer' }} onClick={() => removeAttachment(idx)} />
                </span>
              ))}
            </div>
          )}

          <textarea
            ref={inputRef}
            className="composer-input"
            placeholder="Ask Anddy anything... (Enter to send, Shift+Enter for new line)"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void submit();
              }
            }}
          />

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button className="pill-btn" onClick={() => void pasteIntoInput()} title="Paste from clipboard (Ctrl+V)">
                <ClipboardPaste size={13} /> Paste
              </button>
              <button className="pill-btn" onClick={() => void pickAttachment()} title="Attach a text or markdown file">
                <Paperclip size={13} /> Attach
              </button>
              <button
                className={`pill-btn ${settings?.enableAssistantTools ? 'active' : ''}`}
                onClick={() => void toggleAssistantTools()}
                title="Let Anddy manage your Tasks & Notes automatically"
              >
                <Wrench size={12} /> Tools {settings?.enableAssistantTools ? 'On' : 'Off'}
              </button>
            </div>

            {isStreaming ? (
              <button className="btn btn-danger btn-sm" onClick={() => void stopStreaming()}>
                <Square size={12} /> Stop
              </button>
            ) : (
              <button className="btn btn-primary btn-sm" disabled={!input.trim()} onClick={() => void submit()}>
                <Send size={12} /> Send
              </button>
            )}
          </div>
        </div>
      </div>
    </main>
  );
};
