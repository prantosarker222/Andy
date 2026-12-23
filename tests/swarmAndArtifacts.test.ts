import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SwarmManager } from '../electron/swarm/swarmManager';
import { extractEmbeddedBlocks } from '../src/components/GenerativeWidgetCard';

describe('GenerativeWidgetCard & SwarmManager', () => {
  it('extracts widget, html-widget, and mermaid fenced blocks from markdown', () => {
    const md = [
      'Here is a widget:',
      '```widget',
      '<div>Hello Widget</div>',
      '```',
      'And a flowchart:',
      '```mermaid',
      'flowchart LR',
      'A[Start] --> B[Done]',
      '```',
      'Plus another:',
      '```html-widget',
      '<button>Click</button>',
      '```',
    ].join('\n');

    const blocks = extractEmbeddedBlocks(md);
    expect(blocks).toHaveLength(3);
    expect(blocks[0]).toEqual({ kind: 'widget', code: '<div>Hello Widget</div>' });
    expect(blocks[1]).toEqual({ kind: 'mermaid', code: 'flowchart LR\nA[Start] --> B[Done]' });
    expect(blocks[2]).toEqual({ kind: 'widget', code: '<button>Click</button>' });
  });

  it('tracks swarm workers, message board posts, and falls back cleanly for non-git workspaces', async () => {
    const nonGitDir = await fs.mkdtemp(path.join(os.tmpdir(), 'andy-swarm-test-'));
    try {
      const updates: number[] = [];
      const mgr = new SwarmManager((st) => updates.push(st.workers.length + st.messages.length));

      const ws = await mgr.prepareWorkerWorkspace(nonGitDir, 'ui-dev', true);
      expect(ws.workspacePath).toBe(path.resolve(nonGitDir));
      expect(ws.branchName).toBeUndefined();

      const worker = mgr.registerWorker({
        name: 'ui-dev',
        role: 'Frontend',
        task: 'Build widget',
        workspacePath: ws.workspacePath,
      });
      mgr.postMessage('coordinator', '@ui-dev start now');
      mgr.completeWorker(worker.id, 'completed', 'Done building widget');

      const state = mgr.getState();
      expect(state.workers).toHaveLength(1);
      expect(state.workers[0].status).toBe('completed');
      expect(state.workers[0].summary).toContain('Done building widget');
      expect(state.messages).toHaveLength(1);
      expect(updates.length).toBeGreaterThanOrEqual(3);

      const cleared = mgr.clear();
      expect(cleared.workers).toHaveLength(0);
      expect(cleared.messages).toHaveLength(0);
    } finally {
      await fs.rm(nonGitDir, { recursive: true, force: true });
    }
  });
});
