import React, { useEffect, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal as XTerm } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { Play, RotateCcw, Square } from 'lucide-react';

export const XtermTerminalPanel: React.FC = () => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const [cwd, setCwd] = useState('');
  const [started, setStarted] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new XTerm({
      fontFamily: 'Consolas, "Cascadia Code", monospace',
      fontSize: 12,
      cursorBlink: true,
      theme: {
        background: '#05070c',
        foreground: '#e4e4e7',
        cursor: '#14b8a6',
      },
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(el);
    fitAddon.fit();

    termRef.current = term;
    fitRef.current = fitAddon;

    const disp = term.onData((data) => {
      void window.anddy.workspace.writeShellInput(data);
    });

    const unsubData = window.anddy.workspace.onShellData((chunk) => {
      term.write(chunk);
    });

    const ro = new ResizeObserver(() => {
      try {
        fitAddon.fit();
      } catch {
        // Ignore fit when hidden
      }
    });
    ro.observe(el);

    void window.anddy.workspace.startShell().then((res) => {
      setStarted(res.ok);
      setCwd(res.cwd);
    });

    return () => {
      ro.disconnect();
      unsubData();
      disp.dispose();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div
        style={{
          padding: '6px 10px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
          borderBottom: '1px solid var(--border-subtle)',
          fontSize: 11,
        }}
      >
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text-muted)' }}>
          Interactive Shell ({started ? cwd || 'ready' : 'idle'})
        </span>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            className="btn btn-sm"
            style={{ height: 22, fontSize: 10.5 }}
            onClick={() => {
              void window.anddy.workspace.startShell().then((res) => {
                setStarted(res.ok);
                setCwd(res.cwd);
              });
            }}
            title="Start or reconnect shell"
          >
            <Play size={10} /> Start
          </button>
          <button
            className="btn btn-danger btn-sm"
            style={{ height: 22, fontSize: 10.5 }}
            onClick={() => void window.anddy.workspace.interruptShell()}
            title="Send Ctrl+C interrupt & restart shell"
          >
            <Square size={10} /> Ctrl+C
          </button>
          <button
            className="btn btn-sm"
            style={{ height: 22, fontSize: 10.5 }}
            onClick={() => termRef.current?.clear()}
            title="Clear terminal screen"
          >
            <RotateCcw size={10} />
          </button>
        </div>
      </div>
      <div
        ref={containerRef}
        style={{
          flex: 1,
          minHeight: 0,
          background: '#05070c',
          padding: 4,
          overflow: 'hidden',
        }}
      />
    </div>
  );
};
