import React, { useEffect, useState } from 'react';
import { AlertCircle, Archive, ArchiveRestore, Check, Download, FileDown, Loader2, MessageSquare, Pencil, Pin, Plus, Search, Sparkles, Trash2, X } from 'lucide-react';
import { useAnddyStore } from '../state/useAnddyStore';

export const ChatSidebar: React.FC<{ width?: number; isOverlay?: boolean }> = ({
  width = 256,
  isOverlay = false,
}) => {
  const {
    settings,
    chats,
    activeChat,
    streamingChatIds,
    unreadDoneChatIds,
    pendingApprovals,
    createChat,
    selectChat,
    renameChat,
    togglePinChat,
    deleteChat,
    searchAllChats,
    exportActiveChat,
    exportActiveChatPdf,
    backupChat,
    restoreChatBackup,
    setActivePersona,
  } = useAnddyStore();

  const [filter, setFilter] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [backupNotice, setBackupNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [messageHits, setMessageHits] = useState<
    Array<{ chatId: string; title: string; role: string; updatedAt: number; snippet: string }>
  >([]);

  const showBackupNotice = (ok: boolean, text: string) => {
    setBackupNotice({ ok, text });
    setTimeout(() => setBackupNotice((cur) => (cur?.text === text ? null : cur)), 5000);
  };

  const handleBackup = async (chatId: string) => {
    const res = await backupChat(chatId);
    if (res.canceled) return;
    if (res.ok) {
      const missingNote =
        res.missingFiles && res.missingFiles.length > 0 ? ` (${res.missingFiles.length} missing)` : '';
      showBackupNotice(true, `Backup saved: ${res.includedCount ?? 0} file(s)${missingNote}`);
    } else {
      showBackupNotice(false, res.error || 'Backup failed.');
    }
  };

  const handleRestore = async () => {
    const res = await restoreChatBackup();
    if (res.canceled) return;
    if (res.ok && res.chat) {
      const skipNote = res.skippedFiles ? `, ${res.skippedFiles} skipped` : '';
      showBackupNotice(true, `Restored "${res.chat.title}" (${res.restoredFiles ?? 0} file(s)${skipNote})`);
    } else {
      showBackupNotice(false, res.error || 'Restore failed.');
    }
  };

  const q = filter.trim().toLowerCase();
  const visible = chats.filter((c) => !q || c.title.toLowerCase().includes(q));
  const pinned = visible.filter((c) => c.pinned);
  const recent = visible.filter((c) => !c.pinned);

  useEffect(() => {
    const trimmed = filter.trim();
    if (trimmed.length < 2) {
      setMessageHits([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void searchAllChats(trimmed, 10)
        .then((hits) => {
          if (!cancelled) setMessageHits(hits);
        })
        .catch(() => {
          if (!cancelled) setMessageHits([]);
        });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [filter, searchAllChats]);

  const commitRename = async () => {
    if (editingId && editingTitle.trim()) {
      await renameChat(editingId, editingTitle.trim());
    }
    setEditingId(null);
    setEditingTitle('');
  };

  const renderChatRow = (c: (typeof chats)[number]) => {
    const isEditing = editingId === c.id;
    const isRunning = Boolean(streamingChatIds[c.id]);
    const isDoneUnread = !isRunning && Boolean(unreadDoneChatIds[c.id]);
    const needsApproval = pendingApprovals.some((a) => a.chatId === c.id);
    return (
      <div
        key={c.id}
        className={`chat-row ${activeChat?.id === c.id ? 'selected' : ''}`}
        onClick={() => {
          if (!isEditing) void selectChat(c.id);
        }}
        onDoubleClick={() => {
          setEditingId(c.id);
          setEditingTitle(c.title);
        }}
      >
        {needsApproval ? (
          <span title="Waiting for approval" style={{ display: 'inline-flex', flexShrink: 0 }}>
            <AlertCircle size={13} color="#f59e0b" />
          </span>
        ) : isRunning ? (
          <span title="Running in background..." style={{ display: 'inline-flex', flexShrink: 0 }}>
            <Loader2 size={13} className="spin" color="var(--teal)" />
          </span>
        ) : (
          <MessageSquare size={13} color={c.pinned ? 'var(--teal)' : 'var(--text-muted)'} />
        )}
        {isEditing ? (
          <input
            className="input"
            autoFocus
            value={editingTitle}
            style={{ flex: 1, height: 22, fontSize: 12, padding: '0 6px' }}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => setEditingTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void commitRename();
              if (e.key === 'Escape') {
                setEditingId(null);
                setEditingTitle('');
              }
            }}
            onBlur={() => void commitRename()}
          />
        ) : (
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }} title={c.title}>
            {c.title}
          </span>
        )}
        {!isEditing && isDoneUnread && (
          <span
            title="Finished in background"
            style={{
              width: 7,
              height: 7,
              borderRadius: '50%',
              background: 'var(--teal)',
              flexShrink: 0,
            }}
          />
        )}
        <span className="chat-row-actions" onClick={(e) => e.stopPropagation()}>
          {isEditing ? (
            <>
              <button className="icon-btn" title="Save name" onClick={() => void commitRename()}>
                <Check size={12} color="var(--success)" />
              </button>
              <button
                className="icon-btn"
                title="Cancel"
                onClick={() => {
                  setEditingId(null);
                  setEditingTitle('');
                }}
              >
                <X size={12} />
              </button>
            </>
          ) : (
            <>
              <button
                className="icon-btn"
                title="Backup chat + files (.zip)"
                onClick={() => void handleBackup(c.id)}
              >
                <Archive size={11} />
              </button>
              <button
                className="icon-btn"
                title="Rename chat"
                onClick={() => {
                  setEditingId(c.id);
                  setEditingTitle(c.title);
                }}
              >
                <Pencil size={11} />
              </button>
              <button className="icon-btn" title={c.pinned ? 'Unpin' : 'Pin'} onClick={() => void togglePinChat(c.id)}>
                <Pin size={12} color={c.pinned ? 'var(--teal)' : undefined} />
              </button>
              <button className="icon-btn" title="Delete chat" onClick={() => void deleteChat(c.id)}>
                <Trash2 size={12} />
              </button>
            </>
          )}
        </span>
      </div>
    );
  };

  return (
    <aside className={`chat-sidebar ${isOverlay ? 'overlay' : ''}`} style={{ width }}>
      <div style={{ padding: 10, display: 'flex', gap: 5, alignItems: 'center', borderBottom: '1px solid var(--border-subtle)' }}>
        <button
          className="btn btn-primary"
          style={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap', padding: '0 10px', fontSize: 12 }}
          onClick={() => void createChat()}
        >
          <Plus size={14} style={{ flexShrink: 0 }} /> New Chat
        </button>
        <button
          className="btn"
          style={{ padding: '0 7px', flexShrink: 0 }}
          title="Export active chat as Markdown"
          disabled={!activeChat || activeChat.messages.length === 0}
          onClick={() => void exportActiveChat()}
        >
          <Download size={13} />
        </button>
        <button
          className="btn"
          style={{ padding: '0 7px', flexShrink: 0 }}
          title="Export active chat as PDF"
          disabled={!activeChat || activeChat.messages.length === 0}
          onClick={() => void exportActiveChatPdf()}
        >
          <FileDown size={13} />
        </button>
        <button
          className="btn"
          title="Restore chat backup (.andy-backup.zip)"
          onClick={() => void handleRestore()}
        >
          <ArchiveRestore size={13} />
        </button>
      </div>

      {backupNotice && (
        <div
          style={{
            margin: '6px 10px 0',
            padding: '5px 8px',
            borderRadius: 6,
            fontSize: 11,
            border: `1px solid ${backupNotice.ok ? 'rgba(45,212,191,0.35)' : 'rgba(248,113,113,0.4)'}`,
            background: backupNotice.ok ? 'rgba(45,212,191,0.08)' : 'rgba(248,113,113,0.1)',
            color: backupNotice.ok ? 'var(--teal)' : 'var(--danger, #f87171)',
          }}
        >
          {backupNotice.text}
        </div>
      )}

      <div style={{ padding: '8px 10px 4px', display: 'flex', alignItems: 'center', gap: 6 }}>
        <Search size={13} color="var(--text-muted)" />
        <input
          className="input"
          style={{ flex: 1, height: 28, fontSize: 12 }}
          placeholder="Search titles & messages..."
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
        {recent.length === 0 && pinned.length === 0 && messageHits.length === 0 && (
          <div style={{ padding: '8px 10px', fontSize: 12, color: 'var(--text-muted)' }}>No chats yet.</div>
        )}
        {recent.map(renderChatRow)}

        {messageHits.length > 0 && (
          <>
            <div style={{ fontSize: 10.5, color: 'var(--teal)', padding: '10px 8px 3px', textTransform: 'uppercase' }}>
              Message Matches ({messageHits.length})
            </div>
            {messageHits.map((hit, idx) => (
              <div
                key={`${hit.chatId}-${idx}`}
                className="chat-row"
                style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2, padding: '6px 8px' }}
                onClick={() => void selectChat(hit.chatId)}
              >
                <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-primary)', width: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {hit.title} <span style={{ fontSize: 10, color: 'var(--text-muted)', fontWeight: 400 }}>({hit.role})</span>
                </div>
                <div style={{ fontSize: 10.5, color: 'var(--text-secondary)', width: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {hit.snippet}
                </div>
              </div>
            ))}
          </>
        )}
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
