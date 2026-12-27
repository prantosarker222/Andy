import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, FolderOpen, FolderPlus, MessageSquarePlus, X } from 'lucide-react';
import { useAnddyStore } from '../state/useAnddyStore';
import {
  isLikelyHomeDirectory,
  sanitizeSubfolderName,
  validateNewConversationSetup,
} from '../utils/newChatValidation';

export const NewChatSetupModal: React.FC = () => {
  const {
    settings,
    showNewChatModal,
    pendingNewChatPrompt,
    closeNewChatSetup,
    createConfiguredChat,
  } = useAnddyStore();

  const [folder, setFolder] = useState('');
  const [chatName, setChatName] = useState('');
  const [createSubfolder, setCreateSubfolder] = useState(false);
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (!showNewChatModal) return;
    const currentDir = settings?.workingDirectory?.trim() || '';
    setFolder(isLikelyHomeDirectory(currentDir) ? '' : currentDir);
    setChatName('');
    setCreateSubfolder(false);
    setSubmitError(null);
    setTouched(false);
  }, [settings?.workingDirectory, showNewChatModal]);

  useEffect(() => {
    if (!showNewChatModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        closeNewChatSetup();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, closeNewChatSetup, showNewChatModal]);

  const recentFolders = useMemo(
    () => (settings?.recentWorkingDirectories ?? []).filter((d) => !isLikelyHomeDirectory(d)),
    [settings?.recentWorkingDirectories],
  );

  const validation = useMemo(
    () => validateNewConversationSetup({ folder, chatName }),
    [folder, chatName],
  );

  if (!showNewChatModal) return null;

  const previewSubfolder = createSubfolder ? sanitizeSubfolderName(chatName) : '';
  const resolvedPreview =
    folder && previewSubfolder
      ? `${folder.replace(/[\\/]+$/, '')}${folder.includes('\\') ? '\\' : '/'}${previewSubfolder}`
      : folder;

  const handleBrowse = async () => {
    setSubmitError(null);
    const picked = await window.anddy.dialog.pickFolder();
    if (picked) {
      setFolder(picked);
      setTouched(true);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    setSubmitError(null);
    if (!validation.ok) return;
    setBusy(true);
    try {
      const res = await createConfiguredChat({
        folder: folder.trim(),
        chatName: chatName.trim(),
        createSubfolder,
      });
      if (!res.ok) {
        setSubmitError(res.error || 'Could not start conversation.');
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!busy) closeNewChatSetup();
      }}
    >
      <form
        className="modal-card new-chat-setup-card"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => void handleSubmit(e)}
      >
        <div className="modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <MessageSquarePlus size={16} color="var(--teal)" />
            <span style={{ fontWeight: 700, fontSize: 15 }}>Start New Conversation</span>
          </div>
          <button
            type="button"
            className="icon-btn"
            disabled={busy}
            onClick={closeNewChatSetup}
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14, overflowY: 'auto', flex: 1, minHeight: 0 }}>
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
            নতুন কনভারসেশন শুরুর আগে অবশ্যই একটি <strong>Project Folder</strong> এবং{' '}
            <strong>Project / Chat Name</strong> সেট করতে হবে।
          </div>

          {pendingNewChatPrompt?.prompt && (
            <div className="setup-pending-note">
              <div style={{ fontWeight: 600, fontSize: 11.5, color: 'var(--teal)' }}>
                Setup শেষ হলেই আপনার মেসেজটি অটোমেটিক সেন্ড হয়ে যাবে:
              </div>
              <div className="setup-pending-text">{pendingNewChatPrompt.prompt}</div>
            </div>
          )}

          {/* 1. Required Project Folder */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' }}>
              1. Project Folder <span style={{ color: '#f87171' }}>*</span>
            </label>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <div className="setup-folder-box" title={folder || 'No folder selected'}>
                <FolderOpen
                  size={13}
                  color={folder && !validation.folderError ? 'var(--teal)' : 'var(--text-muted)'}
                  style={{ flexShrink: 0 }}
                />
                <span className="setup-folder-text">
                  {folder || 'কোনো প্রজেক্ট ফোল্ডার সিলেক্ট করা হয়নি...'}
                </span>
              </div>
              <button
                type="button"
                className="btn"
                style={{ flexShrink: 0, height: 34 }}
                onClick={() => void handleBrowse()}
              >
                <FolderOpen size={13} /> Browse
              </button>
            </div>
            {recentFolders.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 2 }}>
                <span style={{ fontSize: 10.5, color: 'var(--text-muted)', alignSelf: 'center' }}>
                  Recent:
                </span>
                {recentFolders.slice(0, 5).map((dir) => {
                  const shortLabel = dir.split(/[\\/]/).filter(Boolean).pop() || dir;
                  const active =
                    folder.trim().replace(/[\\/]+$/, '').toLowerCase() ===
                    dir.trim().replace(/[\\/]+$/, '').toLowerCase();
                  return (
                    <button
                      key={dir}
                      type="button"
                      className={`setup-recent-chip ${active ? 'active' : ''}`}
                      title={dir}
                      onClick={() => {
                        setFolder(dir);
                        setTouched(true);
                        setSubmitError(null);
                      }}
                    >
                      {shortLabel}
                    </button>
                  );
                })}
              </div>
            )}
            {touched && validation.folderError && (
              <div className="setup-validation-err">
                <AlertCircle size={12} style={{ flexShrink: 0 }} />
                <span>{validation.folderError}</span>
              </div>
            )}
          </div>

          {/* 2. Required Project / Chat Name */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label
              htmlFor="new-chat-name-input"
              style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' }}
            >
              2. Project / Chat Name <span style={{ color: '#f87171' }}>*</span>
            </label>
            <input
              id="new-chat-name-input"
              className="input"
              autoFocus
              maxLength={80}
              style={{ height: 34, fontSize: 13 }}
              placeholder="e.g. Bistar SEO Audit, Portfolio Site, Client App..."
              value={chatName}
              onChange={(e) => {
                setChatName(e.target.value);
                setSubmitError(null);
              }}
              onBlur={() => setTouched(true)}
            />
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 7,
                fontSize: 12,
                color: 'var(--text-secondary)',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={createSubfolder}
                onChange={(e) => setCreateSubfolder(e.target.checked)}
              />
              <FolderPlus size={13} color="var(--teal)" />
              <span>Create a subfolder with this name inside the selected folder</span>
            </label>
            {createSubfolder && folder && previewSubfolder && (
              <div className="setup-path-preview">Target: {resolvedPreview}</div>
            )}
            {touched && validation.nameError && (
              <div className="setup-validation-err">
                <AlertCircle size={12} style={{ flexShrink: 0 }} />
                <span>{validation.nameError}</span>
              </div>
            )}
          </div>

          {submitError && (
            <div className="setup-validation-err">
              <AlertCircle size={12} style={{ flexShrink: 0 }} />
              <span>{submitError}</span>
            </div>
          )}
        </div>

        <div
          style={{
            height: 52,
            padding: '0 16px',
            borderTop: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 8,
          }}
        >
          <button type="button" className="btn" disabled={busy} onClick={closeNewChatSetup}>
            Cancel
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={!validation.ok || busy}
          >
            {busy ? 'Starting...' : 'Start Conversation'}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
};
