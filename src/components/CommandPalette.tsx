import React, { useEffect, useState } from 'react';
import { Brain, FolderOpen, Layers, Plus, Search, Settings, ShieldCheck, Sparkles, Zap } from 'lucide-react';
import { useAnddyStore } from '../state/useAnddyStore';

interface PaletteAction {
  id: string;
  label: string;
  hint?: string;
  icon: React.ReactNode;
  run: () => void;
}

export const CommandPalette: React.FC = () => {
  const {
    settings,
    showCommandPalette,
    setShowCommandPalette,
    createChat,
    sendMessage,
    templates,
    setAgentMode,
    setThinkingEffort,
    pickWorkingDirectory,
    setShowSettings,
    setDrawerTab,
    setShowDrawer,
    reflectOnActiveChat,
    compactActiveChat,
    toggleAutoApprove,
  } = useAnddyStore();

  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);

  useEffect(() => {
    if (showCommandPalette) {
      setQuery('');
      setSelected(0);
    }
  }, [showCommandPalette]);

  if (!showCommandPalette) return null;

  const assistantName = settings?.assistantName?.trim() || 'Andy';
  const actions: PaletteAction[] = [
    { id: 'mode-agent', label: 'Mode: Autonomous Agent', hint: 'Standard multi-step agent', icon: <Zap size={14} color="var(--teal)" />, run: () => void setAgentMode('agent') },
    { id: 'mode-plan', label: 'Mode: Planning Mode', hint: 'Inspect & approve plan first', icon: <Layers size={14} color="var(--teal)" />, run: () => void setAgentMode('plan') },
    { id: 'mode-goal', label: 'Mode: Continuous Goal Mode', hint: 'Run continuously up to 80 steps', icon: <Sparkles size={14} color="var(--violet)" />, run: () => void setAgentMode('goal') },
    { id: 'think-high', label: 'Thinking Effort: High', hint: 'Deep reasoning', icon: <Brain size={14} color="var(--violet)" />, run: () => void setThinkingEffort('high') },
    { id: 'think-med', label: 'Thinking Effort: Medium', icon: <Brain size={14} color="var(--violet)" />, run: () => void setThinkingEffort('medium') },
    { id: 'think-off', label: 'Thinking Effort: Off', hint: 'Fast direct replies', icon: <Brain size={14} />, run: () => void setThinkingEffort('off') },
    { id: 'learn', label: 'Hermes Brain: Learn from Chat (/learn)', icon: <Brain size={14} color="var(--teal)" />, run: () => { setDrawerTab('brain'); setShowDrawer(true); void reflectOnActiveChat(); } },
    { id: 'compact', label: 'Chat: Compact Conversation (/compact)', icon: <Layers size={14} />, run: () => void compactActiveChat() },
    { id: 'folder', label: 'Workspace: Choose Working Folder', icon: <FolderOpen size={14} color="var(--teal)" />, run: () => void pickWorkingDirectory() },
    { id: 'new-chat', label: 'Chat: New Chat', icon: <Plus size={14} />, run: () => void createChat() },
    { id: 'auto-run', label: 'Toggle Ask First / Auto-Run Commands', icon: <ShieldCheck size={14} />, run: () => void toggleAutoApprove() },
    { id: 'tab-files', label: 'Drawer: Open Files Explorer', icon: <FolderOpen size={14} />, run: () => { setDrawerTab('files'); setShowDrawer(true); } },
    { id: 'tab-skills', label: 'Drawer: Open Skills & GitHub Importer', icon: <Zap size={14} />, run: () => { setDrawerTab('skills'); setShowDrawer(true); } },
    { id: 'tab-monitor', label: 'Drawer: Open Site Monitors & Automations', icon: <Sparkles size={14} />, run: () => { setDrawerTab('monitor'); setShowDrawer(true); } },
    { id: 'hud', label: 'Window: Toggle Quick Spotlight HUD (Ctrl+Shift+H)', icon: <Sparkles size={14} color="var(--teal)" />, run: () => void window.anddy.hud.toggle() },
    { id: 'settings', label: `Open ${assistantName} Settings`, icon: <Settings size={14} />, run: () => setShowSettings(true) },
    ...templates.map((tpl) => ({
      id: `tpl-${tpl.id}`,
      label: `Template: ${tpl.title}`,
      hint: tpl.category || 'Prompt',
      icon: <Zap size={14} color="var(--violet)" />,
      run: () => void sendMessage(tpl.prompt),
    })),
  ];

  const q = query.trim().toLowerCase();
  const filtered = actions.filter((a) => !q || a.label.toLowerCase().includes(q) || (a.hint || '').toLowerCase().includes(q));

  const execute = (a: PaletteAction | undefined) => {
    if (!a) return;
    setShowCommandPalette(false);
    a.run();
  };

  return (
    <div className="modal-backdrop" onClick={() => setShowCommandPalette(false)}>
      <div
        className="modal-card"
        style={{ width: 'min(560px, 92vw)', maxHeight: '66vh', marginTop: '-10vh' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderBottom: '1px solid var(--border-subtle)' }}>
          <Search size={15} color="var(--text-muted)" />
          <input
            autoFocus
            style={{ flex: 1, border: 'none', outline: 'none', background: 'transparent', fontSize: 13.5 }}
            placeholder="Type a mode, thinking level, or Antigravity action..."
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelected(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setShowCommandPalette(false);
              else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelected((i) => Math.min(i + 1, Math.max(0, filtered.length - 1)));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelected((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                execute(filtered[selected]);
              }
            }}
          />
        </div>
        <div style={{ overflowY: 'auto', padding: 6 }}>
          {filtered.map((a, idx) => (
            <div
              key={a.id}
              className={`chat-row ${idx === selected ? 'selected' : ''}`}
              onClick={() => execute(a)}
            >
              {a.icon}
              <span style={{ flex: 1 }}>{a.label}</span>
              {a.hint && <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{a.hint}</span>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
