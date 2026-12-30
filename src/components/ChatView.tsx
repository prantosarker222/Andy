import React, { useEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import {
  AlertTriangle,
  ArrowDown,
  BookmarkPlus,
  Brain,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  ClipboardPaste,
  Copy,
  FileText,
  FolderOpen,
  GitCompare,
  GitFork,
  Loader2,
  Mic,
  MicOff,
  Paperclip,
  Pin,
  Play,
  RefreshCw,
  RotateCcw,
  Scissors,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  Volume2,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { AgentMode, AgentStep, ChatMessage, getThinkingControlSupport, ThinkingEffort, ToolActivity, WorkspaceEntry } from '../../shared/types';
import { useAnddyStore } from '../state/useAnddyStore';
import { blobToWavBase64 } from '../utils/audioWav';
import { needsConversationSetup } from '../utils/newChatValidation';
import {
  findLargerContextAlternative,
  formatContextBadge,
  formatModelShortName,
  normalizeEndpointKey,
} from '../utils/modelSelector';
import { extractEmbeddedBlocks, GenerativeWidgetCard } from './GenerativeWidgetCard';

const SLASH_COMMANDS = [
  { cmd: '/ask', desc: 'Switch to Read-Only Ask Mode (Q&A only, no file edits)' },
  { cmd: '/goal', desc: 'Switch to Continuous Goal Mode (never stops early)' },
  { cmd: '/plan', desc: 'Switch to Planning Mode (inspect & approve plan first)' },
  { cmd: '/agent', desc: 'Switch to Smart Agent Mode (asks when ambiguous)' },
  { cmd: '/learn', desc: 'Run Hermes Brain reflection on this chat' },
  { cmd: '/compact', desc: 'Summarize older messages to free context' },
  { cmd: '/schedule', desc: 'Open Scheduled Automations & Site Monitors' },
  { cmd: '/skills', desc: 'Open Skills & GitHub Importer' },
  { cmd: '/browser', desc: 'Open In-App Chromium Browser in sidebar' },
  { cmd: '/swarm', desc: 'Open Multi-Agent Swarm & Git Worktrees panel' },
];

const AGENT_MODES: Array<{ value: AgentMode; label: string; title: string }> = [
  { value: 'ask', label: 'Ask', title: 'Ask Mode (Read-only Q&A — never edits files)' },
  { value: 'plan', label: 'Plan', title: 'Planning Mode (inspect & approve plan first)' },
  { value: 'agent', label: 'Agent', title: 'Smart Agent Mode (clarifies ambiguous requests, executes explicit ones)' },
  { value: 'goal', label: 'Goal', title: 'Continuous Goal Mode (up to 80 steps, never stops early)' },
];

const THINKING_LEVELS: Array<{ value: ThinkingEffort; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Med' },
  { value: 'high', label: 'High' },
];

const STARTER_PROMPTS = [
  {
    title: 'Browse & research live sites',
    prompt: 'Search the web for the latest NVIDIA Nemotron updates and open the official page to summarize it.',
  },
  {
    title: 'Analyze & integrate GitHub repo',
    prompt: 'Inspect https://github.com/NousResearch/hermes-agent and tell me what it does and what we can use from it.',
  },
  {
    title: 'Monitor a website',
    prompt: 'Add a monitor for https://example.com every 5 minutes and check its status right now.',
  },
  {
    title: 'Build & install on Windows',
    prompt: 'Check what package managers (winget, choco, npm, python) are available and help me build or install something.',
  },
];

const ToolCard: React.FC<{ tool: ToolActivity }> = ({ tool }) => {
  const { settings, activeChat, pendingApproval, approveAction, setViewingArtifact, setViewingDiff, revertFileChange } =
    useAnddyStore();
  const collapseByDefault = settings?.collapseToolOutput ?? true;
  const autoExpandErrors = settings?.autoExpandErrors ?? false;
  const [expanded, setExpanded] = useState(
    !collapseByDefault || tool.status === 'awaiting_approval' || (autoExpandErrors && tool.status === 'error'),
  );
  const waitingThis =
    tool.status === 'awaiting_approval' && pendingApproval && pendingApproval.toolId === tool.id;

  const diffRecord = tool.diffId ? activeChat?.fileChanges?.find((c) => c.id === tool.diffId) : undefined;
  const artifactRecord = tool.artifactId ? activeChat?.artifacts?.find((a) => a.id === tool.artifactId) : undefined;

  useEffect(() => {
    if (tool.status === 'awaiting_approval' || (autoExpandErrors && tool.status === 'error')) {
      setExpanded(true);
    }
  }, [autoExpandErrors, tool.status]);

  const subtitle =
    typeof tool.args.command === 'string'
      ? tool.args.command
      : typeof tool.args.repoOrUrl === 'string'
        ? tool.args.repoOrUrl
        : typeof tool.args.url === 'string'
          ? tool.args.url
          : typeof tool.args.query === 'string'
            ? tool.args.query
            : typeof tool.args.packageName === 'string'
              ? `${tool.args.method || 'winget'}: ${tool.args.packageName}`
              : typeof tool.args.slug === 'string'
                ? tool.args.slug
                : typeof tool.args.path === 'string'
                  ? tool.args.path
                  : typeof tool.args.target === 'string'
                    ? tool.args.target
                    : typeof tool.args.content === 'string'
                      ? tool.args.content.slice(0, 60)
                      : typeof tool.args.title === 'string'
                        ? tool.args.title
                        : '';

  return (
    <div className="tool-card">
      <div className="tool-card-head" onClick={() => setExpanded((v) => !v)}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          {tool.status === 'running' && <Loader2 size={13} className="spin" color="var(--teal)" />}
          {tool.status === 'awaiting_approval' && <AlertTriangle size={13} color="var(--warning)" />}
          {tool.status === 'completed' && <CheckCircle2 size={13} color="var(--success)" />}
          {(tool.status === 'error' || tool.status === 'rejected') && <XCircle size={13} color="var(--danger)" />}
          <span style={{ fontWeight: 600 }}>{tool.name}</span>
          {subtitle && (
            <span
              style={{
                color: 'var(--text-muted)',
                fontFamily: 'var(--font-mono)',
                fontSize: 11.5,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {subtitle}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', gap: 4 }} onClick={(e) => e.stopPropagation()}>
          {diffRecord && (
            <>
              <button className="btn btn-sm" onClick={() => setViewingDiff(diffRecord)}>
                <GitCompare size={11} /> Diff
              </button>
              {!diffRecord.reverted && (
                <button className="btn btn-danger btn-sm" onClick={() => void revertFileChange(diffRecord.id)}>
                  <RotateCcw size={11} />
                </button>
              )}
            </>
          )}
          {artifactRecord && (
            <button className="btn btn-sm" onClick={() => setViewingArtifact(artifactRecord)}>
              <FileText size={11} /> Open
            </button>
          )}
        </div>
      </div>

      {waitingThis && (
        <div className="approval-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12.5 }}>
            <Terminal size={14} color="var(--warning)" /> Allow {settings?.assistantName?.trim() || 'Andy'} to run this action?
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>Folder: {pendingApproval.cwd}</div>
          <pre
            style={{
              margin: 0,
              padding: '7px 9px',
              borderRadius: 7,
              background: '#070a0f',
              fontFamily: 'var(--font-mono)',
              fontSize: 12,
              whiteSpace: 'pre-wrap',
            }}
          >
            {pendingApproval.summary}
          </pre>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              className="btn btn-primary btn-sm"
              onClick={() => void approveAction(pendingApproval.approvalId, 'approve')}
            >
              <Check size={12} /> Approve
            </button>
            <button
              className="btn btn-sm"
              onClick={() => void approveAction(pendingApproval.approvalId, 'always')}
            >
              Always Allow Chat
            </button>
            <button
              className="btn btn-danger btn-sm"
              onClick={() => void approveAction(pendingApproval.approvalId, 'reject')}
            >
              Reject
            </button>
          </div>
        </div>
      )}

      {tool.mediaKind === 'image' && tool.mediaDataUrl && (
        <div style={{ padding: '8px 11px', borderTop: '1px solid var(--border-subtle)' }}>
          <img
            src={tool.mediaDataUrl}
            alt={tool.mediaPath || 'Generated image'}
            style={{ maxWidth: '100%', maxHeight: 320, borderRadius: 8, display: 'block' }}
          />
          {tool.mediaPath && (
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>{tool.mediaPath}</div>
          )}
        </div>
      )}

      {tool.mediaKind === 'video' && tool.mediaPath && (
        <div style={{ padding: '8px 11px', borderTop: '1px solid var(--border-subtle)' }}>
          <video
            src={`file:///${tool.mediaPath.replace(/\\/g, '/').replace(/^\/+/, '')}`}
            controls
            style={{ maxWidth: '100%', maxHeight: 300, borderRadius: 8, display: 'block' }}
          />
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>{tool.mediaPath}</div>
        </div>
      )}

      {expanded && (
        <div className="tool-card-body">
          <div style={{ color: 'var(--text-muted)', marginBottom: 4 }}>Args: {JSON.stringify(tool.args)}</div>
          {tool.result && <div>{tool.result}</div>}
        </div>
      )}
    </div>
  );
};

const StepsBar: React.FC<{ steps: AgentStep[] }> = ({ steps }) => {
  const [collapsed, setCollapsed] = useState(false);
  if (!steps || steps.length === 0) return null;
  const doneCount = steps.filter((s) => s.status === 'done').length;

  return (
    <div className="steps-bar">
      <div
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer' }}
        onClick={() => setCollapsed((v) => !v)}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12 }}>
          {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          <span>Agent Plan</span>
        </div>
        <span className="badge">
          {doneCount}/{steps.length}
        </span>
      </div>
      {!collapsed && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 }}>
          {steps.map((s, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12 }}>
              {s.status === 'done' && <CheckCircle2 size={13} color="var(--success)" />}
              {s.status === 'in_progress' && <Loader2 size={13} className="spin" color="var(--teal)" />}
              {s.status === 'failed' && <XCircle size={13} color="var(--danger)" />}
              {s.status === 'pending' && <Circle size={13} color="var(--text-muted)" />}
              <span style={{ color: s.status === 'done' ? 'var(--text-secondary)' : 'var(--text-primary)' }}>
                {s.title}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

const ToolActivityGroup: React.FC<{ tools: ToolActivity[] }> = ({ tools }) => {
  const { pendingApproval } = useAnddyStore();
  const hasApproval = tools.some((t) => t.status === 'awaiting_approval' && pendingApproval?.toolId === t.id);
  const [open, setOpen] = useState(hasApproval);
  const runningCount = tools.filter((t) => t.status === 'running').length;
  const errorCount = tools.filter((t) => t.status === 'error' || t.status === 'rejected').length;
  const doneCount = tools.filter((t) => t.status === 'completed').length;

  useEffect(() => {
    if (hasApproval) setOpen(true);
  }, [hasApproval]);

  if (tools.length === 1) {
    return <ToolCard tool={tools[0]} />;
  }

  const latestTool = tools[tools.length - 1];
  const runningTool = [...tools].reverse().find((t) => t.status === 'running');
  const displayTool = runningTool || latestTool;
  const latestArgPreview =
    typeof displayTool?.args?.command === 'string'
      ? displayTool.args.command.slice(0, 64)
      : typeof displayTool?.args?.path === 'string'
        ? displayTool.args.path
        : typeof displayTool?.args?.query === 'string'
          ? displayTool.args.query.slice(0, 48)
          : '';
  const latestLabel = displayTool ? `${displayTool.name}${latestArgPreview ? ` · ${latestArgPreview}` : ''}` : '';
  return (
    <div className="tool-group-wrap">
      <div className="tool-group-head" onClick={() => setOpen((v) => !v)}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          {runningCount > 0 ? (
            <Loader2 size={13} className="spin" color="var(--teal)" />
          ) : errorCount > 0 ? (
            <AlertTriangle size={13} color="var(--warning)" />
          ) : (
            <CheckCircle2 size={13} color="var(--success)" />
          )}
          <span style={{ fontWeight: 600, flexShrink: 0 }}>
            {runningCount > 0 ? `Running (${doneCount}/${tools.length})` : `${tools.length} tool step(s)`}
          </span>
          {latestLabel && (
            <span style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {latestLabel}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', gap: 5, fontSize: 10.5 }}>
          {errorCount > 0 && <span style={{ color: 'var(--danger)' }}>{errorCount} failed</span>}
          <span style={{ color: 'var(--text-muted)' }}>{open ? 'Hide' : 'Show'}</span>
        </div>
      </div>
      {open && (
        <div className="tool-group-items">
          {tools.map((t) => (
            <ToolCard key={t.id} tool={t} />
          ))}
        </div>
      )}
    </div>
  );
};

const AssistantBubble: React.FC<{
  message: ChatMessage;
  isLastAssistant: boolean;
}> = ({ message, isLastAssistant }) => {
  const {
    settings,
    regenerateLast,
    resumeActiveChat,
    sendMessage,
    isStreaming,
    saveNote,
    setShowDrawer,
    setDrawerTab,
    setViewingArtifact,
    approvePlan,
    forkChat,
  } = useAnddyStore();
  const activeProfileForThink = settings?.profiles.find((p) => p.id === settings.activeProfileId);
  const thinkSupport = getThinkingControlSupport(activeProfileForThink);
  const effort = settings?.thinkingEffort ?? 'high';
  const liveThinkingLabel =
    thinkSupport.mode === 'levels' && effort !== 'off'
      ? `Thinking (${effort === 'low' ? 'Low' : effort === 'medium' ? 'Med' : 'High'}, ${message.thinking?.length ?? 0} chars)...`
      : `Thinking (${message.thinking?.length ?? 0} chars)...`;
  const [showThinking, setShowThinking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const bubbleAudioRef = useRef<HTMLAudioElement | null>(null);

  const html = useMemo(() => {
    if (!message.content) return '';
    return DOMPurify.sanitize(marked.parse(message.content, { async: false }) as string);
  }, [message.content]);

  const embeddedBlocks = useMemo(() => extractEmbeddedBlocks(message.content || ''), [message.content]);

  const copyText = async () => {
    await window.anddy.clipboard.writeText(message.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const toggleSpeak = () => {
    if (speaking) {
      bubbleAudioRef.current?.pause();
      bubbleAudioRef.current = null;
      window.speechSynthesis?.cancel();
      setSpeaking(false);
      return;
    }
    bubbleAudioRef.current?.pause();
    bubbleAudioRef.current = null;
    window.speechSynthesis?.cancel();
    setSpeaking(true);
    void (async () => {
      try {
        const res = await window.anddy.voice.synthesize(message.content, {
          provider: settings?.ttsProvider ?? 'auto',
          voice: settings?.ttsVoice,
          language: settings?.replyLanguage ?? 'auto',
        });
        if (res.ok && res.audioBase64) {
          const audio = new Audio(`data:${res.mimeType || 'audio/mpeg'};base64,${res.audioBase64}`);
          bubbleAudioRef.current = audio;
          audio.onended = () => {
            bubbleAudioRef.current = null;
            setSpeaking(false);
          };
          audio.onerror = () => {
            bubbleAudioRef.current = null;
            setSpeaking(false);
          };
          await audio.play();
          return;
        }
      } catch {
        // Fall back to browser speechSynthesis
      }
      if (!('speechSynthesis' in window)) {
        setSpeaking(false);
        return;
      }
      const utter = new SpeechSynthesisUtterance(message.content.slice(0, 1400));
      const hasBangla = /[\u0980-\u09FF]/.test(message.content);
      utter.lang = hasBangla ? 'bn-BD' : 'en-US';
      utter.onend = () => setSpeaking(false);
      utter.onerror = () => setSpeaking(false);
      window.speechSynthesis.speak(utter);
    })();
  };

  const saveAsNote = async () => {
    const firstLine = message.content.split(/\r?\n/).find((l) => l.trim()) || 'Note';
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
            <span>
              {isLastAssistant && isStreaming && !message.content
                ? liveThinkingLabel
                : `Thinking (${message.thinking.length} chars)`}
            </span>
            {isLastAssistant && isStreaming && !message.content && (
              <Loader2 size={12} className="spin" color="var(--violet)" />
            )}
            {showThinking ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </div>
          {showThinking && (
            <div style={{ marginTop: 6, whiteSpace: 'pre-wrap', fontSize: 12 }}>{message.thinking}</div>
          )}
        </div>
      )}

      {message.activeSkills && message.activeSkills.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 5,
            flexWrap: 'wrap',
            marginBottom: 6,
          }}
        >
          {message.activeSkills.map((sk) => {
            const isPinned = sk.source === 'pinned';
            const isAuto = sk.source === 'auto';
            const labelSuffix = isPinned ? ' (Pinned)' : isAuto ? ' (Auto)' : '';
            const titleText = isPinned
              ? `Pinned skill: ${sk.slug} — click to open Skills`
              : isAuto
                ? `Auto-activated Skill-First guide: ${sk.slug} — click to open Skills`
                : `Skill read during this turn: ${sk.slug} — click to open Skills`;
            return (
              <button
                key={`${sk.source}-${sk.slug}`}
                type="button"
                onClick={() => {
                  setDrawerTab('skills');
                  setShowDrawer(true);
                }}
                title={titleText}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '2px 8px',
                  borderRadius: 999,
                  fontSize: 10.5,
                  fontWeight: 500,
                  cursor: 'pointer',
                  border: `1px solid ${isPinned ? 'rgba(139,92,246,0.45)' : 'rgba(45,212,191,0.4)'}`,
                  background: isPinned ? 'rgba(139,92,246,0.12)' : isAuto ? 'rgba(45,212,191,0.12)' : 'rgba(34,197,94,0.1)',
                  color: isPinned ? 'var(--violet)' : 'var(--teal)',
                }}
              >
                {isPinned ? <Pin size={10} /> : <Sparkles size={10} />}
                <span>
                  Skill Active: <strong>{sk.name}</strong>
                  {labelSuffix}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {message.toolActivities && message.toolActivities.length > 0 && (
        <ToolActivityGroup tools={message.toolActivities} />
      )}

      {message.content && (
        <div className="markdown-body" dangerouslySetInnerHTML={{ __html: html }} />
      )}

      {embeddedBlocks.map((block, idx) => (
        <GenerativeWidgetCard
          key={`${message.id}-embed-${idx}`}
          block={block}
          index={idx}
          onOpenArtifact={() =>
            setViewingArtifact({
              id: `${message.id}-embed-${idx}`,
              title: block.kind === 'widget' ? `Interactive Widget #${idx + 1}` : `Diagram #${idx + 1}`,
              kind: block.kind === 'widget' ? 'html' : 'markdown',
              content: block.kind === 'widget' ? block.code : `\`\`\`mermaid\n${block.code}\n\`\`\``,
              createdAt: Date.now(),
            })
          }
        />
      ))}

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
          <button
            className="icon-btn"
            title="Fork / branch a new chat from this message"
            onClick={() => void forkChat(message.id)}
          >
            <GitFork size={13} />
          </button>
          {isLastAssistant && !isStreaming && (
            <button className="icon-btn" title="Regenerate response" onClick={() => void regenerateLast()}>
              <RefreshCw size={13} />
            </button>
          )}
        </div>
      )}

      {message.awaitingClarification && message.clarificationQuestion && !isStreaming && isLastAssistant && (
        <div className="clarify-card">
          <div style={{ fontWeight: 600, fontSize: 12.5, color: 'var(--teal)' }}>
            {message.clarificationQuestion}
          </div>
          {message.clarificationOptions && message.clarificationOptions.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {message.clarificationOptions.map((opt) => (
                <button
                  key={opt}
                  className="btn btn-sm"
                  onClick={() => void sendMessage(opt)}
                >
                  {opt}
                </button>
              ))}
            </div>
          )}
          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            Choose an option above or type your own answer below.
          </div>
        </div>
      )}

      {message.interrupted && !isStreaming && isLastAssistant && (
        <div className="plan-bar" style={{ borderColor: 'rgba(245, 158, 11, 0.45)' }}>
          <div>
            <div style={{ fontWeight: 600, fontSize: 12.5, color: '#fcd34d' }}>Stopped before finishing</div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
              {message.lastError || 'Click Continue to resume right where it stopped without restarting.'}
            </div>
          </div>
          <button className="btn btn-primary btn-sm" onClick={() => void resumeActiveChat()}>
            <Play size={12} /> Continue
          </button>
        </div>
      )}

      {message.awaitingPlanApproval && !isStreaming && (
        <div className="plan-bar">
          <div>
            <div style={{ fontWeight: 600, fontSize: 12.5 }}>Plan Ready for Approval</div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
              Review the plan artifact above, then click Approve to execute continuously.
            </div>
          </div>
          <button className="btn btn-primary btn-sm" onClick={() => void approvePlan()}>
            <Play size={12} /> Approve & Execute Plan
          </button>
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
    activeModelChain,
    sendMessage,
    templates,
    saveTemplate,
    deleteTemplate,
    queuedMessages,
    enqueueMessage,
    removeQueuedMessage,
    clearQueue,
    stopStreaming,
    undoTurn,
    attachments,
    addAttachment,
    pickAttachment,
    captureScreen,
    captureSnipScreen,
    removeAttachment,
    toggleAssistantTools,
    toggleAutoApprove,
    setThinkingEffort,
    setAgentMode,
    reflectOnActiveChat,
    compactActiveChat,
    continueInNewChat,
    setDrawerTab,
    setShowDrawer,
    unpinSkillFromChat,
    browserUrl,
    openInBrowser,
    setShowSettings,
    pickWorkingDirectory,
    saveSettings,
    openNewChatSetup,
    usePoolModel,
  } = useAnddyStore();

  const [input, setInput] = useState('');
  const [ctxHandoffDismissedFor, setCtxHandoffDismissedFor] = useState<string>('');
  const [todaySpendUsd, setTodaySpendUsd] = useState(0);
  const [budgetBannerDismissed, setBudgetBannerDismissed] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [droppingFileName, setDroppingFileName] = useState<string | null>(null);
  const [mentionDismissed, setMentionDismissed] = useState(false);
  const [mentionEntries, setMentionEntries] = useState<WorkspaceEntry[]>([]);
  const mentionCacheAtRef = useRef(0);
  const [showTemplates, setShowTemplates] = useState(false);
  const [newTplTitle, setNewTplTitle] = useState('');
  const [copiedUserMsgId, setCopiedUserMsgId] = useState<string | null>(null);
  const [userScrolledUp, setUserScrolledUp] = useState(false);
  const userScrolledUpRef = useRef(false);
  const [voiceState, setVoiceState] = useState<'idle' | 'recording' | 'transcribing'>('idle');
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const [voiceLevel, setVoiceLevel] = useState(0);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceNeedsOfflineInstall, setVoiceNeedsOfflineInstall] = useState(false);
  const [installingOfflineVoice, setInstallingOfflineVoice] = useState(false);
  const [offlineInstallPct, setOfflineInstallPct] = useState(0);
  const [offlineInstallStatus, setOfflineInstallStatus] = useState('');
  const [voiceLang, setVoiceLang] = useState<'bn' | 'en' | 'auto'>(settings?.voiceLanguage ?? 'bn');
  const [handsFree, setHandsFree] = useState(false);
  const [speakingReply, setSpeakingReply] = useState(false);
  const handsFreeRef = useRef(false);
  const voiceLangRef = useRef<'bn' | 'en' | 'auto'>(settings?.voiceLanguage ?? 'bn');

  useEffect(() => {
    if (settings?.voiceLanguage) {
      setVoiceLang(settings.voiceLanguage);
      voiceLangRef.current = settings.voiceLanguage;
    }
  }, [settings?.voiceLanguage]);

  useEffect(() => {
    voiceLangRef.current = voiceLang;
  }, [voiceLang]);

  useEffect(() => {
    if (!installingOfflineVoice) return;
    const unsub = window.anddy.app.onUpdateProgress((p) => {
      setOfflineInstallPct(Math.max(0, Math.min(100, Math.round(p.percent))));
      setOfflineInstallStatus(p.status);
    });
    return () => unsub();
  }, [installingOfflineVoice]);

  useEffect(() => {
    if (typeof settings?.handsFreeVoice === 'boolean') {
      setHandsFree(settings.handsFreeVoice);
    }
  }, [settings?.handsFreeVoice]);
  const prevStreamingRef = useRef(false);
  const lastSpokenMsgIdRef = useRef<string | null>(null);
  const activeTtsAudioRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const vadTimerRef = useRef<number | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const voiceChunksRef = useRef<BlobPart[]>([]);
  const voiceTimerRef = useRef<number | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    handsFreeRef.current = handsFree;
    if (!handsFree) {
      activeTtsAudioRef.current?.pause();
      activeTtsAudioRef.current = null;
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      setSpeakingReply(false);
    }
  }, [handsFree]);

  // Auto-read assistant reply when Hands-Free mode is active (Neural TTS with browser fallback)
  const prevChatIdRef = useRef<string | null>(null);
  useEffect(() => {
    const sameChat = prevChatIdRef.current === (activeChat?.id ?? null);
    const justFinished = sameChat && prevStreamingRef.current && !isStreaming;
    prevChatIdRef.current = activeChat?.id ?? null;
    prevStreamingRef.current = isStreaming;
    if (!justFinished || !handsFreeRef.current) return;

    const lastAssistant = [...(activeChat?.messages ?? [])]
      .reverse()
      .find((m) => m.role === 'assistant' && m.content.trim());
    if (!lastAssistant || lastSpokenMsgIdRef.current === lastAssistant.id) return;
    lastSpokenMsgIdRef.current = lastAssistant.id;

    const cleanSpeech = lastAssistant.content.replace(/```[\s\S]*?```/g, 'Code block omitted.').replace(/[#*_`>]/g, ' ').slice(0, 1200);
    activeTtsAudioRef.current?.pause();
    activeTtsAudioRef.current = null;
    window.speechSynthesis?.cancel();

    void (async () => {
      try {
        const res = await window.anddy.voice.synthesize(cleanSpeech, {
          provider: settings?.ttsProvider ?? 'auto',
          voice: settings?.ttsVoice,
          language: settings?.replyLanguage ?? 'auto',
        });
        if (res.ok && res.audioBase64) {
          const audio = new Audio(`data:${res.mimeType || 'audio/mpeg'};base64,${res.audioBase64}`);
          activeTtsAudioRef.current = audio;
          setSpeakingReply(true);
          audio.onended = () => {
            activeTtsAudioRef.current = null;
            setSpeakingReply(false);
            if (handsFreeRef.current) void toggleVoiceRef.current();
          };
          audio.onerror = () => {
            activeTtsAudioRef.current = null;
            setSpeakingReply(false);
          };
          await audio.play();
          return;
        }
      } catch {
        // Fall back to browser speechSynthesis
      }
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      const utter = new SpeechSynthesisUtterance(cleanSpeech);
      const hasBangla = /[\u0980-\u09FF]/.test(cleanSpeech);
      utter.lang = hasBangla ? 'bn-BD' : 'en-US';
      const voices = window.speechSynthesis.getVoices();
      const matched = voices.find((v) => v.lang.toLowerCase().startsWith(hasBangla ? 'bn' : 'en'));
      if (matched) utter.voice = matched;
      utter.onstart = () => setSpeakingReply(true);
      utter.onend = () => {
        setSpeakingReply(false);
        if (handsFreeRef.current) void toggleVoiceRef.current();
      };
      utter.onerror = () => setSpeakingReply(false);
      window.speechSynthesis.speak(utter);
    })();
  }, [isStreaming, activeChat?.messages, settings?.replyLanguage, settings?.ttsVoice]);

  const estimatedContextTokens = useMemo(() => {
    const msgs = activeChat?.messages ?? [];
    const toolIndices: number[] = [];
    for (let i = 0; i < msgs.length; i++) {
      if (msgs[i].role === 'assistant' && (msgs[i].toolActivities?.length ?? 0) > 0) {
        toolIndices.push(i);
      }
    }
    const keepFullFrom = toolIndices.length > 2 ? toolIndices[toolIndices.length - 2] : 0;
    let chars = 0;
    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i];
      chars += m.content?.length || 0;
      for (const a of m.attachments ?? []) chars += a.content?.length || 0;
      const isRecent = i >= keepFullFrom;
      for (const t of m.toolActivities ?? []) {
        const rawLen = t.result?.length || 0;
        const llmLen = isRecent ? Math.min(rawLen, t.name === 'run_command' ? 6000 : 14000) : Math.min(rawLen, 220);
        chars += llmLen + 80;
      }
    }
    return Math.round(chars / 4);
  }, [activeChat?.messages]);
  const activeProfileForCtx = settings?.profiles.find((p) => p.id === settings.activeProfileId);
  const pooledMatch = settings?.modelPool?.find(
    (e) => activeProfileForCtx && e.id.toLowerCase() === activeProfileForCtx.model.toLowerCase(),
  );
  const maxContextTokens = pooledMatch?.contextWindow || 128000;
  const maxContextLabel =
    maxContextTokens >= 1_000_000 ? `${Math.round(maxContextTokens / 1_000_000)}M` : `${Math.round(maxContextTokens / 1000)}k`;
  const contextPercent = Math.min(100, Math.round((estimatedContextTokens / maxContextTokens) * 100));

  const toggleVoiceRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    return () => {
      if (voiceTimerRef.current) window.clearInterval(voiceTimerRef.current);
      if (vadTimerRef.current) window.clearInterval(vadTimerRef.current);
      void audioCtxRef.current?.close().catch(() => {});
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  useEffect(() => {
    const unsub = window.anddy.app.onVoiceToggle(() => {
      void toggleVoiceRef.current();
    });
    const onOpenVoice = () => void toggleVoiceRef.current();
    window.addEventListener('andy-open-voice', onOpenVoice);
    return () => {
      unsub();
      window.removeEventListener('andy-open-voice', onOpenVoice);
    };
  }, []);

  const insertTextAtCursor = (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    const el = inputRef.current;
    if (!el) {
      setInput((prev) => (prev ? `${prev} ${clean}` : clean));
      return;
    }
    const start = el.selectionStart ?? input.length;
    const end = el.selectionEnd ?? input.length;
    const prefix = input.slice(0, start);
    const suffix = input.slice(end);
    const spacer = prefix && !/\s$/.test(prefix) ? ' ' : '';
    const next = `${prefix}${spacer}${clean}${suffix}`;
    setInput(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = prefix.length + spacer.length + clean.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const cycleVoiceLanguage = () => {
    const order: Array<'bn' | 'en' | 'auto'> = ['bn', 'en', 'auto'];
    const next = order[(order.indexOf(voiceLang) + 1) % order.length];
    setVoiceLang(next);
    voiceLangRef.current = next;
    if (settings) {
      void saveSettings({ ...settings, voiceLanguage: next });
    }
  };

  const installBanglaOfflineVoice = async () => {
    if (installingOfflineVoice) return;
    setInstallingOfflineVoice(true);
    setOfflineInstallPct(0);
    setOfflineInstallStatus('Downloading Offline Bangla Voice (~190 MB)...');
    try {
      const modelQuality = settings?.offlineWhisperModel ?? 'small-q5';
      await window.anddy.voice.installOffline(modelQuality);
      setVoiceNeedsOfflineInstall(false);
      setVoiceError(null);
      setOfflineInstallStatus('');
    } catch (err) {
      setVoiceError(
        `Offline Voice install failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setInstallingOfflineVoice(false);
    }
  };

  const toggleVoiceTyping = async () => {
    setVoiceError(null);
    setVoiceNeedsOfflineInstall(false);
    if (voiceState === 'transcribing') return;

    if (voiceState === 'recording') {
      if (voiceTimerRef.current) {
        window.clearInterval(voiceTimerRef.current);
        voiceTimerRef.current = null;
      }
      mediaRecorderRef.current?.stop();
      return;
    }

    try {
      const audioConstraints: MediaTrackConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        ...(settings?.voiceMicDeviceId ? { deviceId: { ideal: settings.voiceMicDeviceId } } : {}),
      };
      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      mediaStreamRef.current = stream;
      voiceChunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) voiceChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        if (vadTimerRef.current) {
          window.clearInterval(vadTimerRef.current);
          vadTimerRef.current = null;
        }
        void audioCtxRef.current?.close().catch(() => {});
        audioCtxRef.current = null;
        setVoiceLevel(0);
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        setVoiceState('transcribing');
        try {
          const blob = new Blob(voiceChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
          const { base64, mimeType, peakLevel } = await blobToWavBase64(blob);
          if (peakLevel !== undefined && peakLevel < 0.002) {
            setVoiceError(
              'মাইকে কোনো শব্দ পাওয়া যায়নি — Settings → Voice & Audio থেকে সঠিক মাইক্রোফোন সিলেক্ট করে আবার বলুন।',
            );
            return;
          }
          const res = await window.anddy.llm.transcribeAudio({
            audioBase64: base64,
            mimeType,
            language: voiceLangRef.current,
          });
          if (res.ok && res.text) {
            if (handsFreeRef.current) {
              await sendMessage(res.text);
            } else {
              insertTextAtCursor(res.text);
            }
          } else {
            setVoiceNeedsOfflineInstall(Boolean(res.needsOfflineInstall));
            setVoiceError(res.error || 'Voice transcription failed.');
          }
        } catch (err) {
          setVoiceError(err instanceof Error ? err.message : String(err));
        } finally {
          setVoiceState('idle');
          setVoiceSeconds(0);
        }
      };

      recorder.start(250);
      setVoiceSeconds(0);
      setVoiceLevel(0);
      setVoiceState('recording');
      voiceTimerRef.current = window.setInterval(() => {
        setVoiceSeconds((s) => s + 1);
      }, 1000);

      if (typeof AudioContext !== 'undefined') {
        try {
          const ctx = new AudioContext();
          audioCtxRef.current = ctx;
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          src.connect(analyser);
          const buf = new Float32Array(analyser.fftSize);
          let heardSpeech = false;
          let silentSince = 0;
          vadTimerRef.current = window.setInterval(() => {
            if (recorder.state !== 'recording') return;
            analyser.getFloatTimeDomainData(buf);
            let sum = 0;
            for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
            const rms = Math.sqrt(sum / buf.length);
            const scaled = Math.min(100, Math.round(rms * 420));
            setVoiceLevel(scaled);
            const autoStopEnabled = handsFreeRef.current || (settings?.voiceAutoStopOnSilence ?? true);
            if (!autoStopEnabled) return;
            const threshold = handsFreeRef.current ? 0.018 : 0.014;
            const silenceMs = handsFreeRef.current ? 1600 : 2200;
            if (rms > threshold) {
              heardSpeech = true;
              silentSince = 0;
            } else if (heardSpeech) {
              if (!silentSince) silentSince = Date.now();
              else if (Date.now() - silentSince > silenceMs) {
                if (voiceTimerRef.current) {
                  window.clearInterval(voiceTimerRef.current);
                  voiceTimerRef.current = null;
                }
                recorder.stop();
              }
            }
          }, 120);
        } catch {
          // Ignore if AudioContext meter/VAD fails; user can still click Stop manually
        }
      }
    } catch (err) {
      setVoiceError(
        err instanceof Error
          ? `Microphone error: ${err.message}`
          : 'Could not access microphone.',
      );
      setVoiceLevel(0);
      setVoiceState('idle');
    }
  };
  toggleVoiceRef.current = toggleVoiceTyping;

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(240, Math.max(44, el.scrollHeight))}px`;
  }, [input]);

  useEffect(() => {
    userScrolledUpRef.current = false;
    setUserScrolledUp(false);
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [activeChat?.id]);

  useEffect(() => {
    if (!userScrolledUpRef.current && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [activeChat?.messages]);

  const handleChatScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 72;
    userScrolledUpRef.current = !nearBottom;
    if (userScrolledUp !== !nearBottom) {
      setUserScrolledUp(!nearBottom);
    }
  };

  const scrollToBottom = () => {
    userScrolledUpRef.current = false;
    setUserScrolledUp(false);
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  };

  const activeProfile = settings?.profiles.find((p) => p.id === settings.activeProfileId);
  const missingKey =
    activeProfile &&
    !activeProfile.apiKey.trim() &&
    !activeProfile.baseUrl.includes('localhost') &&
    !activeProfile.baseUrl.includes('127.0.0.1');

  const setupRequired = needsConversationSetup({
    activeChat,
    workingDirectory: settings?.workingDirectory,
  });
  const prevSetupChatIdRef = useRef<string | null>(null);

  useEffect(() => {
    const prevId = prevSetupChatIdRef.current;
    prevSetupChatIdRef.current = activeChat?.id ?? null;
    if (prevId !== activeChat?.id && activeChat?.setupCompleted) {
      setInput('');
    }
  }, [activeChat?.id, activeChat?.setupCompleted]);

  const applySlashCommand = async (cmd: string) => {
    setInput('');
    if (cmd === '/ask') await setAgentMode('ask');
    else if (cmd === '/goal') await setAgentMode('goal');
    else if (cmd === '/plan') await setAgentMode('plan');
    else if (cmd === '/agent') await setAgentMode('agent');
    else if (cmd === '/learn') {
      setDrawerTab('brain');
      setShowDrawer(true);
      await reflectOnActiveChat();
    } else if (cmd === '/compact') {
      await compactActiveChat();
    } else if (cmd === '/schedule') {
      setDrawerTab('monitor');
      setShowDrawer(true);
    } else if (cmd === '/skills') {
      setDrawerTab('skills');
      setShowDrawer(true);
    } else if (cmd === '/browser') {
      setDrawerTab('preview');
      setShowDrawer(true);
    } else if (cmd === '/swarm') {
      setDrawerTab('git');
      setShowDrawer(true);
    }
  };

  const submit = async () => {
    const trimmed = input.trim();
    if (!trimmed && attachments.length === 0) return;
    if (SLASH_COMMANDS.some((s) => s.cmd === trimmed)) {
      await applySlashCommand(trimmed);
      return;
    }
    if (missingKey) {
      setShowSettings(true);
      return;
    }
    const promptToSend = trimmed || 'Analyze the attached image(s) and summarize everything you see.';
    if (setupRequired) {
      openNewChatSetup({ prompt: promptToSend, attachments });
      return;
    }
    setInput('');
    if (isStreaming) {
      enqueueMessage(promptToSend);
      return;
    }
    scrollToBottom();
    await sendMessage(promptToSend);
  };

  const activeQueue = queuedMessages.filter((q) => q.chatId === activeChat?.id);

  const handleUndo = async (userMessageId?: string) => {
    const res = await undoTurn(userMessageId);
    if (!res) return;
    setInput(res.restoredPrompt);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  };

  const hasUserMessages = (activeChat?.messages ?? []).some((m) => m.role === 'user');
  const attachImageBlob = (file: File, fallbackName: string) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        addAttachment({
          name: file.name || fallbackName,
          content: '[Image attached]',
          kind: 'image',
          mimeType: file.type || 'image/png',
          dataUrl: reader.result,
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const showSlashPopup = input.startsWith('/') && !input.includes(' ');
  const matchingSlash = showSlashPopup
    ? SLASH_COMMANDS.filter((s) => s.cmd.startsWith(input.trim().toLowerCase()))
    : [];

  const mentionMatch = !showSlashPopup && !mentionDismissed ? input.match(/(?:^|\s)@([^\s@]*)$/) : null;
  const mentionQuery = mentionMatch ? mentionMatch[1].toLowerCase() : null;

  useEffect(() => {
    if (mentionQuery === null) return;
    const now = Date.now();
    if (mentionEntries.length > 0 && now - mentionCacheAtRef.current < 10000) return;
    let cancelled = false;
    void (async () => {
      try {
        const top = await window.anddy.workspace.listDir();
        const combined: WorkspaceEntry[] = [...top];
        const subDirs = top
          .filter((e) => e.type === 'directory' && /^(src|electron|shared|tests|components|app|lib|pages)$/i.test(e.name))
          .slice(0, 6);
        for (const d of subDirs) {
          const children = await window.anddy.workspace.listDir(d.fullPath).catch(() => []);
          combined.push(...children.slice(0, 40));
        }
        if (!cancelled) {
          mentionCacheAtRef.current = Date.now();
          setMentionEntries(combined);
        }
      } catch {
        // Ignore if workspace cannot be listed
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mentionQuery, mentionEntries.length]);

  useEffect(() => {
    if (mentionDismissed && !/(?:^|\s)@([^\s@]*)$/.test(input)) {
      setMentionDismissed(false);
    }
  }, [input, mentionDismissed]);

  const mentionItems = useMemo(() => {
    if (mentionQuery === null) return [];
    const builtins: Array<{ id: string; label: string; desc: string; kind: 'git' | 'browser' }> = [
      { id: 'builtin-git', label: '@git', desc: 'Attach current Git branch & changed files status', kind: 'git' },
      { id: 'builtin-browser', label: '@browser', desc: browserUrl ? `Attach open page (${browserUrl.slice(0, 42)})` : 'Attach current In-App Browser page', kind: 'browser' },
    ];
    const matchedBuiltins = builtins.filter(
      (b) => !mentionQuery || b.label.slice(1).includes(mentionQuery) || b.desc.toLowerCase().includes(mentionQuery),
    );
    const matchedFiles = mentionEntries
      .filter((e) => {
        if (!mentionQuery) return true;
        return e.relativePath.toLowerCase().includes(mentionQuery) || e.name.toLowerCase().includes(mentionQuery);
      })
      .slice(0, Math.max(0, 10 - matchedBuiltins.length))
      .map((e) => ({
        id: e.fullPath,
        label: `@${e.relativePath.replace(/\\/g, '/')}${e.type === 'directory' ? '/' : ''}`,
        desc: e.type === 'directory' ? 'Attach folder listing' : 'Attach file contents',
        kind: e.type === 'directory' ? ('dir' as const) : ('file' as const),
        entry: e,
      }));
    return [...matchedBuiltins, ...matchedFiles];
  }, [browserUrl, mentionEntries, mentionQuery]);

  const applyMention = async (item: (typeof mentionItems)[number]) => {
    const replaceToken = `${item.label} `;
    setInput((prev) => prev.replace(/(?:^|(\s))@([^\s@]*)$/, (_m, ws) => `${ws || ''}${replaceToken}`));
    setMentionDismissed(true);
    try {
      if (item.kind === 'git') {
        const st = await window.anddy.git.getStatus();
        const fileList = st.files.slice(0, 40).map((f) => `- [${f.status}] ${f.path}`).join('\n') || '(clean working tree)';
        addAttachment({
          name: 'git-status.txt',
          content: `Branch: ${st.branch || 'unknown'}\nRepo: ${st.repoSlug || st.workingDirectory}\n\nChanged files:\n${fileList}`,
          kind: 'text',
        });
      } else if (item.kind === 'browser') {
        if (!browserUrl || browserUrl === 'about:blank') {
          addAttachment({
            name: 'browser-context.txt',
            content: 'No active page is currently open in the In-App Browser.',
            kind: 'text',
          });
        } else {
          const clipped = await window.anddy.clipper.clipUrl(browserUrl, false).catch(() => null);
          addAttachment({
            name: `browser-${browserUrl.replace(/^https?:\/\//i, '').replace(/[^a-z0-9]+/gi, '-').slice(0, 24)}.txt`,
            content:
              clipped && clipped.ok
                ? `URL: ${clipped.url}\nTitle: ${clipped.title}\n\n${clipped.content.slice(0, 12000)}`
                : `Open In-App Browser URL: ${browserUrl}`,
            kind: 'text',
          });
        }
      } else if ('entry' in item && item.entry) {
        if (item.kind === 'dir') {
          const entries = await window.anddy.workspace.listDir(item.entry.fullPath);
          const summary = entries.slice(0, 80).map((e) => `${e.type === 'directory' ? '[DIR]' : '[FILE]'} ${e.name}`).join('\n');
          addAttachment({
            name: `${item.entry.name}/`,
            content: `Directory listing for ${item.entry.relativePath}:\n${summary || '(empty folder)'}`,
            kind: 'text',
          });
        } else {
          const att = await window.anddy.dialog.readFileAttachment(item.entry.fullPath);
          if (att) {
            addAttachment(att);
          } else {
            const rf = await window.anddy.workspace.readFile(item.entry.relativePath);
            if (!rf.isBinary) {
              addAttachment({
                name: item.entry.name,
                content: rf.content.slice(0, 24000),
                kind: 'text',
              });
            }
          }
        }
      }
    } catch {
      // Ignore attachment errors cleanly
    }
    requestAnimationFrame(() => inputRef.current?.focus());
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
  const assistantName = settings?.assistantName?.trim() || 'Andy';
  const chatWidthMode = settings?.chatWidthMode ?? 'full';
  const thinkingSupport = getThinkingControlSupport(activeProfile);
  const activeEffort = settings?.thinkingEffort ?? 'high';

  useEffect(() => {
    const limit = settings?.dailyBudgetUsd ?? 0;
    if (limit <= 0) {
      setTodaySpendUsd(0);
      return;
    }
    if (isStreaming) return;
    let cancelled = false;
    void window.anddy.telemetry
      .getSummary()
      .then((rows) => {
        if (cancelled) return;
        const sum = rows.reduce((acc, r) => acc + (r.todayCostUsd ?? 0), 0);
        setTodaySpendUsd(sum);
        if (sum < limit) setBudgetBannerDismissed(false);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isStreaming, settings?.dailyBudgetUsd]);

  return (
    <main className="chat-main" data-chat-width={chatWidthMode}>
      {(settings?.dailyBudgetUsd ?? 0) > 0 &&
        todaySpendUsd >= (settings?.dailyBudgetUsd ?? 0) &&
        !budgetBannerDismissed && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              padding: '6px 12px',
              background: 'rgba(239, 68, 68, 0.14)',
              borderBottom: '1px solid rgba(239, 68, 68, 0.35)',
              color: '#fca5a5',
              fontSize: 12,
            }}
          >
            <span>
              Daily budget alert reached: <strong>${todaySpendUsd.toFixed(4)}</strong> / $
              {(settings?.dailyBudgetUsd ?? 0).toFixed(2)} today.
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm"
                style={{ height: 22, fontSize: 11 }}
                onClick={() => setShowSettings(true)}
              >
                Settings
              </button>
              <button
                type="button"
                className="icon-btn"
                title="Dismiss warning"
                onClick={() => setBudgetBannerDismissed(true)}
              >
                <X size={13} />
              </button>
            </div>
          </div>
        )}
      {isStreaming && activeChat?.focusText && (
        <div className="focus-pill">
          <Loader2 size={12} className="spin" color="var(--teal)" />
          <span>{activeChat.focusText}</span>
        </div>
      )}
      {isStreaming && activeModelChain.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            flexWrap: 'wrap',
            padding: '5px 12px',
            margin: '0 16px 6px',
            borderRadius: 8,
            background: 'var(--bg-elevated)',
            border: '1px solid var(--border-subtle)',
            fontSize: 11,
          }}
        >
          <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Chain:</span>
          {activeModelChain.map((step, i) => {
            const shortModel = step.model.split('/').pop() || step.model;
            const color =
              step.status === 'completed'
                ? 'var(--success, #22c55e)'
                : step.status === 'running'
                  ? 'var(--teal)'
                  : step.status === 'error'
                    ? 'var(--danger, #f87171)'
                    : 'var(--text-muted)';
            return (
              <React.Fragment key={step.id}>
                {i > 0 && <span style={{ color: 'var(--text-muted)' }}>→</span>}
                <span
                  title={`${step.label} (${step.model})${step.note ? ` — ${step.note}` : ''}`}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '2px 7px',
                    borderRadius: 999,
                    border: `1px solid ${color}`,
                    color,
                    background: step.status === 'running' ? 'rgba(45,212,191,0.08)' : 'transparent',
                  }}
                >
                  {step.status === 'running' ? (
                    <Loader2 size={10} className="spin" />
                  ) : step.status === 'completed' ? (
                    <CheckCircle2 size={10} />
                  ) : step.status === 'error' ? (
                    <AlertTriangle size={10} />
                  ) : (
                    <Circle size={9} />
                  )}
                  <strong style={{ fontWeight: 600 }}>{step.label}</strong>
                  <span style={{ opacity: 0.85 }}>{shortModel}</span>
                </span>
              </React.Fragment>
            );
          })}
        </div>
      )}
      {activeChat?.steps && activeChat.steps.length > 0 && <StepsBar steps={activeChat.steps} />}
      <div
        className="chat-scroll"
        ref={scrollRef}
        onScroll={handleChatScroll}
        onClick={(e) => {
          const anchor = (e.target as HTMLElement | null)?.closest('a');
          if (!anchor) return;
          const href = anchor.getAttribute('href') || '';
          if (!/^https?:\/\//i.test(href)) return;
          e.preventDefault();
          if (e.ctrlKey || e.metaKey || e.shiftKey) {
            void window.anddy.app.openExternal(href);
          } else {
            openInBrowser(href);
          }
        }}
        style={{ position: 'relative' }}
      >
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
            <h1 style={{ margin: '0 0 6px', fontSize: 22, fontWeight: 700 }}>Hey, I’m {assistantName}</h1>
            <p style={{ margin: 0, color: 'var(--text-secondary)', maxWidth: 460 }}>
              Your personal Windows AI assistant for conversations, tasks, notes, writing, and research — powered by{' '}
              <strong>{activeProfile?.model || 'any API model'}</strong>.
            </p>

            {setupRequired ? (
              <div className="setup-required-banner">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3, textAlign: 'left', flex: 1 }}>
                  <div style={{ fontWeight: 700, fontSize: 13, color: '#fcd34d' }}>
                    নতুন কনভারসেশন শুরুর আগে ফোল্ডার ও চ্যাটের নাম সেট করুন
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                    Set a dedicated Project Folder and Project/Chat Name before sending your first message.
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  style={{ flexShrink: 0 }}
                  onClick={() => openNewChatSetup()}
                >
                  <FolderOpen size={12} /> Set Folder & Name
                </button>
              </div>
            ) : (
              settings && (
                <div
                  style={{
                    marginTop: 12,
                    padding: '6px 12px',
                    borderRadius: 9,
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border-subtle)',
                    fontSize: 12,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    flexWrap: 'wrap',
                    justifyContent: 'center',
                  }}
                >
                  <FolderOpen size={13} color="var(--teal)" />
                  <span style={{ color: 'var(--text-secondary)' }}>
                    Project:{' '}
                    <strong style={{ color: 'var(--text-primary)' }}>
                      {activeChat?.title || 'Ready'}
                    </strong>{' '}
                    · Folder:{' '}
                    <strong style={{ color: 'var(--text-primary)' }}>
                      {activeChat?.projectFolder || settings.workingDirectory}
                    </strong>
                  </span>
                  <button
                    className="btn btn-sm"
                    style={{ padding: '2px 8px', fontSize: 11 }}
                    onClick={() => void pickWorkingDirectory()}
                  >
                    Change
                  </button>
                </div>
              )
            )}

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
                  onClick={() => {
                    if (missingKey) {
                      setShowSettings(true);
                      return;
                    }
                    if (setupRequired) {
                      openNewChatSetup({ prompt: item.prompt, attachments });
                      return;
                    }
                    void sendMessage(item.prompt);
                  }}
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
                        {m.attachments.map((att, idx) =>
                          att.kind === 'image' && att.dataUrl ? (
                            <img
                              key={idx}
                              src={att.dataUrl}
                              alt={att.name}
                              title={att.name}
                              className="msg-image-preview"
                            />
                          ) : (
                            <span key={idx} className="badge">
                              {att.name}
                            </span>
                          ),
                        )}
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <button
                      className="icon-btn"
                      title="Undo back to here (restores prompt to input box & reverts file changes)"
                      disabled={isStreaming}
                      onClick={() => void handleUndo(m.id)}
                    >
                      <RotateCcw size={12} />
                    </button>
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
                </div>
              ) : (
                <AssistantBubble key={m.id} message={m} isLastAssistant={m.id === lastAssistantId} />
              ),
            )}
          </div>
        )}
      </div>

      {userScrolledUp && (
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: -34, marginBottom: 6, zIndex: 10 }}>
          <button className="pill-btn" onClick={scrollToBottom} style={{ boxShadow: '0 4px 16px rgba(0,0,0,0.45)' }}>
            <ArrowDown size={12} color="var(--teal)" /> Jump to Latest
          </button>
        </div>
      )}

      <div className="composer-dock" style={{ position: 'relative' }}>
        {(() => {
          if (!settings || !activeChat || activeChat.messages.length === 0) return null;
          const activeProf = settings.profiles.find((p) => p.id === settings.activeProfileId) ?? settings.profiles[0];
          if (!activeProf) return null;
          const activeEntry = (settings.modelPool ?? []).find((e) => {
            const sameEp =
              normalizeEndpointKey(e.baseUrl) === normalizeEndpointKey(activeProf.baseUrl) ||
              (e.baseUrl.toLowerCase().includes('nvidia.com') && activeProf.baseUrl.toLowerCase().includes('nvidia.com'));
            return sameEp && e.id.toLowerCase() === (activeProf.model || '').toLowerCase();
          });
          const curLimit = activeEntry?.inputLimit ?? activeEntry?.contextWindow ?? 128_000;
          const estChars = activeChat.messages.reduce(
            (sum, m) => sum + (m.content?.length || 0) + (m.thinking?.length || 0),
            0,
          );
          const estTokens = Math.round(estChars / 3.8);
          const pct = Math.round((estTokens / Math.max(1, curLimit)) * 100);
          if (pct < 82) return null;
          const alt = findLargerContextAlternative(settings, curLimit, activeProf.model);
          const dismissKey = `${activeChat.id}:${activeProf.model}`;
          if (!alt || ctxHandoffDismissedFor === dismissKey) return null;
          const altLimit = alt.inputLimit ?? alt.contextWindow ?? 0;
          return (
            <div
              style={{
                marginBottom: 8,
                padding: '7px 10px',
                borderRadius: 9,
                border: '1px solid rgba(245, 158, 11, 0.35)',
                background: 'rgba(245, 158, 11, 0.1)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                fontSize: 11.5,
              }}
            >
              <span style={{ color: '#fcd34d' }}>
                Context ~<strong>{Math.min(pct, 99)}%</strong> full ({formatContextBadge(estTokens) || estTokens} / {formatContextBadge(curLimit)}) — switch to larger context inside this same chat?
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  style={{ height: 22, fontSize: 10.5 }}
                  onClick={() => void usePoolModel(alt)}
                >
                  Switch to {formatModelShortName(alt.id)} ({formatContextBadge(altLimit)})
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  title="Dismiss"
                  onClick={() => setCtxHandoffDismissedFor(dismissKey)}
                >
                  <X size={12} />
                </button>
              </div>
            </div>
          );
        })()}
        {activeQueue.length > 0 && (
          <div
            style={{
              marginBottom: 8,
              padding: '7px 10px',
              borderRadius: 9,
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-surface)',
              display: 'flex',
              flexDirection: 'column',
              gap: 5,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5 }}>
              <span style={{ fontWeight: 600, color: 'var(--teal)' }}>
                Queued Prompts ({activeQueue.length}) — will run one after another
              </span>
              <button className="btn btn-sm" style={{ padding: '1px 7px', fontSize: 11 }} onClick={clearQueue}>
                Clear All
              </button>
            </div>
            {activeQueue.map((q, idx) => (
              <div
                key={q.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '4px 8px',
                  borderRadius: 6,
                  background: 'var(--bg-elevated)',
                  fontSize: 12,
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  <strong style={{ color: 'var(--text-muted)' }}>#{idx + 1}</strong> {q.prompt}
                </span>
                <X size={12} style={{ cursor: 'pointer', flexShrink: 0 }} onClick={() => removeQueuedMessage(q.id)} />
              </div>
            ))}
          </div>
        )}
        {matchingSlash.length > 0 && (
          <div className="slash-menu">
            {matchingSlash.map((item) => (
              <div
                key={item.cmd}
                className="chat-row"
                onClick={() => void applySlashCommand(item.cmd)}
              >
                <span style={{ fontWeight: 600, color: 'var(--teal)' }}>{item.cmd}</span>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{item.desc}</span>
              </div>
            ))}
          </div>
        )}
        {mentionItems.length > 0 && (
          <div className="slash-menu">
            {mentionItems.map((item) => (
              <div
                key={item.id}
                className="chat-row"
                onClick={() => void applyMention(item)}
              >
                <span style={{ fontWeight: 600, color: item.kind === 'git' || item.kind === 'browser' ? 'var(--violet)' : 'var(--teal)' }}>
                  {item.label}
                </span>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {item.desc}
                </span>
              </div>
            ))}
          </div>
        )}
        <div
          className="composer-card"
          style={
            isDraggingFile
              ? { borderColor: 'var(--teal)', boxShadow: '0 0 0 2px rgba(20,184,166,0.22)' }
              : undefined
          }
          onDragOver={(e) => {
            if (
              e.dataTransfer.types.includes('Files') ||
              Array.from(e.dataTransfer.items).some((it) => it.kind === 'file')
            ) {
              e.preventDefault();
              if (!isDraggingFile) setIsDraggingFile(true);
            }
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setIsDraggingFile(false);
            }
          }}
          onDrop={(e) => {
            setIsDraggingFile(false);
            const droppedFiles = Array.from(e.dataTransfer.files);
            if (droppedFiles.length === 0) return;
            e.preventDefault();
            droppedFiles.forEach((f, i) => {
              if (f.type.startsWith('image/')) {
                attachImageBlob(f, `dropped-image-${i + 1}.png`);
                return;
              }
              const hostPath = window.anddy.dialog.getPathForFile(f);
              const label = f.name || `dropped-file-${i + 1}`;
              if (hostPath) {
                setDroppingFileName(label);
                void window.anddy.dialog
                  .readFileAttachment(hostPath)
                  .then((att) => {
                    if (att) addAttachment(att);
                  })
                  .finally(() => {
                    setDroppingFileName((cur) => (cur === label ? null : cur));
                  });
              } else {
                void f.text().then((txt) => {
                  addAttachment({
                    name: f.name || `dropped-file-${i + 1}.txt`,
                    content: txt.slice(0, 24000),
                    kind: 'text',
                  });
                });
              }
            });
          }}
        >
          {(attachments.length > 0 || droppingFileName) && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              {droppingFileName && (
                <span className="badge" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--teal)' }}>
                  <Loader2 size={11} className="spin" /> Reading {droppingFileName}...
                </span>
              )}
              {attachments.map((att, idx) =>
                att.kind === 'image' && att.dataUrl ? (
                  <span key={idx} className="att-thumb">
                    <img src={att.dataUrl} alt={att.name} />
                    <span>{att.name}</span>
                    <X size={11} style={{ cursor: 'pointer' }} onClick={() => removeAttachment(idx)} />
                  </span>
                ) : (
                  <span key={idx} className="badge" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    {att.name}
                    <X size={11} style={{ cursor: 'pointer' }} onClick={() => removeAttachment(idx)} />
                  </span>
                ),
              )}
            </div>
          )}

          {(voiceError || installingOfflineVoice) && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                flexWrap: 'wrap',
                padding: '6px 10px',
                borderRadius: 7,
                background: installingOfflineVoice ? 'rgba(45, 212, 191, 0.1)' : 'rgba(239, 68, 68, 0.14)',
                border: `1px solid ${installingOfflineVoice ? 'rgba(45, 212, 191, 0.4)' : 'rgba(239, 68, 68, 0.35)'}`,
                color: installingOfflineVoice ? 'var(--teal)' : '#fca5a5',
                fontSize: 12,
              }}
            >
              <span style={{ flex: 1, minWidth: 180 }}>
                {installingOfflineVoice
                  ? `Offline Bangla Voice ডাউনলোড হচ্ছে (${offlineInstallPct}%): ${offlineInstallStatus}`
                  : voiceError}
              </span>
              {voiceNeedsOfflineInstall && !installingOfflineVoice && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  style={{ height: 24, fontSize: 11, padding: '0 9px' }}
                  onClick={() => void installBanglaOfflineVoice()}
                >
                  Install Bangla Offline Voice ({settings?.offlineWhisperModel === 'base' ? '142 MB' : '190 MB'})
                </button>
              )}
              {!installingOfflineVoice && (
                <X
                  size={13}
                  style={{ cursor: 'pointer' }}
                  onClick={() => {
                    setVoiceError(null);
                    setVoiceNeedsOfflineInstall(false);
                  }}
                />
              )}
            </div>
          )}

          {(activeChat?.pinnedSkills?.length ?? 0) > 0 && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 5,
                flexWrap: 'wrap',
                padding: '4px 6px',
                marginBottom: 4,
                borderRadius: 7,
                background: 'rgba(139, 92, 246, 0.08)',
                border: '1px solid rgba(139, 92, 246, 0.28)',
                fontSize: 11,
              }}
            >
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  color: 'var(--violet)',
                  fontWeight: 600,
                }}
              >
                <Pin size={11} /> Pinned Skills:
              </span>
              {activeChat!.pinnedSkills!.map((p) => (
                <span
                  key={p.slug}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '1px 7px',
                    borderRadius: 999,
                    background: 'rgba(139, 92, 246, 0.16)',
                    border: '1px solid rgba(139, 92, 246, 0.35)',
                    color: 'var(--text-primary)',
                    fontSize: 10.5,
                  }}
                >
                  <span>{p.name}</span>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 14, height: 14, padding: 0 }}
                    title={`Unpin ${p.name}`}
                    onClick={() => void unpinSkillFromChat(p.slug)}
                  >
                    <X size={10} />
                  </button>
                </span>
              ))}
              <button
                type="button"
                className="btn btn-sm"
                style={{ height: 20, fontSize: 10, padding: '0 6px', marginLeft: 'auto' }}
                onClick={() => {
                  setDrawerTab('skills');
                  setShowDrawer(true);
                }}
              >
                + Skills
              </button>
            </div>
          )}

          <textarea
            ref={inputRef}
            className="composer-input"
            placeholder={`Ask ${assistantName} anything or paste/drop an image... (Enter to send, Shift+Enter for new line)`}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onPaste={(e) => {
              const items = Array.from(e.clipboardData?.items ?? []);
              const imgItem = items.find((it) => it.type.startsWith('image/'));
              if (imgItem) {
                const file = imgItem.getAsFile();
                if (file) {
                  e.preventDefault();
                  attachImageBlob(file, `pasted-image-${Date.now().toString().slice(-4)}.png`);
                }
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && mentionItems.length > 0) {
                e.preventDefault();
                setMentionDismissed(true);
                return;
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void submit();
              }
            }}
          />

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <div className="thinking-group" title="Execution Mode: Ask (Read-Only) / Plan / Agent / Continuous Goal">
                {AGENT_MODES.map((m) => (
                  <button
                    key={m.value}
                    type="button"
                    title={m.title}
                    className={`thinking-chip ${(settings?.agentMode ?? 'agent') === m.value ? 'active-teal' : ''}`}
                    onClick={() => void setAgentMode(m.value)}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="toolbar-icon-btn tip-left"
                onClick={() => void pasteIntoInput()}
                data-tooltip="Paste (Ctrl+V)"
                aria-label="Paste"
              >
                <ClipboardPaste size={13} />
              </button>
              <button
                type="button"
                className="toolbar-icon-btn"
                disabled={!hasUserMessages || isStreaming}
                onClick={() => void handleUndo()}
                data-tooltip="Undo last turn"
                aria-label="Undo"
              >
                <RotateCcw size={13} />
              </button>
              <button
                type="button"
                className="toolbar-icon-btn"
                onClick={() => void pickAttachment()}
                data-tooltip="Attach file or image"
                aria-label="Attach"
              >
                <Paperclip size={13} />
              </button>
              <div style={{ position: 'relative' }}>
                <button
                  type="button"
                  className={`toolbar-icon-btn ${showTemplates ? 'active' : ''}`}
                  onClick={() => setShowTemplates((v) => !v)}
                  data-tooltip="Prompt templates"
                  aria-label="Prompt templates"
                >
                  <FileText size={13} color={showTemplates ? 'var(--teal)' : undefined} />
                </button>
                {showTemplates && (
                  <div
                    style={{
                      position: 'absolute',
                      bottom: 34,
                      left: 0,
                      width: 268,
                      maxHeight: 280,
                      overflowY: 'auto',
                      background: 'var(--bg-surface)',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: 10,
                      padding: 8,
                      zIndex: 50,
                      boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 5,
                    }}
                  >
                    <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', display: 'flex', justifyContent: 'space-between' }}>
                      <span>Prompt Templates</span>
                      <button type="button" className="icon-btn" onClick={() => setShowTemplates(false)}>
                        <X size={11} />
                      </button>
                    </div>
                    {templates.map((tpl) => (
                      <div
                        key={tpl.id}
                        className="drawer-card"
                        style={{ padding: '6px 8px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}
                        onClick={() => {
                          setInput(tpl.prompt);
                          setShowTemplates(false);
                          inputRef.current?.focus();
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 11.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {tpl.title}
                          </div>
                          <div style={{ fontSize: 10, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {tpl.prompt}
                          </div>
                        </div>
                        {!tpl.builtIn && (
                          <button
                            type="button"
                            className="icon-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              void deleteTemplate(tpl.id);
                            }}
                          >
                            <X size={11} />
                          </button>
                        )}
                      </div>
                    ))}
                    {input.trim() && (
                      <div style={{ display: 'flex', gap: 4, borderTop: '1px solid var(--border-subtle)', paddingTop: 6 }}>
                        <input
                          className="input"
                          style={{ flex: 1, height: 24, fontSize: 11 }}
                          placeholder="Save current text as..."
                          value={newTplTitle}
                          onChange={(e) => setNewTplTitle(e.target.value)}
                        />
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          style={{ height: 24, fontSize: 10.5 }}
                          onClick={async () => {
                            if (!newTplTitle.trim()) return;
                            await saveTemplate({ title: newTplTitle.trim(), prompt: input.trim(), category: 'Custom' });
                            setNewTplTitle('');
                          }}
                        >
                          Save
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
              <button
                type="button"
                className="toolbar-icon-btn"
                onClick={() => void captureScreen()}
                data-tooltip="Capture screen (Ctrl+Shift+S)"
                aria-label="Capture screen"
              >
                <Camera size={13} />
              </button>
              <button
                type="button"
                className="toolbar-icon-btn"
                onClick={() => void captureSnipScreen()}
                data-tooltip="Snip & annotate (Ctrl+Shift+A)"
                aria-label="Snip screen"
              >
                <Scissors size={13} />
              </button>
              <button
                type="button"
                className={`toolbar-icon-btn ${voiceState === 'recording' ? 'active' : ''}`}
                style={
                  voiceState === 'recording'
                    ? { borderColor: '#ef4444', color: '#fca5a5', background: 'rgba(239,68,68,0.16)' }
                    : undefined
                }
                disabled={voiceState === 'transcribing' || isStreaming}
                onClick={() => void toggleVoiceTyping()}
                data-tooltip={
                  voiceState === 'recording'
                    ? 'Stop voice recording'
                    : voiceState === 'transcribing'
                      ? voiceLang === 'bn'
                        ? 'বাংলা লেখা হচ্ছে...'
                        : 'Transcribing...'
                      : `Voice type — ${voiceLang === 'bn' ? 'বাংলা' : voiceLang === 'en' ? 'English' : 'Auto'} (Ctrl+Shift+M)`
                }
                aria-label="Voice type"
              >
                {voiceState === 'transcribing' ? (
                  <>
                    <Loader2 size={13} className="spin" />
                    <span style={{ fontSize: 10.5 }}>{voiceLang === 'bn' ? 'বাংলা...' : '...'}</span>
                  </>
                ) : voiceState === 'recording' ? (
                  <>
                    <MicOff size={13} color="#ef4444" />
                    <span
                      style={{
                        display: 'inline-block',
                        width: 24,
                        height: 6,
                        borderRadius: 3,
                        background: 'rgba(255,255,255,0.12)',
                        overflow: 'hidden',
                        verticalAlign: 'middle',
                      }}
                    >
                      <span
                        style={{
                          display: 'block',
                          height: '100%',
                          width: `${Math.max(8, voiceLevel)}%`,
                          background: voiceLevel > 55 ? '#22c55e' : 'var(--teal)',
                          transition: 'width 100ms linear',
                        }}
                      />
                    </span>
                    <span>
                      {Math.floor(voiceSeconds / 60)}:{String(voiceSeconds % 60).padStart(2, '0')}
                    </span>
                  </>
                ) : (
                  <Mic size={13} color="var(--teal)" />
                )}
              </button>
              <button
                type="button"
                className={`thinking-chip ${voiceLang === 'bn' ? 'active-teal' : ''}`}
                onClick={cycleVoiceLanguage}
                title="Voice typing language: click to switch বাংলা / EN / Auto"
                aria-label="Switch voice typing language"
                style={{ height: 24, fontSize: 10.5, padding: '0 7px' }}
              >
                {voiceLang === 'bn' ? 'বাংলা' : voiceLang === 'en' ? 'EN' : 'Auto'}
              </button>
              <button
                type="button"
                className={`toolbar-icon-btn ${handsFree ? 'active' : ''}`}
                onClick={() => {
                  const next = !handsFree;
                  setHandsFree(next);
                  if (settings) void saveSettings({ ...settings, handsFreeVoice: next });
                  if (next && voiceState === 'idle' && !isStreaming) {
                    setTimeout(() => void toggleVoiceTyping(), 80);
                  }
                }}
                data-tooltip={handsFree ? 'Hands-Free Voice: ON' : 'Hands-Free Voice: OFF'}
                aria-label="Hands-Free Voice"
              >
                <Volume2 size={13} color={handsFree ? 'var(--teal)' : undefined} />
              </button>
              {speakingReply && (
                <button
                  type="button"
                  className="toolbar-icon-btn"
                  style={{ borderColor: '#f59e0b', color: '#fcd34d' }}
                  onClick={() => {
                    activeTtsAudioRef.current?.pause();
                    activeTtsAudioRef.current = null;
                    window.speechSynthesis?.cancel();
                    setSpeakingReply(false);
                  }}
                  data-tooltip="Mute reply"
                  aria-label="Mute reply"
                >
                  <Square size={11} />
                </button>
              )}
              <button
                type="button"
                className={`toolbar-icon-btn ${settings?.enableAssistantTools ? 'active' : ''}`}
                onClick={() => void toggleAssistantTools()}
                data-tooltip={`Agent Tools: ${settings?.enableAssistantTools ? 'ON' : 'OFF'}`}
                aria-label="Toggle Agent Tools"
              >
                <Wrench size={13} />
              </button>
              <button
                type="button"
                className={`toolbar-icon-btn ${settings?.autoApproveActions ? 'active' : ''}`}
                onClick={() => void toggleAutoApprove()}
                data-tooltip={settings?.autoApproveActions ? 'Approval: Auto-Run' : 'Approval: Ask First'}
                aria-label="Toggle Approval Mode"
              >
                <ShieldCheck size={13} />
              </button>
              {thinkingSupport.mode === 'toggle' && (
                <div className="thinking-group" title="This model only supports Thinking Off or On (no Low/Med budget)">
                  <Brain size={12} color="var(--violet)" style={{ margin: '0 4px 0 5px' }} />
                  <button
                    type="button"
                    className={`thinking-chip ${activeEffort === 'off' ? 'active' : ''}`}
                    onClick={() => void setThinkingEffort('off')}
                  >
                    Off
                  </button>
                  <button
                    type="button"
                    className={`thinking-chip ${activeEffort !== 'off' ? 'active' : ''}`}
                    onClick={() => void setThinkingEffort('high')}
                  >
                    On
                  </button>
                </div>
              )}
              {thinkingSupport.mode === 'levels' && (
                <div className="thinking-group" title="Adjust model reasoning budget">
                  <Brain size={12} color="var(--violet)" style={{ margin: '0 4px 0 5px' }} />
                  {THINKING_LEVELS.filter((lvl) => thinkingSupport.allowOff || lvl.value !== 'off').map((lvl) => (
                    <button
                      key={lvl.value}
                      type="button"
                      className={`thinking-chip ${activeEffort === lvl.value ? 'active' : ''}`}
                      onClick={() => void setThinkingEffort(lvl.value)}
                    >
                      {lvl.label}
                    </button>
                  ))}
                </div>
              )}
              <button
                type="button"
                className="toolbar-icon-btn tip-right"
                data-tooltip={`Context (pruned): ${Math.round(estimatedContextTokens / 1000)}k/${maxContextLabel} (${contextPercent}%) — click to compact`}
                style={
                  contextPercent >= 70
                    ? { borderColor: '#f59e0b', color: '#fcd34d' }
                    : undefined
                }
                onClick={() => void compactActiveChat()}
              >
                <span>{contextPercent}%</span>
              </button>
              <button
                type="button"
                className="toolbar-icon-btn tip-right"
                disabled={isStreaming || !hasUserMessages}
                data-tooltip="Continue in New Chat (carry summary & keep history)"
                aria-label="Continue in New Chat"
                onClick={() => void continueInNewChat()}
              >
                <Sparkles size={12} color="var(--teal)" />
              </button>
            </div>

            {isStreaming ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {(() => {
                  const steps = activeChat?.steps ?? [];
                  const doneSteps = steps.filter((s) => s.status === 'done').length;
                  const hasSteps = steps.length > 0;
                  const pct = hasSteps ? Math.round((doneSteps / steps.length) * 100) : null;
                  const activeTools = [...(activeChat?.messages ?? [])].reverse().find((m) => m.role === 'assistant')?.toolActivities ?? [];
                  const doneTools = activeTools.filter((t) => t.status === 'completed').length;
                  return (
                    <span
                      className="badge"
                      title={
                        hasSteps
                          ? `Progress: ${doneSteps} of ${steps.length} steps completed (${pct}%)`
                          : `Working (${doneTools} tool step(s) done so far)`
                      }
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        height: 28,
                        padding: '0 8px',
                        fontFamily: 'var(--font-mono)',
                        fontSize: 11,
                        color: 'var(--teal)',
                        border: '1px solid rgba(20, 184, 166, 0.35)',
                        background:
                          pct !== null
                            ? `linear-gradient(90deg, rgba(20, 184, 166, 0.22) ${pct}%, var(--bg-elevated) ${pct}%)`
                            : 'var(--bg-elevated)',
                      }}
                    >
                      <Loader2 size={11} className="spin" />
                      <span>{pct !== null ? `${pct}% (${doneSteps}/${steps.length})` : doneTools > 0 ? `${doneTools} done` : '...'}</span>
                    </span>
                  );
                })()}
                <button
                  className="btn btn-sm"
                  disabled={!input.trim() && attachments.length === 0}
                  onClick={() => void submit()}
                  title="Add prompt to queue (runs automatically after current task finishes)"
                >
                  <Send size={12} /> Queue
                </button>
                <button className="btn btn-danger btn-sm" onClick={() => void stopStreaming()}>
                  <Square size={12} /> Stop
                </button>
              </div>
            ) : (
              <button
                className="btn btn-primary btn-sm"
                disabled={!input.trim() && attachments.length === 0}
                onClick={() => void submit()}
                title={
                  setupRequired
                    ? 'Set Project Folder & Chat Name to start conversation'
                    : 'Send message (Enter)'
                }
              >
                <Send size={12} /> {setupRequired ? 'Setup & Send' : 'Send'}
              </button>
            )}
          </div>
        </div>
      </div>
    </main>
  );
};
