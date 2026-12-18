import type { ChatStreamEvent, ScheduledJob } from '../../shared/types';
import { AnddyStore } from '../storage/store';

export class AutomationSchedulerService {
  private store: AnddyStore;
  private runPromptFn: (job: ScheduledJob) => Promise<string>;
  private emit: (event: ChatStreamEvent) => void;
  private notifyFn?: (title: string, body: string) => void;
  private timers = new Map<string, ReturnType<typeof setInterval>>();

  constructor(
    store: AnddyStore,
    runPromptFn: (job: ScheduledJob) => Promise<string>,
    emit: (event: ChatStreamEvent) => void,
    notifyFn?: (title: string, body: string) => void,
  ) {
    this.store = store;
    this.runPromptFn = runPromptFn;
    this.emit = emit;
    this.notifyFn = notifyFn;
  }

  async startAll(): Promise<void> {
    await this.refreshTimers();
  }

  async refreshTimers(): Promise<void> {
    this.stopAll();
    const jobs = await this.store.listAutomations();
    for (const j of jobs) {
      if (!j.enabled) continue;
      const ms = Math.max(1, j.intervalMinutes) * 60 * 1000;
      const handle = setInterval(() => {
        void this.runNow(j.id);
      }, ms);
      this.timers.set(j.id, handle);
    }
  }

  stopAll(): void {
    for (const h of this.timers.values()) {
      clearInterval(h);
    }
    this.timers.clear();
  }

  async addAutomation(input: { name: string; prompt: string; intervalMinutes: number }): Promise<ScheduledJob[]> {
    const jobs = await this.store.addAutomation(input);
    await this.refreshTimers();
    this.emit({ type: 'automations_updated', jobs });
    return jobs;
  }

  async toggleAutomation(id: string): Promise<ScheduledJob[]> {
    const jobs = await this.store.toggleAutomation(id);
    await this.refreshTimers();
    this.emit({ type: 'automations_updated', jobs });
    return jobs;
  }

  async deleteAutomation(id: string): Promise<ScheduledJob[]> {
    const jobs = await this.store.deleteAutomation(id);
    await this.refreshTimers();
    this.emit({ type: 'automations_updated', jobs });
    return jobs;
  }

  async runNow(id: string): Promise<ScheduledJob[]> {
    const jobs = await this.store.listAutomations();
    const idx = jobs.findIndex((j) => j.id === id);
    if (idx === -1) return jobs;
    const job = jobs[idx];

    let summary = '';
    try {
      summary = await this.runPromptFn(job);
    } catch (err) {
      summary = `Error: ${err instanceof Error ? err.message : String(err)}`;
    }

    const updated: ScheduledJob = {
      ...job,
      lastRunAt: Date.now(),
      lastSummary: summary.slice(0, 400),
    };
    const next = [...jobs];
    next[idx] = updated;
    await this.store.saveAutomations(next);
    this.emit({ type: 'automations_updated', jobs: next });
    this.notifyFn?.(`Anddy Automation: ${updated.name}`, updated.lastSummary || 'Completed');
    return next;
  }
}
