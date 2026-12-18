import React, { useState } from 'react';
import { CheckSquare, Plus, Search, Square, StickyNote, Trash2 } from 'lucide-react';
import { useAnddyStore } from '../state/useAnddyStore';

export const AssistantDrawer: React.FC = () => {
  const {
    showDrawer,
    drawerTab,
    setDrawerTab,
    tasks,
    addTask,
    toggleTask,
    deleteTask,
    notes,
    saveNote,
    deleteNote,
  } = useAnddyStore();

  const [taskInput, setTaskInput] = useState('');
  const [noteQuery, setNoteQuery] = useState('');
  const [editingNote, setEditingNote] = useState<{ id?: string; title: string; content: string } | null>(null);

  if (!showDrawer) return null;

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskInput.trim()) return;
    await addTask(taskInput.trim());
    setTaskInput('');
  };

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingNote) return;
    await saveNote(editingNote);
    setEditingNote(null);
  };

  const filteredNotes = notes.filter((n) => {
    const q = noteQuery.trim().toLowerCase();
    if (!q) return true;
    return n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q);
  });

  return (
    <aside className="assistant-drawer">
      <div
        style={{
          height: 42,
          padding: '0 10px',
          borderBottom: '1px solid var(--border-subtle)',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
        }}
      >
        <button
          className={`pill-btn ${drawerTab === 'tasks' ? 'active' : ''}`}
          style={{ flex: 1, justifyContent: 'center' }}
          onClick={() => setDrawerTab('tasks')}
        >
          <CheckSquare size={13} /> Tasks ({tasks.filter((t) => !t.completed).length})
        </button>
        <button
          className={`pill-btn ${drawerTab === 'notes' ? 'active' : ''}`}
          style={{ flex: 1, justifyContent: 'center' }}
          onClick={() => setDrawerTab('notes')}
        >
          <StickyNote size={13} /> Notes ({notes.length})
        </button>
      </div>

      {drawerTab === 'tasks' ? (
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          <form
            onSubmit={handleAddTask}
            style={{ padding: 10, display: 'flex', gap: 6, borderBottom: '1px solid var(--border-subtle)' }}
          >
            <input
              className="input"
              style={{ flex: 1 }}
              placeholder="Add a task..."
              value={taskInput}
              onChange={(e) => setTaskInput(e.target.value)}
            />
            <button type="submit" className="btn btn-primary btn-sm" style={{ height: 32 }}>
              <Plus size={14} />
            </button>
          </form>

          <div style={{ flex: 1, overflowY: 'auto', padding: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {tasks.length === 0 && (
              <div style={{ padding: 12, color: 'var(--text-muted)', fontSize: 12.5 }}>
                No tasks yet. Add one above or ask Anddy to create tasks for you.
              </div>
            )}
            {tasks.map((t) => (
              <div
                key={t.id}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 8,
                  padding: '7px 8px',
                  borderRadius: 8,
                  background: 'var(--bg-elevated)',
                }}
              >
                <button
                  className="icon-btn"
                  style={{ width: 20, height: 20, marginTop: 1 }}
                  onClick={() => void toggleTask(t.id)}
                >
                  {t.completed ? (
                    <CheckSquare size={15} color="var(--success)" />
                  ) : (
                    <Square size={15} color="var(--text-muted)" />
                  )}
                </button>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: 12.5,
                      textDecoration: t.completed ? 'line-through' : 'none',
                      color: t.completed ? 'var(--text-muted)' : 'var(--text-primary)',
                    }}
                  >
                    {t.title}
                  </div>
                  {t.dueHint && <div style={{ fontSize: 11, color: 'var(--teal)' }}>{t.dueHint}</div>}
                </div>
                <button className="icon-btn" onClick={() => void deleteTask(t.id)}>
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          <div style={{ padding: 10, display: 'flex', gap: 6, borderBottom: '1px solid var(--border-subtle)' }}>
            <div style={{ position: 'relative', flex: 1, display: 'flex', alignItems: 'center' }}>
              <Search size={13} color="var(--text-muted)" style={{ position: 'absolute', left: 9 }} />
              <input
                className="input"
                style={{ width: '100%', paddingLeft: 28 }}
                placeholder="Search notes..."
                value={noteQuery}
                onChange={(e) => setNoteQuery(e.target.value)}
              />
            </div>
            <button
              className="btn btn-primary btn-sm"
              style={{ height: 32 }}
              onClick={() => setEditingNote({ title: '', content: '' })}
            >
              <Plus size={14} />
            </button>
          </div>

          <div style={{ flex: 1, overflowY: 'auto', padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {editingNote && (
              <form
                onSubmit={handleSaveNote}
                style={{
                  padding: 10,
                  borderRadius: 10,
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--teal)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <input
                  className="input"
                  placeholder="Note title"
                  value={editingNote.title}
                  onChange={(e) => setEditingNote({ ...editingNote, title: e.target.value })}
                  autoFocus
                />
                <textarea
                  className="input"
                  style={{ height: 96, padding: 8, resize: 'vertical' }}
                  placeholder="Note content..."
                  value={editingNote.content}
                  onChange={(e) => setEditingNote({ ...editingNote, content: e.target.value })}
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                  <button type="button" className="btn btn-sm" onClick={() => setEditingNote(null)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary btn-sm">
                    Save Note
                  </button>
                </div>
              </form>
            )}

            {filteredNotes.length === 0 && !editingNote && (
              <div style={{ padding: 10, color: 'var(--text-muted)', fontSize: 12.5 }}>
                No notes yet. Click + or ask Anddy to save notes from chat.
              </div>
            )}

            {filteredNotes.map((n) => (
              <div
                key={n.id}
                style={{
                  padding: 10,
                  borderRadius: 10,
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border-subtle)',
                  cursor: 'pointer',
                }}
                onClick={() => setEditingNote({ id: n.id, title: n.title, content: n.content })}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                  <span style={{ fontWeight: 600, fontSize: 12.5 }}>{n.title}</span>
                  <button
                    className="icon-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      void deleteNote(n.id);
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
                <div
                  style={{
                    fontSize: 12,
                    color: 'var(--text-secondary)',
                    display: '-webkit-box',
                    WebkitLineClamp: 3,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                  }}
                >
                  {n.content}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
};
