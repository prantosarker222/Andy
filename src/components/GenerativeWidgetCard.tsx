import React, { useMemo, useState } from 'react';
import { Code2, ExternalLink, GitBranch, Maximize2, Minimize2, Sparkles } from 'lucide-react';

export interface EmbeddedBlock {
  kind: 'widget' | 'mermaid';
  code: string;
}

const EMBED_RE = /```(widget|html-widget|mermaid)\s*\r?\n([\s\S]*?)```/gi;

export function extractEmbeddedBlocks(markdown: string): EmbeddedBlock[] {
  if (!markdown) return [];
  const out: EmbeddedBlock[] = [];
  EMBED_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = EMBED_RE.exec(markdown)) !== null) {
    const lang = m[1].toLowerCase();
    const code = (m[2] || '').trim();
    if (!code) continue;
    out.push({
      kind: lang === 'mermaid' ? 'mermaid' : 'widget',
      code,
    });
  }
  return out;
}

interface ParsedNode {
  id: string;
  label: string;
}

interface ParsedEdge {
  from: string;
  to: string;
  label?: string;
}

function parseSimpleFlowchart(code: string): { nodes: ParsedNode[]; edges: ParsedEdge[]; direction: 'LR' | 'TD' } | null {
  const lines = code
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('%%'));
  if (lines.length === 0) return null;

  const headerMatch = lines[0].match(/^(?:flowchart|graph)\s+(TD|TB|LR|RL)/i);
  if (!headerMatch) return null;
  const direction: 'LR' | 'TD' = /^LR|^RL/i.test(headerMatch[1]) ? 'LR' : 'TD';

  const nodeMap = new Map<string, ParsedNode>();
  const edges: ParsedEdge[] = [];

  const registerNode = (raw: string): string => {
    const s = raw.trim().replace(/;$/, '').trim();
    const m = s.match(/^([A-Za-z0-9_.-]+)\s*(?:\["?([^"\]]*)"?\]|\("?([^")]*)"?\)|\{"?([^"}]*)"?\})?$/);
    if (!m) {
      const cleanId = s.replace(/[^A-Za-z0-9_]/g, '').slice(0, 24) || `n${nodeMap.size + 1}`;
      if (!nodeMap.has(cleanId)) nodeMap.set(cleanId, { id: cleanId, label: s.slice(0, 32) });
      return cleanId;
    }
    const id = m[1];
    const label = (m[2] ?? m[3] ?? m[4] ?? id).trim() || id;
    if (!nodeMap.has(id) || nodeMap.get(id)!.label === id) {
      nodeMap.set(id, { id, label });
    }
    return id;
  };

  for (const line of lines.slice(1)) {
    const edgeMatch = line.match(/^(.+?)\s*--(?:>|(?:\s*\|([^|]*)\|\s*>)|(?:\s*"([^"]+)"\s*-->))\s*(.+)$/);
    if (edgeMatch) {
      const from = registerNode(edgeMatch[1]);
      const to = registerNode(edgeMatch[4]);
      const label = (edgeMatch[2] || edgeMatch[3] || '').trim() || undefined;
      edges.push({ from, to, label });
    } else if (/^[A-Za-z0-9_.-]+\s*[\[\(\{]/.test(line)) {
      registerNode(line);
    }
  }

  const nodes = Array.from(nodeMap.values());
  if (nodes.length === 0) return null;
  return { nodes, edges, direction };
}

interface SeqMessage {
  from: string;
  to: string;
  text: string;
  dashed: boolean;
}

function parseSequenceDiagram(code: string): { actors: string[]; messages: SeqMessage[] } | null {
  const lines = code
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('%%'));
  if (lines.length === 0 || !/^sequenceDiagram\b/i.test(lines[0])) return null;

  const actors: string[] = [];
  const ensureActor = (raw: string): string => {
    const id = raw.trim();
    if (id && !actors.includes(id)) actors.push(id);
    return id;
  };
  const messages: SeqMessage[] = [];

  for (const line of lines.slice(1)) {
    const partMatch = line.match(/^(?:participant|actor)\s+([A-Za-z0-9_.-]+)(?:\s+as\s+.+)?$/i);
    if (partMatch) {
      ensureActor(partMatch[1]);
      continue;
    }
    const msgMatch = line.match(/^([A-Za-z0-9_.-]+)\s*(-->>|->>|-->|->)\s*([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
    if (msgMatch) {
      const from = ensureActor(msgMatch[1]);
      const to = ensureActor(msgMatch[3]);
      messages.push({
        from,
        to,
        text: msgMatch[4].trim(),
        dashed: msgMatch[2].startsWith('--'),
      });
    }
  }

  if (actors.length === 0 || messages.length === 0) return null;
  return { actors, messages };
}

const SequenceSvgDiagram: React.FC<{ data: { actors: string[]; messages: SeqMessage[] } }> = ({ data }) => {
  const { actors, messages } = data;
  const colW = 150;
  const actorW = 110;
  const actorH = 32;
  const rowH = 42;
  const padX = 24;
  const topY = 16;
  const startMsgY = topY + actorH + 28;
  const width = Math.max(260, padX * 2 + actors.length * colW);
  const height = startMsgY + messages.length * rowH + 24;

  const actorX = (id: string) => padX + actors.indexOf(id) * colW + colW / 2;

  return (
    <div style={{ overflowX: 'auto', background: 'var(--bg-app)', borderRadius: 6, padding: 6 }}>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
        <defs>
          <marker id="andy-seq-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="#14b8a6" />
          </marker>
        </defs>
        {actors.map((actor) => {
          const cx = actorX(actor);
          return (
            <g key={actor}>
              <line x1={cx} y1={topY + actorH} x2={cx} y2={height - 14} stroke="#334155" strokeWidth="1.2" strokeDasharray="4 4" />
              <rect x={cx - actorW / 2} y={topY} width={actorW} height={actorH} rx={6} fill="#111827" stroke="#334155" strokeWidth="1.2" />
              <text x={cx} y={topY + actorH / 2 + 4} textAnchor="middle" fill="#e2e8f0" fontSize="11" fontFamily="Segoe UI, sans-serif">
                {actor.length > 14 ? `${actor.slice(0, 12)}…` : actor}
              </text>
            </g>
          );
        })}
        {messages.map((m, i) => {
          const x1 = actorX(m.from);
          const x2 = actorX(m.to);
          const y = startMsgY + i * rowH;
          const label = m.text.length > 34 ? `${m.text.slice(0, 32)}…` : m.text;
          if (x1 === x2) {
            return (
              <g key={`${m.from}-${m.to}-${i}`}>
                <path
                  d={`M ${x1} ${y} L ${x1 + 36} ${y} L ${x1 + 36} ${y + 18} L ${x1} ${y + 18}`}
                  fill="none"
                  stroke="#14b8a6"
                  strokeWidth="1.6"
                  strokeDasharray={m.dashed ? '4 3' : undefined}
                  markerEnd="url(#andy-seq-arrow)"
                />
                <text x={x1 + 42} y={y + 12} fill="#cbd5e1" fontSize="10" fontFamily="Segoe UI, sans-serif">
                  {label}
                </text>
              </g>
            );
          }
          return (
            <g key={`${m.from}-${m.to}-${i}`}>
              <line
                x1={x1}
                y1={y}
                x2={x2}
                y2={y}
                stroke="#14b8a6"
                strokeWidth="1.6"
                strokeDasharray={m.dashed ? '4 3' : undefined}
                markerEnd="url(#andy-seq-arrow)"
              />
              <text x={(x1 + x2) / 2} y={y - 6} textAnchor="middle" fill="#cbd5e1" fontSize="10" fontFamily="Segoe UI, sans-serif">
                {label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};

const MermaidSvgDiagram: React.FC<{ code: string }> = ({ code }) => {
  const sequence = useMemo(() => parseSequenceDiagram(code), [code]);
  const parsed = useMemo(() => (sequence ? null : parseSimpleFlowchart(code)), [code, sequence]);
  if (sequence) {
    return <SequenceSvgDiagram data={sequence} />;
  }
  if (!parsed) {
    return (
      <pre
        style={{
          margin: 0,
          padding: 10,
          fontSize: 11.5,
          fontFamily: 'var(--font-mono)',
          whiteSpace: 'pre-wrap',
          background: 'var(--bg-app)',
          borderRadius: 6,
          color: 'var(--text-secondary)',
        }}
      >
        {code}
      </pre>
    );
  }

  const { nodes, edges, direction } = parsed;
  const nodeW = 156;
  const nodeH = 44;
  const gapX = direction === 'LR' ? 62 : 24;
  const gapY = direction === 'LR' ? 24 : 46;
  const pad = 20;

  const posMap = new Map<string, { x: number; y: number }>();
  nodes.forEach((n, idx) => {
    const x = direction === 'LR' ? pad + idx * (nodeW + gapX) : pad;
    const y = direction === 'LR' ? pad + 12 : pad + idx * (nodeH + gapY);
    posMap.set(n.id, { x, y });
  });

  const width =
    direction === 'LR' ? pad * 2 + nodes.length * nodeW + Math.max(0, nodes.length - 1) * gapX : pad * 2 + nodeW;
  const height =
    direction === 'LR' ? pad * 2 + nodeH + 24 : pad * 2 + nodes.length * nodeH + Math.max(0, nodes.length - 1) * gapY;

  return (
    <div style={{ overflowX: 'auto', background: 'var(--bg-app)', borderRadius: 6, padding: 6 }}>
      <svg width={Math.max(width, 220)} height={Math.max(height, 84)} viewBox={`0 0 ${Math.max(width, 220)} ${Math.max(height, 84)}`}>
        <defs>
          <marker id="andy-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="#14b8a6" />
          </marker>
        </defs>
        {edges.map((e, i) => {
          const a = posMap.get(e.from);
          const b = posMap.get(e.to);
          if (!a || !b) return null;
          const x1 = direction === 'LR' ? a.x + nodeW : a.x + nodeW / 2;
          const y1 = direction === 'LR' ? a.y + nodeH / 2 : a.y + nodeH;
          const x2 = direction === 'LR' ? b.x : b.x + nodeW / 2;
          const y2 = direction === 'LR' ? b.y + nodeH / 2 : b.y;
          const mx = (x1 + x2) / 2;
          const my = (y1 + y2) / 2;
          return (
            <g key={`${e.from}-${e.to}-${i}`}>
              <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#14b8a6" strokeWidth="1.8" markerEnd="url(#andy-arrow)" />
              {e.label && (
                <text x={mx} y={my - 5} textAnchor="middle" fill="#94a3b8" fontSize="10" fontFamily="Segoe UI, sans-serif">
                  {e.label}
                </text>
              )}
            </g>
          );
        })}
        {nodes.map((n) => {
          const p = posMap.get(n.id)!;
          const label = n.label.length > 22 ? `${n.label.slice(0, 20)}…` : n.label;
          return (
            <g key={n.id}>
              <rect
                x={p.x}
                y={p.y}
                width={nodeW}
                height={nodeH}
                rx={8}
                fill="#111827"
                stroke="#334155"
                strokeWidth="1.2"
              />
              <text
                x={p.x + nodeW / 2}
                y={p.y + nodeH / 2 + 4}
                textAnchor="middle"
                fill="#e2e8f0"
                fontSize="11.5"
                fontFamily="Segoe UI, sans-serif"
              >
                {label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};

export const GenerativeWidgetCard: React.FC<{
  block: EmbeddedBlock;
  index: number;
  onOpenArtifact?: () => void;
}> = ({ block, index, onOpenArtifact }) => {
  const [showSource, setShowSource] = useState(false);
  const [tall, setTall] = useState(false);

  return (
    <div
      style={{
        marginTop: 8,
        borderRadius: 10,
        border: '1px solid var(--border-subtle)',
        background: 'var(--bg-elevated)',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '6px 10px',
          borderBottom: '1px solid var(--border-subtle)',
          fontSize: 11.5,
          fontWeight: 600,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {block.kind === 'widget' ? (
            <Sparkles size={12} color="var(--teal)" />
          ) : (
            <GitBranch size={12} color="var(--violet)" />
          )}
          <span>{block.kind === 'widget' ? `Interactive Widget #${index + 1}` : `Diagram #${index + 1}`}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {block.kind === 'widget' && (
            <button type="button" className="icon-btn" title={tall ? 'Compact height' : 'Expand height'} onClick={() => setTall((v) => !v)}>
              {tall ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
            </button>
          )}
          <button type="button" className="icon-btn" title={showSource ? 'Preview' : 'View source'} onClick={() => setShowSource((v) => !v)}>
            <Code2 size={12} />
          </button>
          {onOpenArtifact && (
            <button type="button" className="icon-btn" title="Open in Artifact viewer" onClick={onOpenArtifact}>
              <ExternalLink size={12} />
            </button>
          )}
        </div>
      </div>
      <div style={{ padding: 6 }}>
        {showSource ? (
          <pre
            style={{
              margin: 0,
              padding: 8,
              fontSize: 11,
              fontFamily: 'var(--font-mono)',
              whiteSpace: 'pre-wrap',
              maxHeight: 260,
              overflowY: 'auto',
              color: 'var(--text-secondary)',
            }}
          >
            {block.code}
          </pre>
        ) : block.kind === 'widget' ? (
          <iframe
            title={`Interactive Widget ${index + 1}`}
            sandbox="allow-scripts"
            srcDoc={block.code}
            style={{
              width: '100%',
              height: tall ? 420 : 230,
              border: '1px solid var(--border-subtle)',
              borderRadius: 6,
              background: '#fff',
            }}
          />
        ) : (
          <MermaidSvgDiagram code={block.code} />
        )}
      </div>
    </div>
  );
};
