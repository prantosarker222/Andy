import React, { useState } from 'react';
import { Download, FileDown, MessageSquare, Pin, Plus, Search, Sparkles, Trash2 } from 'lucide-react';
import { useAnddyStore } from '../state/useAnddyStore';

export const ChatSidebar: React.FC<{ width?: number }> = ({ width = 264 }) => {
  const {
    settings,
    chats,
    activeChat,
    createChat,
    selectChat,
    togglePinChat,
    deleteChat,
    exportActiveChat,
    exportActiveChatPdf,
    setActivePersona,
  } = useAnddyStore();

  const [filter, setFilter] = useState('');

  const q = filter.trim().toLowerCase();
  const visible = chats.filter((c) => !q || c.title.toLowerCase().includes(q));
  const pinned = visible.filter((c) => c.pinned);
  const recent = visible.filter((c) => !c.pinned);

  const renderChatRow = (c: (typeof chats)[number]) => (
    <div
      key={c.id}
      className={`chat-row ${activeChat?.id === c.id ? 'selected' : ''}`}
      onClick={() => void selectChat(c.id)}
    >
      <MessageSquare size={13} color={c.pinned ? 'var(--teal)' : 'var(--text-muted)'} />
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
        {c.title}
      </span>
      <span className="chat-row-actions" onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn" title={c.pinned ? 'Unpin' : 'Pin'} onClick={() => void togglePinChat(c.id)}>
          <Pin size={12} color={c.pinned ? 'var(--teal)' : undefined} />
        </button>
        <button className="icon-btn" title="Delete chat" onClick={() => void deleteChat(c.id)}>
          <Trash2 size={12} />
        </button>
      </span>
    </div>
  );

  return (
    <aside className="chat-sidebar" style={{ width }}>
      <div style={{ padding: 10, display: 'flex', gap: 6, borderBottom: '1px solid var(--border-subtle)' }}>
        <button className="btn btn-primary" style={{ flex: 1 }} onClick={() => void createChat()}>
          <Plus size={14} /> New Chat
        </button>
        <button
          className="btn"
          title="Export active chat as Markdown"
          disabled={!activeChat || activeChat.messages.length === 0}
          onClick={() => void exportActiveChat()}
        >
          <Download size={13} />
        </button>
        <button
          className="btn"
          title="Export active chat as PDF"
          disabled={!activeChat || activeChat.messages.length === 0}
          onClick={() => void exportActiveChatPdf()}
        >
          <FileDown size={13} />
        </button>
      </div>

      <div style={{ padding: '8px 10px 4px', display: 'flex', alignItems: 'center', gap: 6 }}>
        <Search size={13} color="var(--text-muted)" />
        <input
          className="input"
          style={{ flex: 1, height: 28, fontSize: 12 }}
          placeholder="Filter chats..."
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>

      <div className="sidebar-list">
        {pinned.length > 0 && (
          <>
            <div style={{ fontSize: 10.5, color: 'var(--text-muted)', padding: '6px 8px 2px', textTransform: 'uppercase' }}>
              Pinned
            </div>
            {pinned.map(renderChatRow)}
          </>
        )}

        <div style={{ fontSize: 10.5, color: 'var(--text-muted)', padding: '8px 8px 2px', textTransform: 'uppercase' }}>
          Recent
        </div>
        {recent.length === 0 && pinned.length === 0 && (
          <div style={{ padding: '8px 10px', fontSize: 12, color: 'var(--text-muted)' }}>No chats yet.</div>
        )}
        {recent.map(renderChatRow)}
      </div>

      {settings && (
        <div style={{ padding: 10, borderTop: '1px solid var(--border-subtle)' }}>
          <div
            style={{
              fontSize: 10.5,
              color: 'var(--text-muted)',
              marginBottom: 6,
              textTransform: 'uppercase',
              display: 'flex',
              alignItems: 'center',
              gap: 5,
            }}
          >
            <Sparkles size={11} color="var(--teal)" /> Persona
          </div>
          <select
            className="select"
            style={{ width: '100%', height: 30 }}
            value={settings.activePersonaId}
            onChange={(e) => void setActivePersona(e.target.value)}
          >
            {settings.personas.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      )}
    </aside>
  );
};
