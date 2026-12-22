import type { ChatStreamEvent, WorkflowChain } from '../../shared/types';
import { AnddyStore } from '../storage/store';

export interface WorkflowServiceDeps {
  store: AnddyStore;
  emit: (event: ChatStreamEvent) => void;
  runPrompt: (prompt: string) => Promise<string>;
  notifyDesktop: (title: string, body: string) => void;
  notifyTelegram: (message: string) => Promise<void>;
}

export class WorkflowChainService {
  private deps: WorkflowServiceDeps;
  private timers = new Map<string, ReturnType<typeof setInterval>>();

  constructor(deps: WorkflowServiceDeps) {
    this.deps = deps;
  }

  async startAll(): Promise<void> {
    this.stopAll();
    const list = await this.deps.store.listWorkflows();
    for (const wf of list) {
      if (wf.enabled && wf.trigger.kind === 'schedule') {
        const mins = Math.max(1, parseInt(wf.trigger.value || '60', 10) || 60);
        const timer = setInterval(() => {
          void this.runChain(wf.id, 'Scheduled run');
        }, mins * 60_000);
        this.timers.set(wf.id, timer);
      }
    }
  }

  stopAll(): void {
    for (const t of this.timers.values()) clearInterval(t);
    this.timers.clear();
  }

  async onMonitorDown(name: string, url: string): Promise<void> {
    const list = await this.deps.store.listWorkflows();
    for (const wf of list) {
      if (!wf.enabled || wf.trigger.kind !== 'monitor_down') continue;
      const needle = (wf.trigger.value || '').trim().toLowerCase();
      if (needle && !name.toLowerCase().includes(needle) && !url.toLowerCase().includes(needle)) continue;
      void this.runChain(wf.id, `Monitor down: ${name} (${url})`);
    }
  }

  async onFileChange(relPath: string): Promise<void> {
    const list = await this.deps.store.listWorkflows();
    for (const wf of list) {
      if (!wf.enabled || wf.trigger.kind !== 'file_change') continue;
      const pat = (wf.trigger.value || '').trim().toLowerCase();
      if (pat && !relPath.toLowerCase().includes(pat)) continue;
      void this.runChain(wf.id, `File changed: ${relPath}`);
    }
  }

  async runChain(id: string, triggerContext = 'Manual run'): Promise<WorkflowChain[]> {
    const list = await this.deps.store.listWorkflows();
    const wf = list.find((w) => w.id === id);
    if (!wf) return list;

    let lastOutput = triggerContext;
    let status: 'ok' | 'error' = 'ok';
    const logs: string[] = [];

    try {
      for (const step of wf.steps) {
        const val = step.value.replace(/\{\{prev\}\}/g, lastOutput);
        if (step.kind === 'check_site') {
          const url = val.trim();
          const t0 = Date.now();
          const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
          const latency = Date.now() - t0;
          lastOutput = `${url} -> HTTP ${res.status} (${latency}ms)`;
          logs.push(lastOutput);
        } else if (step.kind === 'run_prompt') {
          const reply = await this.deps.runPrompt(`[Workflow: ${wf.name}]\nPrevious context: ${lastOutput}\n\n${val}`);
          lastOutput = reply.slice(0, 1000);
          logs.push(`AI: ${lastOutput.slice(0, 180)}`);
        } else if (step.kind === 'notify_desktop') {
          const body = val.trim() || lastOutput.slice(0, 220);
          this.deps.notifyDesktop(wf.name, body);
          logs.push(`Desktop notified`);
        } else if (step.kind === 'notify_telegram') {
          const body = val.trim() || `${wf.name}\n${lastOutput}`;
          await this.deps.notifyTelegram(body);
          logs.push(`Telegram notified`);
        }
      }
    } catch (err) {
      status = 'error';
      logs.push(`Error: ${err instanceof Error ? err.message : String(err)}`);
    }

    const updated = list.map((w) =>
      w.id === id
        ? {
            ...w,
            lastRunAt: Date.now(),
            lastStatus: status,
            lastSummary: logs.join(' | ').slice(0, 320),
          }
        : w,
    );
    await this.deps.store.saveWorkflows(updated);
    this.deps.emit({ type: 'workflows_updated', workflows: updated });
    return updated;
  }
}
