import type { ChatStreamEvent, ScheduledJob } from '../../shared/types';
import { AnddyStore } from '../storage/store';
import { matchesCronAt, validateCronExpression } from './cronMatcher';

export class AutomationSchedulerService {
  private store: AnddyStore;
  private runPromptFn: (job: ScheduledJob) => Promise<string>;
  private emit: (event: ChatStreamEvent) => void;
  private notifyFn?: (title: string, body: string) => void;
  private timers = new Map<string, ReturnType<typeof setInterval>>();
  private cronTickTimer: ReturnType<typeof setInterval> | null = null;
  private runningJobIds = new Set<string>();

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

  async checkDueJobs(now = new Date()): Promise<void> {
    const jobs = await this.store.listAutomations();
    const nowMs = now.getTime();
    const nowMinute = Math.floor(nowMs / 60000);
    for (const j of jobs) {
      if (!j.enabled || this.runningJobIds.has(j.id)) continue;
      if (j.scheduleKind === 'cron' && j.cronExpression) {
        const lastMin = j.lastRunAt ? Math.floor(j.lastRunAt / 60000) : -1;
        if (lastMin !== nowMinute && matchesCronAt(j.cronExpression, now)) {
          await this.runNow(j.id);
        }
      } else if (j.scheduleKind === 'once' && typeof j.runAt === 'number' && nowMs >= j.runAt) {
        await this.runNow(j.id);
      }
    }
  }

  async refreshTimers(): Promise<void> {
    this.stopAll();
    const jobs = await this.store.listAutomations();
    let needsMasterTick = false;
    for (const j of jobs) {
      if (!j.enabled) continue;
      if (j.scheduleKind === 'cron' || j.scheduleKind === 'once') {
        needsMasterTick = true;
        continue;
      }
      const ms = Math.max(1, j.intervalMinutes) * 60 * 1000;
      const handle = setInterval(() => {
        void this.runNow(j.id);
      }, ms);
      this.timers.set(j.id, handle);
    }
    if (needsMasterTick) {
      this.cronTickTimer = setInterval(() => {
        void this.checkDueJobs(new Date());
      }, 30000);
    }
  }

  stopAll(): void {
    for (const h of this.timers.values()) {
      clearInterval(h);
    }
    this.timers.clear();
    if (this.cronTickTimer) {
      clearInterval(this.cronTickTimer);
      this.cronTickTimer = null;
    }
  }

  async addAutomation(input: {
    name: string;
    prompt: string;
    intervalMinutes: number;
    scheduleKind?: 'interval' | 'cron' | 'once';
    cronExpression?: string;
    runAt?: number;
  }): Promise<ScheduledJob[]> {
    if (input.scheduleKind === 'cron') {
      const check = validateCronExpression(input.cronExpression || '');
      if (!check.ok) throw new Error(check.error || 'Invalid cron expression.');
    }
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
    if (this.runningJobIds.has(id)) return jobs;
    const idx = jobs.findIndex((j) => j.id === id);
    if (idx === -1) return jobs;
    const job = jobs[idx];

    this.runningJobIds.add(id);
    try {
      let summary = '';
      try {
        summary = await this.runPromptFn(job);
      } catch (err) {
        summary = `Error: ${err instanceof Error ? err.message : String(err)}`;
      }

      const freshJobs = await this.store.listAutomations();
      const freshIdx = freshJobs.findIndex((j) => j.id === id);
      if (freshIdx === -1) return freshJobs;
      const updated: ScheduledJob = {
        ...freshJobs[freshIdx],
        enabled: freshJobs[freshIdx].scheduleKind === 'once' ? false : freshJobs[freshIdx].enabled,
        lastRunAt: Date.now(),
        lastSummary: summary.slice(0, 400),
      };
      const next = [...freshJobs];
      next[freshIdx] = updated;
      await this.store.saveAutomations(next);
      if (job.scheduleKind === 'once') {
        await this.refreshTimers();
      }
      this.emit({ type: 'automations_updated', jobs: next });
      this.notifyFn?.(`Andy Automation: ${updated.name}`, updated.lastSummary || 'Completed');
      return next;
    } finally {
      this.runningJobIds.delete(id);
    }
  }
}
