import React, { useEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { Check, Code2, Copy, Eye, FileDown, Paperclip, RotateCcw, Save, X } from 'lucide-react';
import { useAnddyStore } from '../state/useAnddyStore';
import { extractEmbeddedBlocks, GenerativeWidgetCard } from './GenerativeWidgetCard';

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function highlightCodeHtml(code: string): string {
  const tokenRe =
    /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:import|export|from|const|let|var|function|return|async|await|if|else|for|while|switch|case|break|try|catch|finally|throw|new|class|interface|type|extends|implements|def|elif|True|False|None|true|false|null|undefined)\b|\b\d+(?:\.\d+)?\b)/g;
  let result = '';
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(code)) !== null) {
    result += escapeHtml(code.slice(lastIdx, m.index));
    const tok = m[0];
    const safe = escapeHtml(tok);
    if (tok.startsWith('//') || tok.startsWith('#') || tok.startsWith('/*')) {
      result += `<span style="color:#64748b;font-style:italic">${safe}</span>`;
    } else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith('`')) {
      result += `<span style="color:#86efac">${safe}</span>`;
    } else if (/^\d/.test(tok)) {
      result += `<span style="color:#fcd34d">${safe}</span>`;
    } else {
      result += `<span style="color:#67e8f9;font-weight:500">${safe}</span>`;
    }
    lastIdx = m.index + tok.length;
  }
  result += escapeHtml(code.slice(lastIdx));
  return result;
}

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
    sendMessage,
    approvePlan,
  } = useAnddyStore();

  const [rawMode, setRawMode] = useState(false);
  const [copied, setCopied] = useState(false);
  const [savingFile, setSavingFile] = useState(false);
  const [sideBySide, setSideBySide] = useState(true);
  const [fileFind, setFileFind] = useState('');
  const [fileReplace, setFileReplace] = useState('');
  const [fileCaseSensitive, setFileCaseSensitive] = useState(false);
  const [fileSyntaxPreview, setFileSyntaxPreview] = useState(false);
  const gutterRef = useRef<HTMLPreElement | null>(null);
  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const [reviewRef, setReviewRef] = useState('');
  const [reviewText, setReviewText] = useState('');
  const [reviewComments, setReviewComments] = useState<Array<{ id: string; ref: string; text: string }>>([]);

  useEffect(() => {
    setReviewComments([]);
    setReviewRef('');
    setReviewText('');
    setRawMode(false);
  }, [viewingArtifact?.id]);

  const artifactEmbeddedBlocks = useMemo(
    () => (viewingArtifact && viewingArtifact.kind !== 'html' ? extractEmbeddedBlocks(viewingArtifact.content) : []),
    [viewingArtifact],
  );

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
              <>
                <div className="markdown-body" dangerouslySetInnerHTML={{ __html: renderedArtifactHtml }} />
                {artifactEmbeddedBlocks.map((block, idx) => (
                  <GenerativeWidgetCard
                    key={`${viewingArtifact.id}-embed-${idx}`}
                    block={block}
                    index={idx}
                  />
                ))}
              </>
            )}
          </div>
          <div
            style={{
              borderTop: '1px solid var(--border-subtle)',
              padding: '10px 16px',
              background: 'var(--bg-elevated)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 600 }}>
                Inline Review Comments ({reviewComments.length})
              </span>
              <div style={{ display: 'flex', gap: 6 }}>
                {viewingArtifact.kind === 'plan' && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      setViewingArtifact(null);
                      void approvePlan();
                    }}
                  >
                    Approve Plan
                  </button>
                )}
                {reviewComments.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      const body = reviewComments
                        .map((c, idx) => `${idx + 1}. ${c.ref ? `[${c.ref}] ` : ''}${c.text}`)
                        .join('\n');
                      const title = viewingArtifact.title;
                      setReviewComments([]);
                      setReviewRef('');
                      setReviewText('');
                      setViewingArtifact(null);
                      void sendMessage(`Review comments on artifact "${title}":\n\n${body}`);
                    }}
                  >
                    Send Review to Chat
                  </button>
                )}
              </div>
            </div>
            {reviewComments.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 110, overflowY: 'auto' }}>
                {reviewComments.map((c) => (
                  <div
                    key={c.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      fontSize: 11.5,
                      padding: '4px 8px',
                      borderRadius: 6,
                      background: 'var(--bg-app)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {c.ref && <code style={{ color: 'var(--teal)', marginRight: 6 }}>{c.ref}</code>}
                      {c.text}
                    </span>
                    <button
                      type="button"
                      className="icon-btn"
                      title="Delete comment"
                      onClick={() => setReviewComments((prev) => prev.filter((item) => item.id !== c.id))}
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!reviewText.trim()) return;
                setReviewComments((prev) => [
                  ...prev,
                  { id: `rc_${Date.now()}_${prev.length}`, ref: reviewRef.trim(), text: reviewText.trim() },
                ]);
                setReviewRef('');
                setReviewText('');
              }}
              style={{ display: 'flex', gap: 6 }}
            >
              <input
                className="input"
                style={{ width: 130, height: 28, fontSize: 11.5 }}
                placeholder="Line / section"
                value={reviewRef}
                onChange={(e) => setReviewRef(e.target.value)}
              />
              <input
                className="input"
                style={{ flex: 1, height: 28, fontSize: 11.5 }}
                placeholder="Add inline review comment..."
                value={reviewText}
                onChange={(e) => setReviewText(e.target.value)}
              />
              <button type="submit" className="btn btn-sm" style={{ height: 28 }} disabled={!reviewText.trim()}>
                Add
              </button>
            </form>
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
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <input
                className="input"
                style={{ width: 170, height: 28, fontSize: 12 }}
                placeholder="Find..."
                value={fileFind}
                onChange={(e) => setFileFind(e.target.value)}
              />
              <input
                className="input"
                style={{ width: 170, height: 28, fontSize: 12 }}
                placeholder="Replace with..."
                value={fileReplace}
                onChange={(e) => setFileReplace(e.target.value)}
              />
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--text-secondary)' }}>
                <input
                  type="checkbox"
                  checked={fileCaseSensitive}
                  onChange={(e) => setFileCaseSensitive(e.target.checked)}
                />
                Aa
              </label>
              <button
                type="button"
                className="btn btn-sm"
                style={{ height: 26, fontSize: 11 }}
                disabled={!fileFind}
                onClick={() => {
                  const flags = fileCaseSensitive ? '' : 'i';
                  const escaped = fileFind.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                  const next = viewingFile.content.replace(new RegExp(escaped, flags), fileReplace);
                  if (next !== viewingFile.content) setViewingFile({ ...viewingFile, content: next });
                }}
              >
                Replace Next
              </button>
              <button
                type="button"
                className="btn btn-sm"
                style={{ height: 26, fontSize: 11 }}
                disabled={!fileFind}
                onClick={() => {
                  const flags = fileCaseSensitive ? 'g' : 'gi';
                  const escaped = fileFind.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                  const next = viewingFile.content.replace(new RegExp(escaped, flags), fileReplace);
                  if (next !== viewingFile.content) setViewingFile({ ...viewingFile, content: next });
                }}
              >
                Replace All
              </button>
              <button
                type="button"
                className="btn btn-sm"
                style={{ height: 26, fontSize: 11 }}
                onClick={() => setFileSyntaxPreview((v) => !v)}
              >
                {fileSyntaxPreview ? <Code2 size={12} /> : <Eye size={12} />}{' '}
                {fileSyntaxPreview ? 'Edit' : 'Highlight'}
              </button>
              {fileFind && (
                <span style={{ fontSize: 11.5, color: 'var(--teal)' }}>
                  {(() => {
                    const flags = fileCaseSensitive ? 'g' : 'gi';
                    const escaped = fileFind.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                    return (viewingFile.content.match(new RegExp(escaped, flags)) ?? []).length;
                  })()}{' '}
                  match(es)
                </span>
              )}
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)', marginLeft: 'auto' }}>
                {viewingFile.content.split(/\r?\n/).length} lines
              </span>
            </div>
            <div style={{ flex: 1, display: 'flex', gap: 6, minHeight: 0, height: '60vh' }}>
              <pre
                ref={gutterRef}
                style={{
                  margin: 0,
                  padding: '12px 8px',
                  width: 48,
                  height: '60vh',
                  textAlign: 'right',
                  fontFamily: 'var(--font-mono)',
                  fontSize: 12.5,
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
                  .join('\n')}
              </pre>
              {fileSyntaxPreview ? (
                <pre
                  onScroll={(e) => {
                    if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop;
                  }}
                  style={{
                    flex: 1,
                    height: '60vh',
                    margin: 0,
                    padding: 12,
                    fontFamily: 'var(--font-mono)',
                    fontSize: 12.5,
                    lineHeight: 1.5,
                    overflow: 'auto',
                    background: '#080c14',
                    borderRadius: 8,
                    border: '1px solid var(--border-subtle)',
                    color: '#e2e8f0',
                  }}
                  dangerouslySetInnerHTML={{
                    __html: DOMPurify.sanitize(highlightCodeHtml(viewingFile.content)),
                  }}
                />
              ) : (
                <textarea
                  ref={editorRef}
                  className="input"
                  wrap="off"
                  onScroll={(e) => {
                    if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop;
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Tab') {
                      e.preventDefault();
                      const el = e.currentTarget;
                      const start = el.selectionStart ?? 0;
                      const end = el.selectionEnd ?? 0;
                      const next = viewingFile.content.slice(0, start) + '  ' + viewingFile.content.slice(end);
                      setViewingFile({ ...viewingFile, content: next });
                      requestAnimationFrame(() => {
                        if (editorRef.current) {
                          editorRef.current.selectionStart = start + 2;
                          editorRef.current.selectionEnd = start + 2;
                        }
                      });
                    }
                  }}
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
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return null;
};
