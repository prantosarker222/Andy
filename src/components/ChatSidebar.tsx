import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Check,
  Download,
  FileDown,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { TrashItemKind } from '../../shared/types';
import { useAnddyStore } from '../state/useAnddyStore';

const TRASH_KIND_LABELS: Record<TrashItemKind, string> = {
  chat: 'Chat',
  task: 'Task',
  note: 'Note',
  skill: 'Skill',
  memory: 'Memory',
  monitor: 'Monitor',
  automation: 'Automation',
  trigger: 'Trigger',
  workflow: 'Workflow',
  template: 'Template',
};

function formatDeletedAt(ts: number): string {
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const d = new Date(ts);
  return d.toLocaleDateString();
}

export const ChatSidebar: React.FC<{ width?: number; isOverlay?: boolean }> = ({
  width = 256,
  isOverlay = false,
}) => {
  const {
    settings,
    chats,
    trashItems,
    activeChat,
    streamingChatIds,
    unreadDoneChatIds,
    pendingApprovals,
    createChat,
    selectChat,
    renameChat,
    togglePinChat,
    toggleArchiveChat,
    deleteChat,
    refreshTrash,
    restoreTrashItem,
    deleteTrashItemPermanent,
    emptyTrash,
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
  const [showArchived, setShowArchived] = useState(false);
  const [showTrashModal, setShowTrashModal] = useState(false);
  const [trashFilter, setTrashFilter] = useState<'all' | 'chat' | 'task' | 'note' | 'skill' | 'other'>('all');
  const [trashQuery, setTrashQuery] = useState('');
  const [openMenu, setOpenMenu] = useState<{ id: string; top: number; left: number } | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const [messageHits, setMessageHits] = useState<
    Array<{ chatId: string; title: string; role: string; updatedAt: number; snippet: string }>
  >([]);

  const showBackupNotice = (ok: boolean, text: string) => {
    setBackupNotice({ ok, text });
    setTimeout(() => setBackupNotice((cur) => (cur?.text === text ? null : cur)), 5000);
  };

  useEffect(() => {
    if (!openMenu) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [openMenu]);

  useEffect(() => {
    if (showTrashModal) {
      void refreshTrash();
    }
  }, [refreshTrash, showTrashModal]);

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
  const activeChats = chats.filter((c) => !c.archived);
  const archivedChats = chats.filter((c) => Boolean(c.archived));
  const pool = showArchived ? archivedChats : activeChats;
  const visible = pool.filter((c) => !q || c.title.toLowerCase().includes(q));
  const pinned = showArchived ? [] : visible.filter((c) => c.pinned);
  const recent = showArchived ? visible : visible.filter((c) => !c.pinned);

  useEffect(() => {
    const trimmed = filter.trim();
    if (trimmed.length < 2 || showArchived) {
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
  }, [filter, searchAllChats, showArchived]);

  const commitRename = async () => {
    if (editingId && editingTitle.trim()) {
      await renameChat(editingId, editingTitle.trim());
    }
    setEditingId(null);
    setEditingTitle('');
  };

  const openChatMenu = (e: React.MouseEvent<HTMLButtonElement>, chatId: string) => {
    e.stopPropagation();
    if (openMenu?.id === chatId) {
      setOpenMenu(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const menuWidth = 176;
    const menuHeight = 200;
    const flipUp = rect.bottom + menuHeight > window.innerHeight - 12;
    const top = flipUp ? Math.max(46, rect.top - menuHeight - 4) : rect.bottom + 4;
    const left = Math.max(8, Math.min(window.innerWidth - menuWidth - 8, rect.right - menuWidth));
    setOpenMenu({ id: chatId, top, left });
  };

  const menuChat = openMenu ? chats.find((c) => c.id === openMenu.id) : null;

  const renderChatRow = (c: (typeof chats)[number]) => {
    const isEditing = editingId === c.id;
    const isRunning = Boolean(streamingChatIds[c.id]);
    const isDoneUnread = !isRunning && Boolean(unreadDoneChatIds[c.id]);
    const needsApproval = pendingApprovals.some((a) => a.chatId === c.id);
    const isMenuOpen = openMenu?.id === c.id;

    return (
      <div
        key={c.id}
        className={`chat-row ${activeChat?.id === c.id ? 'selected' : ''} ${isMenuOpen ? 'menu-open' : ''}`}
        onClick={() => {
          if (!isEditing) void selectChat(c.id);
        }}
        onDoubleClick={() => {
          if (!c.archived) {
            setEditingId(c.id);
            setEditingTitle(c.title);
          }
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
        ) : c.archived ? (
          <Archive size={13} color="var(--text-muted)" />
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
        {isEditing ? (
          <span style={{ display: 'flex', gap: 2 }} onClick={(e) => e.stopPropagation()}>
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
          </span>
        ) : (
          <button
            type="button"
            className="icon-btn chat-row-menu-btn"
            title="Chat options"
            aria-label="Chat options"
            onClick={(e) => openChatMenu(e, c.id)}
          >
            <MoreHorizontal size={14} />
          </button>
        )}
      </div>
    );
  };

  const tq = trashQuery.trim().toLowerCase();
  const filteredTrash = trashItems.filter((item) => {
    const matchKind =
      trashFilter === 'all'
        ? true
        : trashFilter === 'other'
          ? !['chat', 'task', 'note', 'skill'].includes(item.kind)
          : item.kind === trashFilter;
    if (!matchKind) return false;
    if (!tq) return true;
    return (
      item.title.toLowerCase().includes(tq) ||
      (item.preview || '').toLowerCase().includes(tq) ||
      item.kind.toLowerCase().includes(tq)
    );
  });

  return (
    <aside className={`chat-sidebar ${isOverlay ? 'overlay' : ''}`} style={{ width }}>
      <div style={{ padding: 10, display: 'flex', gap: 5, alignItems: 'center', borderBottom: '1px solid var(--border-subtle)' }}>
        <button
          className="btn btn-primary"
          style={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap', padding: '0 10px', fontSize: 12 }}
          onClick={() => {
            setShowArchived(false);
            void createChat();
          }}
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
          style={{ padding: '0 7px', flexShrink: 0 }}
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
          placeholder={showArchived ? 'Search archived chats...' : 'Search titles & messages...'}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>

      {showArchived && (
        <div
          style={{
            margin: '4px 10px 2px',
            padding: '5px 8px',
            borderRadius: 7,
            background: 'var(--bg-elevated)',
            border: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: 11.5,
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
            <Archive size={12} color="var(--teal)" /> Archived Chats ({archivedChats.length})
          </span>
          <button
            type="button"
            className="btn btn-sm"
            style={{ height: 21, padding: '0 6px', fontSize: 10.5 }}
            onClick={() => setShowArchived(false)}
          >
            <ArrowLeft size={10} /> Back
          </button>
        </div>
      )}

      <div className="sidebar-list">
        {!showArchived && pinned.length > 0 && (
          <>
            <div style={{ fontSize: 10.5, color: 'var(--text-muted)', padding: '6px 8px 2px', textTransform: 'uppercase' }}>
              Pinned
            </div>
            {pinned.map(renderChatRow)}
          </>
        )}

        {!showArchived && (
          <div style={{ fontSize: 10.5, color: 'var(--text-muted)', padding: '8px 8px 2px', textTransform: 'uppercase' }}>
            Recent
          </div>
        )}
        {recent.length === 0 && pinned.length === 0 && messageHits.length === 0 && (
          <div style={{ padding: '10px 10px', fontSize: 12, color: 'var(--text-muted)' }}>
            {showArchived ? 'No archived chats.' : 'No chats yet.'}
          </div>
        )}
        {recent.map(renderChatRow)}

        {!showArchived && messageHits.length > 0 && (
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

      {/* Compact Archive & Trash Bin switcher bar */}
      <div className="sidebar-footer-pills">
        <button
          type="button"
          className={`btn btn-sm ${showArchived ? 'active' : ''}`}
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 11,
            padding: '0 7px',
            borderColor: showArchived ? 'var(--teal)' : undefined,
            color: showArchived ? 'var(--teal)' : undefined,
          }}
          onClick={() => setShowArchived((v) => !v)}
          title="View archived chats"
        >
          <Archive size={11} />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            Archived ({archivedChats.length})
          </span>
        </button>
        <button
          type="button"
          className="btn btn-sm"
          style={{ flex: 1, minWidth: 0, fontSize: 11, padding: '0 7px' }}
          onClick={() => setShowTrashModal(true)}
          title="Open Trash Bin (restore deleted chats, tasks, notes, skills & more)"
        >
          <Trash2 size={11} />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            Trash ({trashItems.length})
          </span>
        </button>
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

      {/* Three-Dot Context Menu (fixed-positioned so it never clips inside scroll list) */}
      {openMenu && menuChat && (
        <div
          ref={menuRef}
          className="chat-context-menu"
          style={{ top: openMenu.top, left: openMenu.left }}
          onClick={(e) => e.stopPropagation()}
        >
          {!menuChat.archived ? (
            <>
              <button
                type="button"
                className="chat-context-item"
                onClick={() => {
                  setOpenMenu(null);
                  void togglePinChat(menuChat.id);
                }}
              >
                <Pin size={13} color={menuChat.pinned ? 'var(--teal)' : undefined} />
                <span>{menuChat.pinned ? 'Unpin Chat' : 'Pin Chat'}</span>
              </button>
              <button
                type="button"
                className="chat-context-item"
                onClick={() => {
                  setOpenMenu(null);
                  setEditingId(menuChat.id);
                  setEditingTitle(menuChat.title);
                }}
              >
                <Pencil size={13} />
                <span>Rename</span>
              </button>
              <button
                type="button"
                className="chat-context-item"
                onClick={() => {
                  setOpenMenu(null);
                  void toggleArchiveChat(menuChat.id);
                  showBackupNotice(true, `Archived "${menuChat.title}"`);
                }}
              >
                <Archive size={13} />
                <span>Archive</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              className="chat-context-item"
              onClick={() => {
                setOpenMenu(null);
                void toggleArchiveChat(menuChat.id);
                showBackupNotice(true, `Unarchived "${menuChat.title}"`);
              }}
            >
              <ArchiveRestore size={13} color="var(--teal)" />
              <span>Unarchive</span>
            </button>
          )}
          <button
            type="button"
            className="chat-context-item"
            onClick={() => {
              setOpenMenu(null);
              void handleBackup(menuChat.id);
            }}
          >
            <Download size={13} />
            <span>Backup (.zip)</span>
          </button>
          <div className="chat-context-divider" />
          <button
            type="button"
            className="chat-context-item danger"
            onClick={() => {
              setOpenMenu(null);
              void deleteChat(menuChat.id);
              showBackupNotice(true, `Moved "${menuChat.title}" to Trash`);
            }}
          >
            <Trash2 size={13} />
            <span>Move to Trash</span>
          </button>
        </div>
      )}

      {/* Universal Trash Bin Modal (portaled so it escapes overlay sidebar stacking context) */}
      {showTrashModal &&
        createPortal(
          <div className="modal-backdrop" onClick={() => setShowTrashModal(false)}>
          <div
            className="modal-card"
            style={{ width: 'min(640px, 92vw)', maxHeight: '82vh' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{
                padding: '14px 16px',
                borderBottom: '1px solid var(--border-subtle)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Trash2 size={16} color="var(--teal)" />
                <span style={{ fontWeight: 700, fontSize: 15 }}>Trash Bin ({trashItems.length})</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  disabled={trashItems.length === 0}
                  onClick={() => {
                    if (window.confirm(`Permanently delete all ${trashItems.length} item(s) in Trash? This cannot be undone.`)) {
                      void emptyTrash();
                    }
                  }}
                >
                  Empty Trash
                </button>
                <button type="button" className="icon-btn" onClick={() => setShowTrashModal(false)} aria-label="Close Trash Bin">
                  <X size={16} />
                </button>
              </div>
            </div>

            <div
              style={{
                padding: '10px 16px',
                borderBottom: '1px solid var(--border-subtle)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ position: 'relative' }}>
                <Search
                  size={12}
                  color="var(--text-muted)"
                  style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)' }}
                />
                <input
                  className="input"
                  style={{ width: '100%', height: 30, fontSize: 12, paddingLeft: 28 }}
                  placeholder="Search deleted items..."
                  value={trashQuery}
                  onChange={(e) => setTrashQuery(e.target.value)}
                />
              </div>
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                {(
                  [
                    ['all', 'All'],
                    ['chat', 'Chats'],
                    ['task', 'Tasks'],
                    ['note', 'Notes'],
                    ['skill', 'Skills'],
                    ['other', 'Other'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={`thinking-chip ${trashFilter === id ? 'active-teal' : ''}`}
                    style={{ height: 23, padding: '0 8px', fontSize: 11 }}
                    onClick={() => setTrashFilter(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {filteredTrash.length === 0 ? (
                <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-muted)', fontSize: 12.5 }}>
                  {trashItems.length === 0
                    ? 'Trash Bin is empty. Deleted chats, tasks, notes, skills, memories & automations appear here so you can restore them anytime.'
                    : 'No matching deleted items.'}
                </div>
              ) : (
                filteredTrash.map((item) => (
                  <div
                    key={item.id}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 9,
                      border: '1px solid var(--border-subtle)',
                      background: 'var(--bg-elevated)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span className="badge" style={{ color: 'var(--teal)', fontSize: 10 }}>
                          {TRASH_KIND_LABELS[item.kind] ?? item.kind}
                        </span>
                        <span
                          style={{
                            fontWeight: 600,
                            fontSize: 12.5,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {item.title}
                        </span>
                        <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                          · {formatDeletedAt(item.deletedAt)}
                        </span>
                      </div>
                      {item.preview && (
                        <div
                          style={{
                            fontSize: 11,
                            color: 'var(--text-secondary)',
                            marginTop: 3,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {item.preview}
                        </div>
                      )}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={async () => {
                          const res = await restoreTrashItem(item.id);
                          if (res.ok) {
                            showBackupNotice(true, `Restored "${item.title}"`);
                          }
                        }}
                      >
                        <RotateCcw size={11} /> Restore
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title="Delete permanently"
                        onClick={() => {
                          if (window.confirm(`Permanently delete "${item.title}"?`)) {
                            void deleteTrashItemPermanent(item.id);
                          }
                        }}
                      >
                        <Trash2 size={13} color="#f87171" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>,
          document.body,
        )}
    </aside>
  );
};
