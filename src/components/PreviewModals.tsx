import React, { useMemo, useState } from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { Check, Code2, Copy, Eye, FileDown, Paperclip, RotateCcw, Save, X } from 'lucide-react';
import { useAnddyStore } from '../state/useAnddyStore';

function buildSimpleLineDiff(before: string, after: string): Array<{ type: 'same' | 'add' | 'del'; text: string }> {
  const a = before ? before.replace(/\r\n/g, '\n').split('\n') : [];
  const b = after ? after.replace(/\r\n/g, '\n').split('\n') : [];
  const m = a.length;
  const n = b.length;
  if (m * n > 120000) {
    return [
      ...a.slice(0, 60).map((text) => ({ type: 'del' as const, text })),
      ...b.slice(0, 60).map((text) => ({ type: 'add' as const, text })),
    ];
  }
  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? 1 + dp[i + 1][j + 1] : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out: Array<{ type: 'same' | 'add' | 'del'; text: string }> = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ type: 'same', text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: 'del', text: a[i] });
      i += 1;
    } else {
      out.push({ type: 'add', text: b[j] });
      j += 1;
    }
  }
  while (i < m) out.push({ type: 'del', text: a[i++] });
  while (j < n) out.push({ type: 'add', text: b[j++] });
  return out;
}

export const PreviewModals: React.FC = () => {
  const {
    viewingArtifact,
    setViewingArtifact,
    viewingDiff,
    setViewingDiff,
    revertFileChange,
    viewingFile,
    setViewingFile,
    saveFileViewer,
    attachFileFromViewer,
  } = useAnddyStore();

  const [rawMode, setRawMode] = useState(false);
  const [copied, setCopied] = useState(false);
  const [savingFile, setSavingFile] = useState(false);
  const [sideBySide, setSideBySide] = useState(true);
  const [fileFind, setFileFind] = useState('');

  const renderedArtifactHtml = useMemo(() => {
    if (!viewingArtifact || viewingArtifact.kind === 'html') return '';
    return DOMPurify.sanitize(marked.parse(viewingArtifact.content, { async: false }) as string);
  }, [viewingArtifact]);

  const diffLines = useMemo(() => {
    if (!viewingDiff) return [];
    return buildSimpleLineDiff(viewingDiff.beforeContent, viewingDiff.afterContent);
  }, [viewingDiff]);

  if (viewingArtifact) {
    return (
      <div className="modal-backdrop" onClick={() => setViewingArtifact(null)}>
        <div className="modal-card" onClick={(e) => e.stopPropagation()}>
          <div className="modal-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontWeight: 700 }}>{viewingArtifact.title}</span>
              <span className="badge">{viewingArtifact.kind}</span>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button className="btn btn-sm" onClick={() => setRawMode((v) => !v)}>
                {rawMode ? <Eye size={13} /> : <Code2 size={13} />} {rawMode ? 'Preview' : 'Source'}
              </button>
              <button
                className="btn btn-sm"
                title="Export artifact as PDF"
                onClick={() => {
                  void window.anddy.dialog.exportPdf(viewingArtifact.title, viewingArtifact.content);
                }}
              >
                <FileDown size={13} /> PDF
              </button>
              <button
                className="btn btn-sm"
                onClick={() => {
                  void window.anddy.clipboard.writeText(viewingArtifact.content).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1400);
                  });
                }}
              >
                {copied ? <Check size={13} color="var(--success)" /> : <Copy size={13} />} Copy
              </button>
              <button className="icon-btn" onClick={() => setViewingArtifact(null)}>
                <X size={16} />
              </button>
            </div>
          </div>
          <div style={{ flex: 1, overflowY: 'auto', padding: 18 }}>
            {rawMode ? (
              <pre style={{ margin: 0, fontFamily: 'var(--font-mono)', fontSize: 12, whiteSpace: 'pre-wrap' }}>
                {viewingArtifact.content}
              </pre>
            ) : viewingArtifact.kind === 'html' ? (
              <iframe
                title={viewingArtifact.title}
                sandbox="allow-scripts"
                srcDoc={viewingArtifact.content}
                style={{ width: '100%', height: '65vh', border: '1px solid var(--border-subtle)', borderRadius: 8, background: '#fff' }}
              />
            ) : (
              <div className="markdown-body" dangerouslySetInnerHTML={{ __html: renderedArtifactHtml }} />
            )}
          </div>
        </div>
      </div>
    );
  }

  if (viewingDiff) {
    return (
      <div className="modal-backdrop" onClick={() => setViewingDiff(null)}>
        <div className="modal-card" onClick={(e) => e.stopPropagation()}>
          <div className="modal-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <span style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {viewingDiff.filePath}
              </span>
              <span style={{ fontSize: 12, color: 'var(--success)' }}>+{viewingDiff.additions}</span>
              <span style={{ fontSize: 12, color: 'var(--danger)' }}>-{viewingDiff.deletions}</span>
              {viewingDiff.reverted && <span className="badge">Reverted</span>}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button className="btn btn-sm" onClick={() => setSideBySide((v) => !v)}>
                {sideBySide ? 'Unified View' : 'Side-by-Side'}
              </button>
              {!viewingDiff.reverted && (
                <button
                  className="btn btn-danger btn-sm"
                  onClick={() => void revertFileChange(viewingDiff.id).then(() => setViewingDiff(null))}
                >
                  <RotateCcw size={13} /> Revert File
                </button>
              )}
              <button className="icon-btn" onClick={() => setViewingDiff(null)}>
                <X size={16} />
              </button>
            </div>
          </div>
          {sideBySide ? (
            <div
              style={{
                flex: 1,
                overflowY: 'auto',
                background: '#070a0f',
                padding: 12,
                fontFamily: 'var(--font-mono)',
                fontSize: 12,
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 8,
              }}
            >
              <div style={{ borderRight: '1px solid var(--border-subtle)', paddingRight: 8 }}>
                <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginBottom: 6 }}>BEFORE</div>
                {diffLines
                  .filter((l) => l.type !== 'add')
                  .map((line, idx) => (
                    <div
                      key={idx}
                      style={{
                        whiteSpace: 'pre-wrap',
                        padding: '1px 6px',
                        background: line.type === 'del' ? 'rgba(239, 68, 68, 0.16)' : 'transparent',
                        color: line.type === 'del' ? '#fca5a5' : 'var(--text-secondary)',
                      }}
                    >
                      <span style={{ opacity: 0.45, marginRight: 8 }}>{idx + 1}</span>
                      {line.text}
                    </div>
                  ))}
              </div>
              <div>
                <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginBottom: 6 }}>AFTER</div>
                {diffLines
                  .filter((l) => l.type !== 'del')
                  .map((line, idx) => (
                    <div
                      key={idx}
                      style={{
                        whiteSpace: 'pre-wrap',
                        padding: '1px 6px',
                        background: line.type === 'add' ? 'rgba(34, 197, 94, 0.14)' : 'transparent',
                        color: line.type === 'add' ? '#86efac' : 'var(--text-secondary)',
                      }}
                    >
                      <span style={{ opacity: 0.45, marginRight: 8 }}>{idx + 1}</span>
                      {line.text}
                    </div>
                  ))}
              </div>
            </div>
          ) : (
            <div style={{ flex: 1, overflowY: 'auto', background: '#070a0f', padding: 12, fontFamily: 'var(--font-mono)', fontSize: 12 }}>
              {diffLines.map((line, idx) => (
                <div
                  key={idx}
                  style={{
                    whiteSpace: 'pre-wrap',
                    padding: '1px 6px',
                    background:
                      line.type === 'add'
                        ? 'rgba(34, 197, 94, 0.14)'
                        : line.type === 'del'
                          ? 'rgba(239, 68, 68, 0.16)'
                          : 'transparent',
                    color:
                      line.type === 'add' ? '#86efac' : line.type === 'del' ? '#fca5a5' : 'var(--text-secondary)',
                  }}
                >
                  {line.type === 'add' ? '+ ' : line.type === 'del' ? '- ' : '  '}
                  {line.text}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (viewingFile) {
    return (
      <div className="modal-backdrop" onClick={() => setViewingFile(null)}>
        <div className="modal-card" onClick={(e) => e.stopPropagation()}>
          <div className="modal-head">
            <span style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {viewingFile.filePath}
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button className="btn btn-sm" onClick={() => attachFileFromViewer()}>
                <Paperclip size={13} /> Attach to Chat
              </button>
              <button
                className="btn btn-primary btn-sm"
                disabled={savingFile}
                onClick={() => {
                  setSavingFile(true);
                  void saveFileViewer().finally(() => setSavingFile(false));
                }}
              >
                <Save size={13} /> {savingFile ? 'Saving...' : 'Save'}
              </button>
              <button className="icon-btn" onClick={() => setViewingFile(null)}>
                <X size={16} />
              </button>
            </div>
          </div>
          <div style={{ flex: 1, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input
                className="input"
                style={{ width: 240, height: 28, fontSize: 12 }}
                placeholder="Find line matching..."
                value={fileFind}
                onChange={(e) => setFileFind(e.target.value)}
              />
              {fileFind.trim() && (
                <span style={{ fontSize: 11.5, color: 'var(--teal)' }}>
                  {
                    viewingFile.content
                      .split(/\r?\n/)
                      .filter((l) => l.toLowerCase().includes(fileFind.trim().toLowerCase())).length
                  }{' '}
                  matching line(s)
                </span>
              )}
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)', marginLeft: 'auto' }}>
                {viewingFile.content.split(/\r?\n/).length} lines
              </span>
            </div>
            <div style={{ flex: 1, display: 'flex', gap: 6, minHeight: 0 }}>
              <pre
                style={{
                  margin: 0,
                  padding: '12px 8px',
                  width: 44,
                  textAlign: 'right',
                  fontFamily: 'var(--font-mono)',
                  fontSize: 12,
                  lineHeight: 1.5,
                  color: 'var(--text-muted)',
                  background: 'var(--bg-elevated)',
                  borderRadius: 8,
                  overflow: 'hidden',
                  userSelect: 'none',
                }}
              >
                {viewingFile.content
                  .split(/\r?\n/)
                  .map((_l, i) => i + 1)
                  .slice(0, 500)
                  .join('\n')}
              </pre>
              <textarea
                className="input"
                style={{
                  flex: 1,
                  height: '60vh',
                  padding: 12,
                  fontFamily: 'var(--font-mono)',
                  fontSize: 12.5,
                  lineHeight: 1.5,
                  resize: 'none',
                }}
                value={viewingFile.content}
                onChange={(e) => setViewingFile({ ...viewingFile, content: e.target.value })}
              />
            </div>
          </div>
        </div>
      </div>
    );
  }

  return null;
};
